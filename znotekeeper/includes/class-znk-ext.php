<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Estensione Chrome «ZNoteKeeper Password» (1.23.0): usa «I miei secrets» come gestore di password del browser.
 *
 * L'estensione è un «dispositivo» con ambito ridotto (scope = 'ext'):
 * - si collega dall'app web sbloccata, con «I miei secrets» aperto. L'app web chiude le chiavi di condivisione
 *   dell'utente (non la chiave dello spazio: l'estensione non legge note, attività, foglio o clienti) con una
 *   chiave ricavata dalla password scelta per l'estensione, e il tutto con una chiave di passaggio casuale che
 *   sta solo nel codice di collegamento. Il sito tiene il pacchetto 15 minuti e lo consegna una volta sola;
 * - con il suo token legge SOLO le voci di «I miei secrets» (cifrate, come le vede l'app) e scrive SOLO voci
 *   (nuove, o il contenuto di quelle che l'utente può modificare). Niente condivisione, cestino o eliminazione;
 * - non riceve mai una sessione di sblocco: le altre chiamate dell'API le sono negate.
 * Si scollega da Impostazioni › Dispositivi collegati o dall'estensione stessa.
 */
class ZNK_Ext
{
    const CLAIM_TTL = 15 * MINUTE_IN_SECONDS;
    const ZIP = 'app/ext/znotekeeper-password.zip';

    public static function init()
    {
        add_action('rest_api_init', [__CLASS__, 'routes']);
    }

    public static function routes()
    {
        $ns = ZNK_REST::NS;
        // Dall'app web sbloccata.
        register_rest_route($ns, '/ext/pair', [
            'methods' => 'POST',
            'callback' => function ($req) {
                $ctx = ZNK_Auth::session_from_request($req);
                return is_wp_error($ctx) ? $ctx : self::pair($req, $ctx);
            },
            'permission_callback' => '__return_true',
        ]);
        // Dall'estensione.
        $id = '(?P<id>[A-Za-z0-9_-]{1,40})';
        foreach ([
            ['/ext/claim', 'POST', 'claim'],
            ['/ext/vault', 'GET', 'vault'],
            ["/ext/vault/$id", 'PUT', 'put'],
            ['/ext', 'DELETE', 'unpair'],
        ] as $r) {
            register_rest_route($ns, $r[0], [
                'methods' => $r[1],
                'callback' => function ($req) use ($r) {
                    $ctx = self::ctx($req);
                    return is_wp_error($ctx) ? $ctx : call_user_func([__CLASS__, $r[2]], $req, $ctx);
                },
                'permission_callback' => '__return_true', // il controllo vero è il token dell'estensione
            ]);
        }
    }

    private static function err($code, $msg, $status = 400)
    {
        return new WP_Error($code, $msg, ['status' => $status]);
    }

    private static function ctx($req)
    {
        $ctx = ZNK_Auth::device_from_request($req);
        if (is_wp_error($ctx)) {
            return $ctx;
        }
        if ($ctx['device']->scope !== 'ext') {
            return self::err('znk_scope', 'Chiamata riservata all\'estensione.', 403);
        }
        return $ctx;
    }

    private static function box($v, $max)
    {
        return is_array($v) && isset($v['iv'], $v['ct']) && is_string($v['iv']) && is_string($v['ct'])
            && strlen($v['iv']) <= 40 && strlen($v['ct']) <= $max
            && preg_match('#^[A-Za-z0-9+/=]+$#', $v['iv'] . $v['ct']);
    }

    public static function pair($req, $ctx)
    {
        global $wpdb;
        $p = $req->get_json_params();
        $p = is_array($p) ? $p : [];
        // Con la password dei segreti spenta si conferma la password delle note (come per il widget);
        // con la password dei segreti attiva la verifica la fa l'app (il sito non la conosce): basta la sessione.
        if (isset($p['auth']) && is_string($p['auth']) && $p['auth'] !== '') {
            if ($e = ZNK_Auth::verify_user_secret($ctx['user'], $p['auth'], $ctx['user']->pw_auth)) {
                return $e;
            }
        }
        if (!isset($p['wrapped']) || !self::box($p['wrapped'], 12000)) {
            return self::err('znk_bad', 'Dati non validi.');
        }
        $name = isset($p['name']) && is_string($p['name']) ? $p['name'] : '';
        $name = 'Estensione Chrome' . ($name !== '' ? ' · ' . mb_substr(sanitize_text_field($name), 0, 60) : '');
        $tok = ZNK_Auth::create_device($ctx['user']->user_id, $name);
        $id = (int) $wpdb->insert_id;
        $wpdb->update(ZNK_DB::t('devices'), [
            'scope' => 'ext',
            'wkey' => wp_json_encode(['w' => ['iv' => $p['wrapped']['iv'], 'ct' => $p['wrapped']['ct']], 'exp' => time() + self::CLAIM_TTL]),
        ], ['id' => $id]);
        ZNK_Users::notify($ctx['user']->user_id, 'estensione Chrome collegata', "È stata collegata un'estensione Chrome a «I miei secrets». Se non sei stato tu, scollegala da Impostazioni › Sicurezza › Dispositivi collegati.");
        return ['token' => $tok];
    }

    /** Una volta sola, entro 15 minuti: il pacchetto chiuso con la chiave di passaggio. */
    public static function claim($req, $ctx)
    {
        global $wpdb;
        $dev = $ctx['device'];
        $w = $dev->wkey ? json_decode($dev->wkey, true) : null;
        $wpdb->update(ZNK_DB::t('devices'), ['wkey' => null], ['id' => $dev->id]);
        if (!is_array($w) || empty($w['w']) || (int) $w['exp'] < time()) {
            $wpdb->delete(ZNK_DB::t('devices'), ['id' => $dev->id]);
            return self::err('znk_no_device', 'Codice scaduto o già usato: crea un codice nuovo da ZNoteKeeper › Impostazioni.', 401);
        }
        $u = get_userdata($dev->user_id);
        return ['wrapped' => $w['w'], 'uid' => (int) $dev->user_id, 'name' => $u ? ZNK_Users::name($u) : ''];
    }

    private static function pending($ctx)
    {
        return !empty($ctx['device']->wkey);
    }

    public static function vault($req, $ctx)
    {
        if (self::pending($ctx)) {
            return self::err('znk_bad', 'Collegamento non completato.', 409);
        }
        return ZNK_Vault::all($req, $ctx);
    }

    /** Nuova voce o nuovo contenuto (stesse regole dell'app: proprietario o «può modificare»). */
    public static function put($req, $ctx)
    {
        if (self::pending($ctx)) {
            return self::err('znk_bad', 'Collegamento non completato.', 409);
        }
        return ZNK_Vault::put($req, $ctx);
    }

    public static function unpair($req, $ctx)
    {
        global $wpdb;
        $wpdb->delete(ZNK_DB::t('devices'), ['id' => $ctx['device']->id]);
        return ['ok' => true];
    }
}
