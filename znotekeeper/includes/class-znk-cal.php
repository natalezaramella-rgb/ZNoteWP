<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Calendario del CRM con Google Calendar o Microsoft 365 (Outlook).
 *
 * Come per Google Tasks, la sincronizzazione avviene nel browser, dove gli
 * appuntamenti sono in chiaro. Il sito fa solo da ponte senza memoria per lo
 * scambio dei token (il segreto del client non può stare nel browser):
 * - Google usa lo stesso client OAuth di Google Tasks (rotta gtasks/token), con
 *   in più il permesso sugli eventi del calendario;
 * - Microsoft 365 usa un'applicazione registrata in Microsoft Entra, impostata
 *   dall'amministratore nella scheda CRM.
 * Il token di rinnovo resta cifrato tra i dati dell'utente (elemento 'crmcal').
 */
class ZNK_Cal
{
    const OPT = 'znk_ms365';
    const MS_SCOPE = 'offline_access openid Calendars.ReadWrite';

    public static function init()
    {
        add_action('rest_api_init', function () {
            register_rest_route(ZNK_REST::NS, '/cal/ms/token', [
                'methods' => 'POST',
                'permission_callback' => '__return_true',
                'callback' => function ($req) {
                    $ctx = ZNK_Auth::session_from_request($req);
                    if (is_wp_error($ctx)) {
                        return $ctx;
                    }
                    if (!empty($ctx['device']->scope) || !ZNK_Crm::is_on((int) $ctx['user']->user_id)) {
                        return new WP_Error('znk_crm_off', 'Il CRM non è attivo per questo utente.', ['status' => 403]);
                    }
                    return self::ms_token($req);
                },
            ]);
        });
    }

    public static function settings()
    {
        $c = get_option(self::OPT);
        return (is_array($c) ? $c : []) + ['client_id' => '', 'secret' => '', 'tenant' => 'common'];
    }

    private static function secret()
    {
        $c = self::settings();
        if ($c['secret'] === '') {
            return '';
        }
        $s = ZNK_Secret::decrypt($c['secret'], ZNK_Secret::key_for('ms365'));
        return is_string($s) ? $s : '';
    }

    /** Dati pubblici per l'app (niente segreti). */
    public static function client()
    {
        $c = self::settings();
        if ($c['client_id'] === '' || $c['secret'] === '') {
            return null;
        }
        return ['id' => $c['client_id'], 'tenant' => $c['tenant']];
    }

    public static function redirect_uri()
    {
        return ZNK_App::url('microsoft/');
    }

    public static function save($client_id, $secret, $tenant)
    {
        $c = self::settings();
        $c['client_id'] = preg_match('/^[0-9a-fA-F-]{36}$/', $client_id) ? strtolower($client_id) : '';
        $t = strtolower(trim($tenant));
        $c['tenant'] = preg_match('/^(common|organizations|consumers|[0-9a-f-]{36}|[a-z0-9.-]+\.[a-z]{2,})$/', $t) ? $t : 'common';
        if ($secret !== '') {
            $c['secret'] = ZNK_Secret::encrypt($secret, ZNK_Secret::key_for('ms365'));
        }
        if ($c['client_id'] === '') {
            $c['secret'] = '';
        }
        update_option(self::OPT, $c, false);
    }

