package it.zaramella.znotekeeper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Agenda per Android Auto e per i promemoria letti: attività con data, riunioni di oggi e domani,
 * azioni assegnate a «Io» (dalle riunioni e dai progetti). Legge solo la copia cifrata sul telefono.
 */
final class Agenda {
    static final String ME = "Io";

    static final int TASK = 1, MEETING = 2, ACTION = 3, VISIT = 4;

    static final class Entry {
        int type;
        String id;          // attività o riunione
        String title;
        String day;         // AAAA-MM-GG o ""
        String time;        // HH:MM o ""
        long at;            // millisecondi, 0 se senza ora
        String place = "";
        String where = "";  // elenco, progetto o riunione di provenienza
        String notes = "";
        String phone = "";
        boolean late;
    }

    private Agenda() {}

    static String day(int add) {
        Calendar k = Calendar.getInstance();
        k.add(Calendar.DATE, add);
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(k.getTime());
    }

    /** Data e ora della riunione: ISO con fuso (dall'app web) o locale «AAAA-MM-GG HH:MM». */
    static Date parseStart(String s) {
        if (s == null || s.length() < 10) return null;
        if (s.endsWith("Z")) s = s.substring(0, s.length() - 1) + "+0000";
        else if (s.matches(".*[+-]\\d{2}:\\d{2}$")) s = s.substring(0, s.length() - 3) + s.substring(s.length() - 2);
        String[] fmts = {"yyyy-MM-dd'T'HH:mm:ss.SSSZ", "yyyy-MM-dd'T'HH:mm:ssZ", "yyyy-MM-dd'T'HH:mmZ", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm"};
        for (String f : fmts) {
            try {
                SimpleDateFormat p = new SimpleDateFormat(f, Locale.US);
                p.setLenient(false);
                java.text.ParsePosition pos = new java.text.ParsePosition(0);
                Date d = p.parse(s, pos);
                if (d != null && pos.getIndex() == s.length()) return d;
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    static long at(String date, String time) {
        if (date == null || date.length() != 10) return 0;
        Calendar k = Sync.parseDay(date);
        if (time != null && time.matches("\\d{1,2}:\\d{2}")) {
            String[] p = time.split(":");
            k.set(Calendar.HOUR_OF_DAY, Integer.parseInt(p[0]));
            k.set(Calendar.MINUTE, Integer.parseInt(p[1]));
            return k.getTimeInMillis();
        }
        return 0;
    }

    private static String listTitle(JSONObject cache, String parent) {
        JSONObject l = Sync.find(cache, "lists", parent);
        if (l != null) return l.optString("title");
        JSONObject t = Sync.find(cache, "tasks", parent);
        return t != null ? listTitle(cache, t.optString("parent")) : "";
    }

    private static boolean mine(JSONArray resp) {
        if (resp == null) return false;
        for (int i = 0; i < resp.length(); i++) if (ME.equalsIgnoreCase(resp.optString(i).trim())) return true;
        return false;
    }

    /** Attività da fare con data fino a domani (le scadute sono «in ritardo») e riunioni di oggi e domani. */
    static List<Entry> days(JSONObject cache) {
        String today = day(0), tomorrow = day(1);
        List<Entry> out = new ArrayList<>();
        for (JSONObject t : Sync.asList(cache.optJSONArray("tasks"))) {
            if (t.optBoolean("completed")) continue;
            JSONObject d = t.optJSONObject("d");
            JSONObject due = d != null ? d.optJSONObject("due") : null;
            String date = due != null ? due.optString("date", "") : "";
            if (date.length() != 10 || date.compareTo(tomorrow) > 0) continue;
            Entry e = new Entry();
            e.type = TASK;
            e.id = t.optString("id");
            e.title = d.optString("title", "").trim();
            if (e.title.isEmpty()) e.title = "Senza titolo";
            e.late = date.compareTo(today) < 0;
            e.day = e.late ? today : date;
            e.time = due.isNull("time") ? "" : due.optString("time", "");
            e.at = at(date, e.time);
            e.where = listTitle(cache, t.optString("parent"));
            e.notes = d.optString("notes", "");
            out.add(e);
        }
        SimpleDateFormat dayF = new SimpleDateFormat("yyyy-MM-dd", Locale.US), hm = new SimpleDateFormat("HH:mm", Locale.US);
        for (JSONObject m : Sync.asList(cache.optJSONArray("meetings"))) {
            Date st = parseStart(m.optString("start"));
            if (st == null) continue;
            String date = dayF.format(st);
            if (!date.equals(today) && !date.equals(tomorrow)) continue;
            Entry e = new Entry();
            e.type = MEETING;
            e.id = m.optString("id");
            e.title = m.optString("title", "").trim();
            if (e.title.isEmpty()) e.title = "Riunione";
            e.day = date;
            e.time = hm.format(st);
            e.at = st.getTime();
            e.place = m.optString("place", "").trim();
            JSONObject p = Sync.find(cache, "projects", m.optString("proj"));
            e.where = p != null ? p.optString("title") : "";
            out.add(e);
        }
        String[][] types = {{"visita", "Visita"}, {"tel", "Telefonata"}, {"video", "Videochiamata"}, {"altro", "Appuntamento"}};
        for (JSONObject a : Sync.asList(cache.optJSONArray("appts"))) {
            String date = a.optString("date");
            String st = a.optString("st");
            if ((!date.equals(today) && !date.equals(tomorrow)) || "done".equals(st) || "cancel".equals(st)) continue;
            JSONObject co = Sync.find(cache, "companies", a.optString("co"));
            JSONObject ct = a.optString("ct").isEmpty() ? null : Sync.find(cache, "contacts", a.optString("ct"));
            String ty = "Appuntamento";
            for (String[] t : types) if (t[0].equals(a.optString("type", "visita"))) ty = t[1];
            Entry e = new Entry();
            e.type = VISIT;
            e.id = a.optString("id");
            String name = co != null ? co.optString("name").trim() : "";
            e.title = !name.isEmpty() ? name : (a.optString("title").trim().isEmpty() ? ty : a.optString("title").trim());
            e.day = date;
            e.time = a.optString("time", "");
            e.at = at(date, e.time);
            e.place = a.optString("addr").trim();
            if (e.place.isEmpty() && co != null) e.place = co.optString("addr").trim();
            String what = a.optString("title").trim();
            e.where = ty + (what.isEmpty() || what.equals(e.title) ? "" : ": " + what) + (ct != null && !ct.optString("name").isEmpty() ? " · " + ct.optString("name") : "");
            if (ct != null) e.phone = !ct.optString("mobile").trim().isEmpty() ? ct.optString("mobile").trim() : ct.optString("phone").trim();
            if (e.phone.isEmpty() && co != null) e.phone = co.optString("phone").trim();
            out.add(e);
        }
        Collections.sort(out, new Comparator<Entry>() {
            @Override
            public int compare(Entry a, Entry b) {
                int x = a.day.compareTo(b.day);
                if (x != 0) return x;
                if (a.late != b.late) return a.late ? -1 : 1;
                if ((a.at == 0) != (b.at == 0)) return a.at == 0 ? 1 : -1; // prima quelle con l'ora
                return Long.compare(a.at, b.at);
            }
        });
        return out;
    }

    /** Azioni aperte assegnate a «Io»: dalle riunioni e dal Kanban dei progetti. */
    static List<Entry> actions(JSONObject cache) {
        List<Entry> out = new ArrayList<>();
        for (JSONObject m : Sync.asList(cache.optJSONArray("meetings"))) {
            for (JSONObject a : Sync.asList(m.optJSONArray("act"))) {
                if (!mine(a.optJSONArray("resp"))) continue;
                JSONObject t = a.optString("task").isEmpty() ? null : Sync.find(cache, "tasks", a.optString("task"));
                boolean done = t != null ? t.optBoolean("completed") : (a.optBoolean("done") || "done".equals(a.optString("st")));
                if (done) continue;
                Entry e = new Entry();
                e.type = ACTION;
                e.id = m.optString("id");
                e.title = a.optString("t", "").trim();
                e.day = a.optString("due", "");
                e.time = "";
                e.where = m.optString("title", "Riunione");
                e.place = "";
                e.late = e.day.length() == 10 && e.day.compareTo(day(0)) < 0;
                if (!e.title.isEmpty()) out.add(e);
            }
        }
        for (JSONObject a : Sync.asList(cache.optJSONArray("pacts"))) {
            if (!mine(a.optJSONArray("resp")) || "done".equals(a.optString("st"))) continue;
            Entry e = new Entry();
            e.type = ACTION;
            e.id = a.optString("id");
            e.title = a.optString("t", "").trim();
            e.day = a.optString("due", "");
            e.time = "";
            JSONObject p = Sync.find(cache, "projects", a.optString("parent"));
            e.where = p != null ? p.optString("title") : "Progetto";
            e.late = e.day.length() == 10 && e.day.compareTo(day(0)) < 0;
            if (!e.title.isEmpty()) out.add(e);
        }
        Collections.sort(out, new Comparator<Entry>() {
            @Override
            public int compare(Entry a, Entry b) {
                boolean x = a.day.length() == 10, y = b.day.length() == 10;
                if (x != y) return x ? -1 : 1;
                return a.day.compareTo(b.day);
            }
        });
        return out;
    }

    /** «oggi», «domani» o «12 dic». */
    static String dayLabel(String date) {
        if (date == null || date.length() != 10) return "";
        if (date.equals(day(0))) return "oggi";
        if (date.equals(day(1))) return "domani";
        if (date.equals(day(-1))) return "ieri";
        String[] mm = {"gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"};
        return Integer.parseInt(date.substring(8, 10)) + " " + mm[Integer.parseInt(date.substring(5, 7)) - 1];
    }

    /** Taccuino › Sezione, per scegliere dove vanno gli appunti dettati. */
    static String secPath(JSONObject cache, JSONObject s) {
        StringBuilder b = new StringBuilder(s.optString("title", "Senza titolo"));
        JSONObject p = Sync.find(cache, "secs", s.optString("parent"));
        int guard = 0;
        while (p != null && guard++ < 10) {
            b.insert(0, p.optString("title", "") + " › ");
            p = Sync.find(cache, "secs", p.optString("parent"));
        }
        return b.toString();
    }

    static List<JSONObject> sections(JSONObject cache) {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject s : Sync.asList(cache.optJSONArray("secs"))) if ("section".equals(s.optString("kind"))) out.add(s);
        return out;
    }
}
