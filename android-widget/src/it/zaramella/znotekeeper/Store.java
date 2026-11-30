package it.zaramella.znotekeeper;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Dati dell'app sul telefono. Token del widget, chiave dello spazio e copia delle attività
 * sono salvati cifrati con una chiave AES che vive nel Keystore di Android (hardware, non esportabile).
 */
final class Store {
    private static final String ALIAS = "znk_widget";
    private static final String PREFS = "znk";

    private Store() {}

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build());
            kg.generateKey();
        }
        return (SecretKey) ks.getKey(ALIAS, null);
    }

    static String seal(byte[] plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = c.doFinal(plain);
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    static byte[] open(String s) throws Exception {
        int i = s.indexOf(':');
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(s.substring(0, i), Base64.NO_WRAP)));
        return c.doFinal(Base64.decode(s.substring(i + 1), Base64.NO_WRAP));
    }

    private static String openStr(Context c, String k) {
        String v = prefs(c).getString(k, null);
        if (v == null) return null;
        try {
            return new String(open(v), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    static boolean paired(Context c) {
        return prefs(c).getString("tok", null) != null;
    }

    static String rest(Context c) { return prefs(c).getString("rest", ""); }
    static String app(Context c) { return prefs(c).getString("app", ""); }
    static String site(Context c) { return prefs(c).getString("site", ""); }
    static String user(Context c) { return prefs(c).getString("user", ""); }
    static String token(Context c) { return openStr(c, "tok"); }

    static byte[] mk(Context c) {
        String v = prefs(c).getString("mk", null);
        if (v == null) return null;
        try {
            return open(v);
        } catch (Exception e) {
            return null;
        }
    }

    static void savePair(Context c, String rest, String app, String site, String user, String token, byte[] mk) throws Exception {
        prefs(c).edit().clear()
                .putString("rest", rest).putString("app", app).putString("site", site).putString("user", user)
                .putString("tok", seal(token.getBytes(StandardCharsets.UTF_8)))
                .putString("mk", seal(mk))
                .commit();
    }

    static void clear(Context c) {
        prefs(c).edit().clear().commit();
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            ks.deleteEntry(ALIAS);
        } catch (Exception ignored) {
        }
    }

    static JSONObject cache(Context c) {
        String s = openStr(c, "cache");
        try {
            return s != null ? new JSONObject(s) : new JSONObject();
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static void saveCache(Context c, JSONObject o) {
        try {
            prefs(c).edit().putString("cache", seal(o.toString().getBytes(StandardCharsets.UTF_8))).commit();
        } catch (Exception ignored) {
        }
    }

    static String widgetList(Context c, int id) { return prefs(c).getString("w" + id, null); }
    static void setWidgetList(Context c, int id, String list) { prefs(c).edit().putString("w" + id, list).commit(); }
    static void forgetWidget(Context c, int id) { prefs(c).edit().remove("w" + id).commit(); }

    static long lastSync(Context c) { return prefs(c).getLong("last", 0); }
    static String error(Context c) { return prefs(c).getString("err", null); }
    static void setSynced(Context c, String err) {
        SharedPreferences.Editor e = prefs(c).edit();
        if (err == null) e.putLong("last", System.currentTimeMillis()).remove("err");
        else e.putString("err", err);
        e.commit();
    }
}