    /** POST /cal/ms/token: codice del consenso (con PKCE) o rinnovo. Il sito non salva nulla. */
    public static function ms_token($req)
    {
        $cl = self::client();
        if (!$cl) {
            return new WP_Error('znk_ms_off', 'Microsoft 365 non è configurato sul sito: l\'amministratore deve inserire l\'applicazione in Utenti › ZNoteKeeper › CRM.', ['status' => 400]);
        }
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        $body = ['client_id' => $cl['id'], 'client_secret' => self::secret(), 'scope' => self::MS_SCOPE];
        if (($p['grant'] ?? '') === 'code') {
            $code = isset($p['code']) && is_string($p['code']) ? $p['code'] : '';
            $ver = isset($p['verifier']) && is_string($p['verifier']) ? $p['verifier'] : '';
            if ($code === '' || strlen($code) > 4096 || !preg_match('/^[A-Za-z0-9._~-]{43,128}$/', $ver)) {
                return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
            }
            $body += ['grant_type' => 'authorization_code', 'code' => $code, 'code_verifier' => $ver, 'redirect_uri' => self::redirect_uri()];
        } elseif (($p['grant'] ?? '') === 'refresh') {
            $rt = isset($p['refresh_token']) && is_string($p['refresh_token']) ? $p['refresh_token'] : '';
            if ($rt === '' || strlen($rt) > 8192) {
                return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
            }
            $body += ['grant_type' => 'refresh_token', 'refresh_token' => $rt];
        } else {
            return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
        }
        $r = wp_remote_post('https://login.microsoftonline.com/' . rawurlencode($cl['tenant']) . '/oauth2/v2.0/token', ['timeout' => 20, 'body' => $body]);
        if (is_wp_error($r)) {
            return new WP_Error('znk_ms_net', 'Microsoft non risponde: riprova tra poco.', ['status' => 502]);
        }
        $code = (int) wp_remote_retrieve_response_code($r);
        $j = json_decode(wp_remote_retrieve_body($r), true);
        if ($code !== 200 || !is_array($j) || empty($j['access_token'])) {
            $err = is_array($j) && isset($j['error']) ? (string) $j['error'] : 'error';
            return new WP_Error($err === 'invalid_grant' ? 'znk_cal_revoked' : 'znk_ms_error', $err === 'invalid_grant' ? 'Microsoft ha revocato l\'accesso: ricollega il calendario.' : 'Microsoft ha rifiutato la richiesta (' . sanitize_key($err) . ').', ['status' => 400]);
        }
        $out = ['access_token' => (string) $j['access_token'], 'expires_in' => (int) ($j['expires_in'] ?? 3600), 'scope' => (string) ($j['scope'] ?? '')];
        if (!empty($j['refresh_token'])) {
            $out['refresh_token'] = (string) $j['refresh_token'];
        }
        return $out;
    }

    /** Pagina di ritorno dal consenso Microsoft: la stessa di Google (passa codice e stato all'app). */
    public static function route_callback()
    {
        ZNK_GTasks::callback_page('Microsoft 365');
    }

    public static function admin_html()
    {
        $c = self::settings();
        echo '<h2>Calendario: Google o Microsoft 365</h2>';
        echo '<p>Ogni agente sceglie in CRM › Agenda se collegare Google Calendar o Microsoft 365: gli appuntamenti del CRM vanno sul suo calendario, gli impegni del calendario compaiono nell\'agenda, e uno spostamento fatto sul calendario torna nel CRM.</p>';
        echo '<p><b>Google</b> usa il client OAuth di Google Tasks (scheda Google Tasks): nel progetto Google Cloud attiva anche <b>Google Calendar API</b> e aggiungi l\'ambito <code>calendar.events</code> alla schermata di consenso.</p>';
        echo '<p><b>Microsoft 365</b>: in Microsoft Entra › Registrazioni app crea un\'app (account dell\'organizzazione, o anche personali), piattaforma <b>Web</b> con URI di reindirizzamento <code>' . esc_html(self::redirect_uri()) . '</code>, permesso delegato Microsoft Graph <b>Calendars.ReadWrite</b> e un segreto client.</p>';
        echo '<table class="form-table" style="max-width:900px"><tr><th>ID applicazione (client)</th><td><input class="regular-text" name="ms_id" value="' . esc_attr($c['client_id']) . '" placeholder="00000000-0000-0000-0000-000000000000" autocomplete="off"></td></tr>';
        echo '<tr><th>Segreto client</th><td><input class="regular-text" type="password" name="ms_secret" value="" placeholder="' . ($c['secret'] !== '' ? 'impostato: lascia vuoto per non cambiarlo' : '') . '" autocomplete="new-password"></td></tr>';
        echo '<tr><th>Tenant</th><td><input class="regular-text" name="ms_tenant" value="' . esc_attr($c['tenant']) . '"><p class="description">common (tutti gli account), organizations, oppure l\'ID o il dominio della tua organizzazione.</p></td></tr></table>';
    }

    public static function handle_admin()
    {
        if (!isset($_POST['ms_id'])) {
            return;
        }
        $id = trim(sanitize_text_field(wp_unslash($_POST['ms_id'])));
        $sec = isset($_POST['ms_secret']) ? trim((string) wp_unslash($_POST['ms_secret'])) : '';
        $ten = isset($_POST['ms_tenant']) ? sanitize_text_field(wp_unslash($_POST['ms_tenant'])) : 'common';
        self::save($id, strlen($sec) <= 200 ? $sec : '', $ten);
    }
}
