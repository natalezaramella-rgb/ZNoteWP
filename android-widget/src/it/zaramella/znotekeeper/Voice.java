package it.zaramella.znotekeeper;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Promemoria letti ad alta voce in Android Auto (notifiche «messaggio» con risposta dettata):
 * - attività con data e ora, all'ora indicata;
 * - riunioni e appuntamenti del CRM, 15 minuti prima, con il luogo.
 * Rispondendo a voce si crea una nuova attività; i messaggi «Detta» della schermata in auto
 * creano un'attività o un appunto nel Diario.
 */
final class Voice {
    static final String CH = "promemoria";
    static final String KEY = "voce";
    static final String MODE_TASK = "task", MODE_PAGE = "page";
    static final int PROMPT_TASK = 900001, PROMPT_PAGE = 900002;
    private static final long BEFORE_MEETING = 15 * 60 * 1000L;
    private static final long LATE_OK = 30 * 60 * 1000L;

    private Voice() {}

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CH) != null) return;
        NotificationChannel ch = new NotificationChannel(CH, "Promemoria e dettatura", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Attività e riunioni in arrivo, lette anche da Android Auto.");
        nm.createNotificationChannel(ch);
    }

    // ---------- quando avvisare ----------

    private static final class Due {
        String key;
        long fire;
        Agenda.Entry e;
    }

    private static Due due(Agenda.Entry e) {
        if (e.at == 0 || e.late) return null;
        Due d = new Due();
        d.e = e;
        d.fire = e.type == Agenda.MEETING || e.type == Agenda.VISIT ? e.at - BEFORE_MEETING : e.at;
        d.key = e.type + ":" + e.id + ":" + e.at;
        return d;
    }

    private static Set<String> sent(Context c) {
        return new HashSet<>(Store.prefs(c).getStringSet("vsent", new HashSet<String>()));
    }

    /** Programma la sveglia per il prossimo promemoria. */
    static void schedule(Context c) {
        if (!Store.paired(c)) return;
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        Set<String> done = sent(c);
        for (Agenda.Entry e : Agenda.days(Store.cache(c))) {
            Due d = due(e);
            if (d == null || done.contains(d.key)) continue;
            if (d.fire > now - LATE_OK && d.fire < next) next = d.fire;
        }
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(c, 1, new Intent(c, AlarmReceiver.class), flags(false));
        am.cancel(pi);
        if (next == Long.MAX_VALUE) return;
        long t = Math.max(next, now + 1000);
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
    }

    /** Dalla sveglia: avvisa di ciò che è arrivato all'ora, poi programma il successivo. */
    static void fire(Context c) {
        long now = System.currentTimeMillis();
        Set<String> done = sent(c);
        Set<String> keep = new HashSet<>();
        for (Agenda.Entry e : Agenda.days(Store.cache(c))) {
            Due d = due(e);
            if (d == null) continue;
            if (done.contains(d.key)) {
                keep.add(d.key);
                continue;
            }
            if (d.fire <= now + 60000 && d.fire > now - LATE_OK) {
                remind(c, e);
                keep.add(d.key);
            }
        }
        Store.prefs(c).edit().putStringSet("vsent", keep).commit();
        schedule(c);
    }

    // ---------- notifiche ----------

    static int flags(boolean mutable) {
        int f = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) f |= mutable ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE;
        else if (Build.VERSION.SDK_INT >= 23 && !mutable) f |= PendingIntent.FLAG_IMMUTABLE;
        return f;
    }

    static Person bot() {
        return new Person.Builder().setName("ZNoteKeeper").setKey("znk").build();
    }

    static String text(Agenda.Entry e) {
        if (e.type == Agenda.VISIT) {
            return "Tra 15 minuti, alle " + e.time + ": " + e.where.toLowerCase(java.util.Locale.ITALY).replaceFirst("^(\\p{L})", "$1") + " con " + e.title
                    + (e.place.isEmpty() ? "." : ", a " + e.place + ".");
        }
        if (e.type == Agenda.MEETING) {
            return "Tra 15 minuti, alle " + e.time + ": riunione «" + e.title + "»" + (e.place.isEmpty() ? "." : ", a " + e.place + ".");
        }
        return "Alle " + e.time + ": " + e.title + (e.where.isEmpty() ? "." : " (" + e.where + ").");
    }

    private static void remind(Context c, Agenda.Entry e) {
        int nid = (e.type + ":" + e.id).hashCode() & 0x7fffffff;
        post(c, nid, e.type == Agenda.MEETING ? "Riunione" : e.type == Agenda.VISIT ? "Appuntamento" : "Attività", text(e), MODE_TASK, null, null);
    }

    /** Messaggio a cui rispondere a voce: «Detta una nuova attività» o «Detta un appunto». */
    static void prompt(Context c, String mode) {
        boolean page = MODE_PAGE.equals(mode);
        post(c, page ? PROMPT_PAGE : PROMPT_TASK, page ? "Appunto nel Diario" : "Nuova attività",
                page ? "Detta l'appunto per il Diario: rispondi a questo messaggio." : "Detta la nuova attività: rispondi a questo messaggio.",
                mode, null, null);
    }

    /** Pubblica (o aggiorna dopo la risposta) una conversazione: Android Auto la legge e offre «Rispondi». */
    static void post(Context c, int nid, String topic, String msg, String mode, String reply, String outcome) {
        channel(c);
        long now = System.currentTimeMillis();
        NotificationCompat.MessagingStyle st = new NotificationCompat.MessagingStyle(new Person.Builder().setName("Io").setKey("me").build())
                .setConversationTitle(topic)
                .setGroupConversation(false);
        st.addMessage(msg, now - 2, bot());
        if (reply != null) st.addMessage(reply, now - 1, (Person) null);
        if (outcome != null) st.addMessage(outcome, now, bot());

        Intent ri = new Intent(c, VoiceReceiver.class).setAction(VoiceReceiver.REPLY)
                .putExtra("nid", nid).putExtra("mode", mode).putExtra("topic", topic).putExtra("msg", msg);
        PendingIntent rpi = PendingIntent.getBroadcast(c, nid * 2, ri, flags(true));
        NotificationCompat.Action replyA = new NotificationCompat.Action.Builder(R.drawable.ic_add, "Rispondi", rpi)
                .addRemoteInput(new RemoteInput.Builder(KEY).setLabel(MODE_PAGE.equals(mode) ? "Appunto" : "Nuova attività").build())
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
                .setShowsUserInterface(false)
                .build();
        Intent mi = new Intent(c, VoiceReceiver.class).setAction(VoiceReceiver.READ).putExtra("nid", nid);
        PendingIntent mpi = PendingIntent.getBroadcast(c, nid * 2 + 1, mi, flags(false));
        NotificationCompat.Action readA = new NotificationCompat.Action.Builder(R.drawable.ic_done, "Letto", mpi)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
                .setShowsUserInterface(false)
                .build();

        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH)
                .setSmallIcon(R.drawable.ic_done)
                .setStyle(st)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setOnlyAlertOnce(reply != null)
                .setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(c, 3, open, flags(false)))
                .addInvisibleAction(readA);
        if (reply == null) b.addAction(replyA);
        else b.setTimeoutAfter(60000);
        try {
            NotificationManagerCompat.from(c).notify(nid, b.build());
        } catch (SecurityException ignored) {
            // permesso notifiche negato
        }
    }

    // ---------- dove vanno le risposte ----------

    static String listFor(Context c) {
        JSONObject cache = Store.cache(c);
        String id = Store.prefs(c).getString("carList", null);
        if (id != null && Sync.find(cache, "lists", id) != null) return id;
        List<JSONObject> l = Sync.asList(cache.optJSONArray("lists"));
        return l.isEmpty() ? null : l.get(0).optString("id");
    }

    static String sectionFor(Context c) {
        JSONObject cache = Store.cache(c);
        String id = Store.prefs(c).getString("carSec", null);
        if (id != null && Sync.find(cache, "secs", id) != null) return id;
        List<JSONObject> l = Agenda.sections(cache);
        return l.isEmpty() ? null : l.get(0).optString("id");
    }

    static void setList(Context c, String id) { Store.prefs(c).edit().putString("carList", id).commit(); }
    static void setSection(Context c, String id) { Store.prefs(c).edit().putString("carSec", id).commit(); }

    static SharedPreferences prefs(Context c) { return Store.prefs(c); }
}
