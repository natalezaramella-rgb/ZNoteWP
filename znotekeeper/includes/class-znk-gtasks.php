<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Sincronizzazione con Google Tasks.
 *
 * La sincronizzazione vera avviene nel browser, dove i dati sono in chiaro: il
 * sito non legge né scrive le attività su Google. Qui ci sono solo:
 * - le credenziali del client OAuth (ID e segreto, impostati dall'amministratore);
 * - un ponte senza memoria per lo scambio dei token con Google, perché il
 *   segreto del client non può stare nel browser. Il token di rinnovo
 *   dell'utente viene conservato cifrato tra i suoi dati (chiave dell'utente),
 *   mai sul sito;
 * - la pagina di ritorno dal consenso di Google.
 */
class ZNK_GTasks
{
    const OPT = 'znk_gtasks';
    const SCOPE = 'https://www.googleapis.com/auth/tasks';

    public static function settings()
    {
        $c = get_option(self::OPT);
        return is_array($c) ? $c + ['client_id' => '', 'secret' => ''] : ['client_id' => '', 'secret' => ''];
    }

    public static function client_id()
    {
        $c = self::settings();
        return ($c['client_id'] !== '' && $c['secret'] !== '') ? $c['client_id'] : null;
    }

    public static function redirect_uri()
    {
        return ZNK_App::url('google/');
    }

    public static function client_secret()
    {
        return self::secret();
    }

    private static function secret()
    {
        $c = self::settings();
        if ($c['secret'] === '') {
            return '';
        }
        $s = ZNK_Secret::decrypt($c['secret'], ZNK_Secret::key_for('gtasks'));
        return is_string($s) ? $s : '';
    }

    public static function save_settings($client_id, $secret)
    {
        $c = self::settings();
        $c['client_id'] = $client_id;
        if ($secret !== null && $secret !== '') {
            $c['secret'] = ZNK_Secret::encrypt($secret, ZNK_Secret::key_for('gtasks'));
        }
        if ($client_id === '') {
            $c['secret'] = '';
        }
        update_option(self::OPT, $c, false);
    }

    /**
     * POST /gtasks/token: scambia il codice del consenso (con PKCE) o rinnova
     * il token di accesso. Il sito non salva nulla di quello che passa.
     */
    public static function token($req, $ctx)
    {
        $cid = self::client_id();
        if (!$cid) {
            return new WP_Error('znk_gtasks_off', 'Google Tasks non è configurato sul sito: l\'amministratore deve inserire ID e segreto del client in Utenti › ZNoteKeeper › Google Tasks.', ['status' => 400]);
        }
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        $body = ['client_id' => $cid, 'client_secret' => self::secret()];
        if (($p['grant'] ?? '') === 'code') {
            $code = isset($p['code']) && is_string($p['code']) ? $p['code'] : '';
            $ver = isset($p['verifier']) && is_string($p['verifier']) ? $p['verifier'] : '';
            if ($code === '' || strlen($code) > 2048 || !preg_match('/^[A-Za-z0-9._~-]{43,128}$/', $ver)) {
                return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
            }
            $body += ['grant_type' => 'authorization_code', 'code' => $code, 'code_verifier' => $ver, 'redirect_uri' => self::redirect_uri()];
        } elseif (($p['grant'] ?? '') === 'refresh') {
            $rt = isset($p['refresh_token']) && is_string($p['refresh_token']) ? $p['refresh_token'] : '';
            if ($rt === '' || strlen($rt) > 2048) {
                return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
            }
            $body += ['grant_type' => 'refresh_token', 'refresh_token' => $rt];
        } else {
            return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
        }
        $r = wp_remote_post('https://oauth2.googleapis.com/token', ['timeout' => 20, 'body' => $body]);
        if (is_wp_error($r)) {
            return new WP_Error('znk_gtasks_net', 'Google non risponde: riprova tra poco.', ['status' => 502]);
        }
        $code = (int) wp_remote_retrieve_response_code($r);
        $j = json_decode(wp_remote_retrieve_body($r), true);
        if ($code !== 200 || !is_array($j) || empty($j['access_token'])) {
            $err = is_array($j) && isset($j['error']) ? (string) $j['error'] : 'error';
            // invalid_grant: consenso revocato o scaduto; serve ricollegare l'account.
            return new WP_Error($err === 'invalid_grant' ? 'znk_gtasks_revoked' : 'znk_gtasks_error', $err === 'invalid_grant' ? 'Google ha revocato l\'accesso: ricollega l\'account da Impostazioni.' : 'Google ha rifiutato la richiesta (' . sanitize_key($err) . ').', ['status' => 400]);
        }
        $out = [
            'access_token' => (string) $j['access_token'],
            'expires_in' => (int) ($j['expires_in'] ?? 3600),
            'scope' => (string) ($j['scope'] ?? ''),
        ];
        if (!empty($j['refresh_token'])) {
            $out['refresh_token'] = (string) $j['refresh_token'];
        }
        return $out;
    }

    /** POST /gtasks/revoke: chiede a Google di revocare il consenso (scollegamento). */
    public static function revoke($req, $ctx)
    {
        $p = $req->get_json_params();
        $t = is_array($p) && isset($p['token']) && is_string($p['token']) ? $p['token'] : '';
        if ($t === '' || strlen($t) > 2048) {
            return new WP_Error('znk_bad', 'Richiesta non valida.', ['status' => 400]);
        }
        $r = wp_remote_post('https://oauth2.googleapis.com/revoke', ['timeout' => 15, 'body' => ['token' => $t]]);
        return ['ok' => !is_wp_error($r) && (int) wp_remote_retrieve_response_code($r) === 200];
    }

    /** Pagina di ritorno dal consenso di Google: passa codice e stato all'app e si chiude. */
    public static function route_callback()
    {
        // Stesso URI di ritorno per l'accesso con Google: lo riconosce dallo stato.
        if (ZNK_GLogin::is_login_state($_GET['state'] ?? '')) {
            ZNK_GLogin::callback();
            return;
        }
        self::callback_page('Google');
    }

    /** Pagina che passa codice e stato del consenso all'app (BroadcastChannel/localStorage) e si chiude. */
    public static function callback_page($title)
    {
        nocache_headers();
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('X-Frame-Options: DENY');
        header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
        echo '<meta name="robots" content="noindex,nofollow"><title>' . esc_html($title) . ' · ZNoteKeeper</title>';
        echo '<link rel="stylesheet" href="' . esc_url(ZNK_App::asset('app.css')) . '"></head>';
        echo '<body><div class="app"><section class="screen lock"><div class="logo">ZN</div><h2>' . esc_html($title) . '</h2><p id="msg">Un attimo…</p>';
        echo '<a class="btn ghost" id="go" href="' . esc_url(ZNK_App::url('')) . '" hidden>Torna a ZNoteKeeper</a>';
        echo '</section></div><script src="' . esc_url(ZNK_App::asset('js/gcb.js')) . '"></script></body></html>';
    }
}
