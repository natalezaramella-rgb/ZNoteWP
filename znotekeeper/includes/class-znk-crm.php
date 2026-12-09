<?php
if (!defined('ABSPATH')) {
    exit;
}

/**
 * CRM per agenti: attivazione per utente, organigramma (superiore) e ruolo «gestione catalogo».
 * I dati dei clienti restano cifrati nel browser; qui c'è solo chi può fare cosa.
 */
class ZNK_Crm
{
    const META = 'znk_crm';

    public static function init()
    {
        add_action('admin_post_znk_crm', [__CLASS__, 'handle_admin']);
    }

    /** @return array{on:bool,boss:int,cat:bool} */
    public static function get($uid)
    {
        $m = get_user_meta((int) $uid, self::META, true);
        $m = is_array($m) ? $m : [];
        return ['on' => !empty($m['on']), 'boss' => isset($m['boss']) ? (int) $m['boss'] : 0, 'cat' => !empty($m['cat'])];
    }

    public static function is_on($uid)
    {
        return self::get($uid)['on'] && ZNK_Users::is_enabled($uid);
    }

    /** Tutti gli utenti con il CRM acceso: [id => conf]. */
    public static function members()
    {
        global $wpdb;
        $ids = $wpdb->get_col($wpdb->prepare("SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = %s", self::META));
        $out = [];
        foreach ($ids as $id) {
            $c = self::get($id);
            if ($c['on'] && ZNK_Users::is_enabled($id)) {
                $out[(int) $id] = $c;
            }
        }
        return $out;
    }

    /** Sottoposti diretti e indiretti di $uid (senza cicli). */
    public static function team($uid)
    {
        $all = self::members();
        $out = [];
        $q = [(int) $uid];
        while ($q) {
            $b = array_shift($q);
            foreach ($all as $id => $c) {
                if ($c['boss'] === $b && $id !== (int) $uid && !isset($out[$id])) {
                    $out[$id] = $c;
                    $q[] = $id;
                }
            }
        }
        return array_keys($out);
    }

    /** Catena dei superiori di $uid. */
    public static function bosses($uid)
    {
        $out = [];
        $c = self::get($uid);
        while ($c['boss'] && !in_array($c['boss'], $out, true) && $c['boss'] !== (int) $uid) {
            $out[] = $c['boss'];
            $c = self::get($c['boss']);
        }
        return $out;
    }

    /** Informazioni per l'app. */
    public static function me($uid)
    {
        $c = self::get($uid);
        if (!$c['on']) {
            return null;
        }
        $all = self::members();
        $people = [];
        foreach ($all as $id => $m) {
            $wp = get_userdata($id);
            if ($wp) {
                $people[] = ['id' => $id, 'name' => ZNK_Users::name($wp), 'boss' => $m['boss'], 'cat' => $m['cat']];
            }
        }
        return [
            'id' => (int) $uid,
            'boss' => $c['boss'],
            'cat' => $c['cat'] || user_can($uid, 'manage_options'),
            'team' => self::team($uid),
            'people' => $people,
        ];
    }

    public static function handle_admin()
    {
        if (!current_user_can('manage_options')) {
            wp_die('Non autorizzato.');
        }
        check_admin_referer('znk_crm');
        $rows = isset($_POST['crm']) && is_array($_POST['crm']) ? wp_unslash($_POST['crm']) : [];
        foreach ($rows as $uid => $r) {
            $uid = (int) $uid;
            if (!get_userdata($uid)) {
                continue;
            }
            $boss = isset($r['boss']) ? (int) $r['boss'] : 0;
            if ($boss === $uid) {
                $boss = 0;
            }
            update_user_meta($uid, self::META, ['on' => !empty($r['on']) ? 1 : 0, 'boss' => $boss, 'cat' => !empty($r['cat']) ? 1 : 0]);
        }
        // Niente cicli: chi finirebbe sotto se stesso perde il superiore.
        foreach (array_keys($rows) as $uid) {
            $seen = [];
            $c = self::get($uid);
            $b = $c['boss'];
            while ($b) {
                if ($b === (int) $uid || isset($seen[$b])) {
                    update_user_meta((int) $uid, self::META, ['on' => $c['on'] ? 1 : 0, 'boss' => 0, 'cat' => $c['cat'] ? 1 : 0]);
                    break;
                }
                $seen[$b] = 1;
                $b = self::get($b)['boss'];
            }
        }
        wp_safe_redirect(add_query_arg(['page' => 'znotekeeper', 'tab' => 'crm', 'znk_msg' => 'crmsaved'], admin_url('users.php')));
        exit;
    }

    public static function admin_tab()
    {
        global $wpdb;
        $rows = $wpdb->get_results('SELECT user_id FROM ' . ZNK_DB::t('users') . ' WHERE enabled = 1', OBJECT_K);
        $users = array_values(array_filter(get_users(['orderby' => 'display_name', 'number' => 500]), function ($u) use ($rows) {
            return isset($rows[$u->ID]);
        }));
        echo '<p>Il CRM per agenti si accende per singolo utente. <b>Superiore</b> costruisce l\'organigramma: chi sta sopra vede appuntamenti, visite e opportunità dei sottoposti e dà loro obiettivi e listini. <b>Gestione catalogo</b> può modificare prodotti e listini (gli amministratori possono sempre).</p>';
        if (!$users) {
            echo '<p>Prima abilita qualche utente a ZNoteKeeper nella scheda Utenti.</p>';
            return;
        }
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
        wp_nonce_field('znk_crm');
        echo '<input type="hidden" name="action" value="znk_crm">';
        echo '<table class="widefat striped" style="max-width:900px"><thead><tr><th>Utente</th><th>CRM</th><th>Superiore</th><th>Gestione catalogo</th></tr></thead><tbody>';
        foreach ($users as $u) {
            $c = self::get($u->ID);
            $id = (int) $u->ID;
            echo '<tr><td><strong>' . esc_html(ZNK_Users::name($u)) . '</strong><br><span class="description">' . esc_html($u->user_login) . '</span></td>';
            echo '<td><input type="hidden" name="crm[' . $id . '][x]" value="1"><label><input type="checkbox" name="crm[' . $id . '][on]" value="1"' . checked($c['on'], true, false) . '> Attivo</label></td>';
            echo '<td><select name="crm[' . $id . '][boss]"><option value="0">— nessuno —</option>';
            foreach ($users as $o) {
                if ($o->ID !== $u->ID) {
                    echo '<option value="' . (int) $o->ID . '"' . selected($c['boss'], (int) $o->ID, false) . '>' . esc_html(ZNK_Users::name($o)) . '</option>';
                }
            }
            echo '</select></td>';
            echo '<td><label><input type="checkbox" name="crm[' . $id . '][cat]" value="1"' . checked($c['cat'], true, false) . '> Sì</label></td></tr>';
        }
        echo '</tbody></table><p><button class="button button-primary">Salva</button></p></form>';
    }
}
