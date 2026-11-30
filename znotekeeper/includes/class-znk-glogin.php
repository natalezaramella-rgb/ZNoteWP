<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * Accesso con Google (OpenID Connect) per le persone che non hanno ancora un
 * utente sul sito.
 *
 * - Sulla pagina di accesso di WordPress compare «Accedi con Google» (se
 *   l'amministratore lo ha acceso e il client di Google è configurato: è lo
 *   stesso client di Google Tasks, con lo stesso URI di reindirizzamento).
 * - Al primo accesso non si crea nulla: si registra una richiesta e
 *   l'amministratore riceve un'email. Solo quando approva viene creato
 *   l'utente WordPress (ruolo Sottoscrittore) e abilitato a ZNoteKeeper.
 * - Agli accessi successivi l'utente è riconosciuto dall'identificativo
 *   Google (sub), non dall'email.
 * - Un utente WordPress già esistente con la stessa email viene collegato solo
 *   se Google è autorevole per quell'email (Gmail o dominio Workspace con
 *   claim hd) e se non è un amministratore; altrimenti l'accesso con Google
 *   è rifiutato e si entra con nome utente e password.
 *
 * L'accesso con Google sostituisce solo l'accesso al sito: lo spazio resta
 * chiuso con la password delle note (e l'eventuale verifica in due passaggi),
 * che l'utente sceglie al primo sblocco.
 */
class ZNK_GLogin
{
    const OPT = 'znk_glogin';
    const REQ = 'znk_glogin_req';
    const META = 'znk_google_sub';
    const COOKIE = 'znk_gl';
    const MAX_PENDING = 25;
    const STATE_RE = '/^znkl\.[A-Za-z0-9_-]{43}$/';

    public static function init()
    {
        add_action('login_form', [__CLASS__, 'button']);
        add_action('login_form_znk_google', [__CLASS__, 'start']);
        add_action('admin_post_znk_glogin', [__CLASS__, 'handle_admin']);
    }

    public static function is_on()
    {
        $o = get_option(self::OPT);
        return is_array($o) && !empty($o['on']) && ZNK_GTasks::client_id();
    }

    public static function set_on($on)
    {
        update_option(self::OPT, ['on' => $on ? 1 : 0], false);
    }

    // ---------- Richieste ----------

    public static function requests()
    {
        $r = get_option(self::REQ);
        return is_array($r) ? $r : [];
    }

    private static function save_requests($r)
    {
        update_option(self::REQ, $r, false);
    }

    public static function pending_count()
    {
        return count(array_filter(self::requests(), function ($x) {
            return ($x['status'] ?? '') === 'pending';
        }));
    }

    // ---------- Pulsante sulla pagina di accesso ----------

    public static function button()
    {
        if (!self::is_on()) {
            return;
        }
        $args = ['action' => 'znk_google'];
        if (!empty($_REQUEST['redirect_to'])) {
            $args['redirect_to'] = rawurlencode(wp_unslash($_REQUEST['redirect_to']));
        }
        $url = add_query_arg($args, wp_login_url());
        echo '<div class="znk-google" style="margin:0 0 16px">';
        echo '<a href="' . esc_url($url) . '" class="button button-large" style="display:flex;align-items:center;justify-content:center;gap:8px;width:100%;box-sizing:border-box">';
        echo '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>';
        echo 'Accedi con Google</a>';
        echo '<p style="text-align:center;margin:12px 0 0;color:#646970">oppure con nome utente e password</p></div>';
    }

    // ---------- Avvio: wp-login.php?action=znk_google ----------

    private static function b64url($bin)
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    private static function cookie_path()
    {
        return COOKIEPATH ? COOKIEPATH : '/';
    }

    public static function start()
    {
        nocache_headers();
        if (!self::is_on()) {
            self::page('Accesso con Google non disponibile', 'L\'accesso con Google non è attivo su questo sito. Accedi con nome utente e password.', ZNK_App::login_url());
        }
        $state = 'znkl.' . self::b64url(random_bytes(32));
        $nonce = self::b64url(random_bytes(24));
        $verifier = self::b64url(random_bytes(48));
        $redirect = isset($_GET['redirect_to']) ? wp_validate_redirect(wp_unslash($_GET['redirect_to']), '') : '';
        set_transient('znk_gl_' . hash('sha256', $state), ['nonce' => $nonce, 'verifier' => $verifier, 'redirect' => $redirect], 10 * MINUTE_IN_SECONDS);
        // Lega la richiesta a questo browser: senza il cookie il ritorno da Google non vale.
        setcookie(self::COOKIE, $state, [
            'expires' => time() + 10 * MINUTE_IN_SECONDS,
            'path' => self::cookie_path(),
            'secure' => is_ssl(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        $url = add_query_arg(array_map('rawurlencode', [
            'client_id' => ZNK_GTasks::client_id(),
            'redirect_uri' => ZNK_GTasks::redirect_uri(),
            'response_type' => 'code',
            'scope' => 'openid email profile',
            'state' => $state,
            'nonce' => $nonce,
            'code_challenge' => self::b64url(hash('sha256', $verifier, true)),
            'code_challenge_method' => 'S256',
            'prompt' => 'select_account',
            'access_type' => 'online',
        ]), 'https://accounts.google.com/o/oauth2/v2/auth');
        wp_redirect($url);
        exit;
    }

    // ---------- Ritorno da Google (stessa pagina di Google Tasks) ----------

    public static function is_login_state($state)
    {
        return is_string($state) && preg_match(self::STATE_RE, $state);
    }

    public static function callback()
    {
        nocache_headers();
        $state = isset($_GET['state']) ? (string) wp_unslash($_GET['state']) : '';
        $cookie = isset($_COOKIE[self::COOKIE]) ? (string) wp_unslash($_COOKIE[self::COOKIE]) : '';
        setcookie(self::COOKIE, '', ['expires' => time() - 3600, 'path' => self::cookie_path(), 'secure' => is_ssl(), 'httponly' => true, 'samesite' => 'Lax']);
        $key = 'znk_gl_' . hash('sha256', $state);
        $t = get_transient($key);
        delete_transient($key); // monouso
        $retry = ZNK_App::login_url('', true);
        if ($cookie === '' || !hash_equals($cookie, $state) || !is_array($t)) {
            self::page('Accesso non riuscito', 'La richiesta è scaduta o è stata aperta in un altro browser. Riprova.', $retry, 'Riprova');
        }
        if (!empty($_GET['error'])) {
            self::page('Accesso annullato', 'Hai annullato l\'accesso con Google.', ZNK_App::login_url(), 'Torna all\'accesso');
        }
        if (!self::is_on()) {
            self::page('Accesso con Google non disponibile', 'L\'accesso con Google non è attivo su questo sito.', ZNK_App::login_url());
        }
        $code = isset($_GET['code']) ? (string) wp_unslash($_GET['code']) : '';
        if ($code === '' || strlen($code) > 2048) {
            self::page('Accesso non riuscito', 'Google non ha restituito un codice valido. Riprova.', $retry, 'Riprova');
        }
        $claims = self::exchange($code, $t['verifier'], $t['nonce']);
        if (is_wp_error($claims)) {
            self::page('Accesso non riuscito', $claims->get_error_message(), $retry, 'Riprova');
        }
        self::finish($claims, $t['redirect']);
    }

    /** Scambia il codice e verifica l'id_token. @return array|WP_Error claims */
    private static function exchange($code, $verifier, $nonce)
    {
        $cid = ZNK_GTasks::client_id();
        $r = wp_remote_post('https://oauth2.googleapis.com/token', ['timeout' => 20, 'body' => [
            'client_id' => $cid,
            'client_secret' => ZNK_GTasks::client_secret(),
            'grant_type' => 'authorization_code',
            'code' => $code,
            'code_verifier' => $verifier,
            'redirect_uri' => ZNK_GTasks::redirect_uri(),
        ]]);
        if (is_wp_error($r)) {
            return new WP_Error('znk_gl_net', 'Google non risponde: riprova tra poco.');
        }
        $j = json_decode(wp_remote_retrieve_body($r), true);
        if ((int) wp_remote_retrieve_response_code($r) !== 200 || !is_array($j) || empty($j['id_token']) || !is_string($j['id_token'])) {
            return new WP_Error('znk_gl_token', 'Google ha rifiutato la richiesta. Riprova.');
        }
        return self::verify_id_token($j['id_token'], $cid, $nonce);
    }

    /**
     * Controlla i dati dell'id_token. Il token arriva direttamente da
     * oauth2.googleapis.com su HTTPS con il segreto del client (e PKCE), quindi
     * secondo OpenID Connect (3.1.3.7, punto 6) la connessione TLS vale come
     * verifica dell'emittente al posto della firma; i controlli su
     * emittente, destinatario, scadenza e nonce si fanno comunque.
     */
    public static function verify_id_token($jwt, $cid, $nonce)
    {
        $bad = new WP_Error('znk_gl_idtoken', 'Risposta di Google non valida. Riprova.');
        $p = explode('.', $jwt);
        if (count($p) !== 3) {
            return $bad;
        }
        $c = json_decode(base64_decode(strtr($p[1], '-_', '+/')), true);
        if (!is_array($c)) {
            return $bad;
        }
        $aud = isset($c['aud']) ? (array) $c['aud'] : [];
        $now = time();
        if (!in_array($c['iss'] ?? '', ['https://accounts.google.com', 'accounts.google.com'], true)
            || !in_array($cid, $aud, true)
            || (isset($c['azp']) && $c['azp'] !== $cid)
            || (int) ($c['exp'] ?? 0) < $now - 60
            || (int) ($c['iat'] ?? 0) > $now + 300
            || !is_string($c['nonce'] ?? null) || !hash_equals($nonce, $c['nonce'])
            || !is_string($c['sub'] ?? null) || !preg_match('/^[0-9A-Za-z_-]{1,255}$/', $c['sub'])) {
            return $bad;
        }
        $email = is_string($c['email'] ?? null) ? strtolower(trim($c['email'])) : '';
        if ($email === '' || !is_email($email) || ($c['email_verified'] ?? false) !== true && ($c['email_verified'] ?? '') !== 'true') {
            return new WP_Error('znk_gl_email', 'Il tuo account Google non ha un indirizzo email verificato.');
        }
        return [
            'sub' => $c['sub'],
            'email' => $email,
            'name' => is_string($c['name'] ?? null) ? sanitize_text_field($c['name']) : '',
            'hd' => is_string($c['hd'] ?? null) ? strtolower($c['hd']) : '',
        ];
    }

    /** Google è autorevole per l'email: Gmail, o dominio Workspace dichiarato (hd). */
    private static function authoritative($c)
    {
        $dom = substr(strrchr($c['email'], '@'), 1);
        return in_array($dom, ['gmail.com', 'googlemail.com'], true) || ($c['hd'] !== '' && $c['hd'] === $dom);
    }

    private static function is_admin_user($user)
    {
        return user_can($user, 'manage_options') || (is_multisite() && is_super_admin($user->ID));
    }

    private static function user_by_sub($sub)
    {
        $u = get_users(['meta_key' => self::META, 'meta_value' => $sub, 'number' => 2, 'count_total' => false]);
        return count($u) === 1 ? $u[0] : null;
    }

    private static function finish($c, $redirect)
    {
        $user = self::user_by_sub($c['sub']);
        if (!$user) {
            $existing = get_user_by('email', $c['email']);
            if ($existing) {
                $linked = get_user_meta($existing->ID, self::META, true);
                if (self::is_admin_user($existing) || !self::authoritative($c) || ($linked !== '' && $linked !== $c['sub'])) {
                    self::page('Usa nome utente e password', 'Esiste già un utente del sito con questo indirizzo email. Per sicurezza accedi con nome utente e password.', ZNK_App::login_url(), 'Vai all\'accesso');
                }
                if (ZNK_Users::is_enabled($existing->ID)) {
                    update_user_meta($existing->ID, self::META, $c['sub']);
                    $user = $existing;
                } else {
                    self::request($c, $existing->ID);
                }
            } else {
                self::request($c, 0);
            }
        }
        if (self::is_admin_user($user)) {
            self::page('Usa nome utente e password', 'Gli amministratori del sito accedono con nome utente e password.', ZNK_App::login_url(), 'Vai all\'accesso');
        }
        if (!ZNK_Users::is_enabled($user->ID)) {
            self::page('Accesso sospeso', 'Il tuo accesso a ZNoteKeeper è stato sospeso dall\'amministratore del sito.', home_url('/'), 'Torna al sito');
        }
        wp_set_auth_cookie($user->ID, false, is_ssl());
        do_action('wp_login', $user->user_login, $user);
        wp_safe_redirect($redirect ? $redirect : ZNK_App::url('pair/'));
        exit;
    }

    /** Registra (o ritrova) la richiesta e mostra la pagina di attesa. Non ritorna. */
    private static function request($c, $user_id)
    {
        $all = self::requests();
        $r = $all[$c['sub']] ?? null;
        if ($r && $r['status'] === 'rejected') {
            self::page('Richiesta non accolta', 'L\'amministratore del sito non ha approvato la tua richiesta di accesso a ZNoteKeeper.', home_url('/'), 'Torna al sito');
        }
        if (!$r) {
            if (self::pending_count() >= self::MAX_PENDING) {
                self::page('Richieste chiuse', 'In questo momento ci sono troppe richieste in attesa. Riprova più avanti.', home_url('/'), 'Torna al sito');
            }
            $all[$c['sub']] = [
                'status' => 'pending',
                'email' => $c['email'],
                'name' => mb_substr($c['name'], 0, 120),
                'user_id' => (int) $user_id,
                'at' => ZNK_DB::now(),
            ];
            self::save_requests($all);
            self::notify_admin($all[$c['sub']]);
        }
        self::page('Richiesta inviata', 'Grazie! La tua richiesta di accesso a ZNoteKeeper (' . $c['email'] . ') è in attesa di approvazione da parte dell\'amministratore del sito. Riceverai un\'email appena sarà approvata.', home_url('/'), 'Torna al sito');
    }

    private static function notify_admin($r)
    {
        $site = wp_specialchars_decode(get_bloginfo('name'), ENT_QUOTES);
        $who = trim($r['name'] . ' <' . $r['email'] . '>');
        $body = "Nuova richiesta di accesso a ZNoteKeeper con Google:\n\n$who\n"
            . ($r['user_id'] ? "(collegata all'utente esistente con la stessa email)\n" : '')
            . "\nApprova o rifiuta da Utenti › ZNoteKeeper › Accesso con Google:\n"
            . admin_url('users.php?page=znotekeeper&tab=glogin') . "\n\n"
            . "Finché non approvi non viene creato nessun utente.\n";
        wp_mail(get_option('admin_email'), "[$site] Richiesta di accesso a ZNoteKeeper: {$r['email']}", $body);
    }

    // ---------- Approvazione (amministratore) ----------

    public static function handle_admin()
    {
        if (!current_user_can('manage_options')) {
            wp_die('Non autorizzato.');
        }
        check_admin_referer('znk_glogin');
        $op = isset($_POST['op']) ? sanitize_key($_POST['op']) : '';
        $back = function ($m) {
            wp_safe_redirect(admin_url('users.php?page=znotekeeper&tab=glogin&znk_msg=' . $m));
            exit;
        };
        if ($op === 'settings') {
            $on = !empty($_POST['on']);
            if ($on && !ZNK_GTasks::client_id()) {
                $back('glnoclient');
            }
            self::set_on($on);
            $back('glsaved');
        }
        $sub = isset($_POST['sub']) ? (string) wp_unslash($_POST['sub']) : '';
        $all = self::requests();
        if (!isset($all[$sub])) {
            $back('glnoreq');
        }
        $r = $all[$sub];
        if ($op === 'reject') {
            $all[$sub]['status'] = 'rejected';
            self::save_requests($all);
            $back('glrejected');
        }
        if ($op === 'forget') {
            unset($all[$sub]);
            self::save_requests($all);
            $back('glforgot');
        }
        if ($op !== 'approve') {
            $back('glnoreq');
        }
        $uid = self::approve($sub, $r);
        if (is_wp_error($uid)) {
            set_transient('znk_gl_err', $uid->get_error_message(), 300);
            $back('glerr');
        }
        unset($all[$sub]);
        self::save_requests($all);
        $back('glapproved');
    }

    /** Crea (o collega) l'utente WordPress e lo abilita a ZNoteKeeper. */
    private static function approve($sub, $r)
    {
        $other = self::user_by_sub($sub);
        if ($other) {
            $uid = $other->ID;
        } elseif (!empty($r['user_id']) && ($u = get_userdata($r['user_id'])) && strtolower($u->user_email) === $r['email']) {
            $uid = $u->ID;
        } elseif (get_user_by('email', $r['email'])) {
            return new WP_Error('znk_gl_exists', 'Nel frattempo è stato creato un utente con la stessa email: abilitalo dalla scheda Utenti.');
        } else {
            $base = sanitize_user(strtolower(strstr($r['email'], '@', true)), true);
            $base = $base !== '' ? substr($base, 0, 50) : 'utente';
            $login = $base;
            for ($i = 2; username_exists($login); $i++) {
                $login = $base . $i;
            }
            $parts = preg_split('/\s+/', trim($r['name']), 2);
            $uid = wp_insert_user([
                'user_login' => $login,
                'user_pass' => wp_generate_password(32, true, true),
                'user_email' => $r['email'],
                'display_name' => $r['name'] !== '' ? $r['name'] : $login,
                'first_name' => $parts[0] ?? '',
                'last_name' => $parts[1] ?? '',
                'role' => 'subscriber',
            ]);
            if (is_wp_error($uid)) {
                return $uid;
            }
        }
        if (self::is_admin_user(get_userdata($uid))) {
            return new WP_Error('znk_gl_admin', 'Non si può collegare Google a un amministratore.');
        }
        update_user_meta($uid, self::META, $sub);
        if (ZNK_Users::is_enabled($uid)) {
            ZNK_Users::send_invite($uid);
        } else {
            ZNK_Users::set_enabled($uid, true); // manda l'email di invito
        }
        return $uid;
    }

    public static function admin_tab()
    {
        $o = get_option(self::OPT);
        $on = is_array($o) && !empty($o['on']);
        $client = (bool) ZNK_GTasks::client_id();
        $form = function ($op, $sub, $label, $cls = 'button', $confirm = '') {
            $s = '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '" style="display:inline-block;margin-right:6px">';
            $s .= wp_nonce_field('znk_glogin', '_wpnonce', true, false);
            $s .= '<input type="hidden" name="action" value="znk_glogin"><input type="hidden" name="op" value="' . esc_attr($op) . '"><input type="hidden" name="sub" value="' . esc_attr($sub) . '">';
            $s .= '<button class="' . esc_attr($cls) . '"' . ($confirm ? ' onclick="return confirm(\'' . esc_js($confirm) . '\')"' : '') . '>' . esc_html($label) . '</button></form>';
            return $s;
        };
        echo '<div style="max-width:900px">';
        echo '<p>Con l\'accesso con Google chi non ha un utente sul sito può chiedere di usare ZNoteKeeper: sulla pagina di accesso compare «Accedi con Google». Al primo accesso ricevi un\'email e la richiesta compare qui sotto. <b>Finché non approvi non viene creato nessun utente.</b> Quando approvi, viene creato l\'utente WordPress (ruolo Sottoscrittore), abilitato a ZNoteKeeper, e la persona riceve l\'email di invito.</p>';
        echo '<p>Google serve solo per entrare nel sito: le note restano chiuse con la password che l\'utente sceglie al primo sblocco. Gli amministratori non possono accedere con Google. Un utente già esistente con la stessa email viene collegato solo se l\'email è Gmail o di un dominio Google Workspace.</p>';
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
        wp_nonce_field('znk_glogin');
        echo '<input type="hidden" name="action" value="znk_glogin"><input type="hidden" name="op" value="settings"><table class="form-table" role="presentation">';
        echo '<tr><th>Accesso con Google</th><td><label><input type="checkbox" name="on" value="1"' . checked($on, true, false) . ($client ? '' : ' disabled') . '> Mostra «Accedi con Google» nella pagina di accesso</label>';
        echo '<p class="description">' . ($client ? 'Usa lo stesso client di Google della scheda Google Tasks e lo stesso URI di reindirizzamento: in Google Cloud non serve aggiungere nulla.' : 'Prima configura ID e segreto del client nella scheda Google Tasks.') . '</p></td></tr>';
        echo '</table>';
        submit_button('Salva');
        echo '</form>';

        $all = self::requests();
        uasort($all, function ($a, $b) {
            return strcmp($b['at'], $a['at']);
        });
        $pend = array_filter($all, function ($r) {
            return $r['status'] === 'pending';
        });
        $rej = array_filter($all, function ($r) {
            return $r['status'] === 'rejected';
        });
        echo '<h2>Richieste in attesa (' . count($pend) . ')</h2>';
        if (!$pend) {
            echo '<p class="description">Nessuna richiesta in attesa.</p>';
        } else {
            echo '<table class="widefat striped"><thead><tr><th>Persona</th><th>Richiesta il</th><th>Azioni</th></tr></thead><tbody>';
            foreach ($pend as $sub => $r) {
                echo '<tr><td><strong>' . esc_html($r['name'] !== '' ? $r['name'] : $r['email']) . '</strong><br><span class="description">' . esc_html($r['email']) . ($r['user_id'] ? ' · utente già esistente' : '') . '</span></td>';
                echo '<td>' . esc_html(get_date_from_gmt($r['at'], 'd/m/Y H:i')) . '</td><td>';
                echo $form('approve', $sub, 'Approva', 'button button-primary');
                echo $form('reject', $sub, 'Rifiuta', 'button', 'Rifiutare la richiesta di ' . $r['email'] . '?');
                echo '</td></tr>';
            }
            echo '</tbody></table>';
        }
        if ($rej) {
            echo '<h2>Rifiutate</h2><p class="description">Chi è stato rifiutato vede «Richiesta non accolta» se riprova. Elimina la riga per permettergli di chiedere di nuovo.</p>';
            echo '<table class="widefat striped"><tbody>';
            foreach ($rej as $sub => $r) {
                echo '<tr><td>' . esc_html(trim($r['name'] . ' · ' . $r['email'], ' ·')) . '</td><td>' . esc_html(get_date_from_gmt($r['at'], 'd/m/Y')) . '</td><td>';
                echo $form('approve', $sub, 'Approva', 'button') . $form('forget', $sub, 'Elimina', 'button-link');
                echo '</td></tr>';
            }
            echo '</tbody></table>';
        }
        echo '</div>';
    }

    // ---------- Pagina di messaggio ----------

    public static function page($title, $text, $link, $label = 'Continua')
    {
        status_header(200);
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('X-Frame-Options: DENY');
        header("Content-Security-Policy: default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
        echo '<meta name="robots" content="noindex,nofollow"><title>' . esc_html($title) . ' · ZNoteKeeper</title>';
        echo '<link rel="stylesheet" href="' . esc_url(ZNK_App::asset('app.css')) . '">';
        $style = ZNK_Style::app_css();
        if ($style !== '') {
            echo '<style>' . str_replace('</', '<\\/', $style) . '</style>';
        }
        echo '</head><body><div class="app"><section class="screen lock"><div class="logo">ZN</div>';
        echo '<h2>' . esc_html($title) . '</h2><p>' . esc_html($text) . '</p>';
        echo '<a class="btn" href="' . esc_url($link) . '">' . esc_html($label) . '</a>';
        echo '</section></div></body></html>';
        exit;
    }
}
