package it.zaramella.znotekeeper;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Chiamate all'API REST del plugin con il token del widget. */
final class Api {
    static final class Err extends Exception {
        final int status;
        final String code;
        Err(String msg, int status, String code) {
            super(msg);
            this.status = status;
            this.code = code;
        }
        boolean unlinked() {
            return "znk_no_device".equals(code) || "znk_disabled".equals(code) || "znk_scope".equals(code);
        }
    }

    private Api() {}

    static String url(String rest, String path) {
        int i = path.indexOf('?');
        String p = i < 0 ? path : path.substring(0, i);
        String q = i < 0 ? null : path.substring(i + 1);
        if (rest.contains("?")) return rest + p + (q != null ? "&" + q : "");
        return rest + p + (q != null ? "?" + q : "");
    }

    static JSONObject call(String rest, String token, String method, String path, JSONObject body) throws Err {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url(rest, path)).openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("X-ZNK-Token", token);
            c.setRequestProperty("User-Agent", "ZNoteKeeperWidget/" + BuildInfo.VERSION);
            if (body != null) {
                byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(b.length);
                OutputStream os = c.getOutputStream();
                os.write(b);
                os.close();
            }
            int st = c.getResponseCode();
            InputStream in = st >= 400 ? c.getErrorStream() : c.getInputStream();
            String txt = "";
            if (in != null) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                in.close();
                txt = new String(bo.toByteArray(), StandardCharsets.UTF_8);
            }
            JSONObject j = null;
            try {
                j = new JSONObject(txt);
            } catch (Exception ignored) {
            }
            if (st >= 400) {
                String msg = j != null ? j.optString("message", "") : "";
                if (msg.isEmpty()) msg = "Errore del sito (" + st + ").";
                throw new Err(msg, st, j != null ? j.optString("code", "") : "");
            }
            return j != null ? j : new JSONObject();
        } catch (Err e) {
            throw e;
        } catch (Exception e) {
            throw new Err("Nessuna connessione con il sito.", 0, "offline");
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
