package it.zaramella.znotekeeper;

import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Stesso formato dell'app web (crypto.js): AES-256-GCM, IV di 12 byte, id dell'elemento come dati aggiuntivi. */
final class Crypto {
    private static final SecureRandom RND = new SecureRandom();

    private Crypto() {}

    static byte[] gcm(int mode, byte[] key, byte[] iv, byte[] aad, byte[] in) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        if (aad != null) c.updateAAD(aad);
        return c.doFinal(in);
    }

    static String decItem(byte[] mk, String id, String s) throws Exception {
        if (s == null || !s.startsWith("v1.")) throw new Exception("formato");
        byte[] u = Base64.decode(s.substring(3), Base64.NO_WRAP);
        byte[] iv = new byte[12];
        System.arraycopy(u, 0, iv, 0, 12);
        byte[] ct = new byte[u.length - 12];
        System.arraycopy(u, 12, ct, 0, ct.length);
        return new String(gcm(Cipher.DECRYPT_MODE, mk, iv, id.getBytes(StandardCharsets.UTF_8), ct), StandardCharsets.UTF_8);
    }

    static String encItem(byte[] mk, String id, String json) throws Exception {
        byte[] iv = new byte[12];
        RND.nextBytes(iv);
        byte[] ct = gcm(Cipher.ENCRYPT_MODE, mk, iv, id.getBytes(StandardCharsets.UTF_8), json.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[12 + ct.length];
        System.arraycopy(iv, 0, out, 0, 12);
        System.arraycopy(ct, 0, out, 12, ct.length);
        return "v1." + Base64.encodeToString(out, Base64.NO_WRAP);
    }

    /** Apre la chiave dello spazio arrivata dal collegamento (aesEnc dell'app web con dati aggiuntivi 'znk-widget'). */
    static byte[] unwrap(byte[] k, String ivB64, String ctB64) throws Exception {
        return gcm(Cipher.DECRYPT_MODE, k, Base64.decode(ivB64, Base64.NO_WRAP), "znk-widget".getBytes(StandardCharsets.UTF_8), Base64.decode(ctB64, Base64.NO_WRAP));
    }
}
