package it.zaramella.znotekeeper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Risposta dettata (Android Auto o tendina): nuova attività o appunto nel Diario. «Letto» chiude il messaggio. */
public class VoiceReceiver extends BroadcastReceiver {
    static final String REPLY = "it.zaramella.znotekeeper.REPLY";
    static final String READ = "it.zaramella.znotekeeper.READ";

    @Override
    public void onReceive(Context ctx, Intent i) {
        final Context c = ctx.getApplicationContext();
        final int nid = i.getIntExtra("nid", 0);
        if (READ.equals(i.getAction())) {
            NotificationManagerCompat.from(c).cancel(nid);
            return;
        }
        if (!REPLY.equals(i.getAction())) return;
        Bundle r = RemoteInput.getResultsFromIntent(i);
        CharSequence cs = r != null ? r.getCharSequence(Voice.KEY) : null;
        final String text = cs != null ? cs.toString().trim() : "";
        final String mode = i.getStringExtra("mode");
        final String topic = i.getStringExtra("topic");
        final String msg = i.getStringExtra("msg");
        if (text.isEmpty()) return;
        final PendingResult pr = goAsync();
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String err, ok;
                    if (Voice.MODE_PAGE.equals(mode)) {
                        String sec = Voice.sectionFor(c);
                        String when = new SimpleDateFormat("d/M HH:mm", Locale.ITALY).format(new Date());
                        err = sec == null ? "Nel Diario non c'è nessuna sezione." : Sync.addPage(c, sec, "Appunto dall'auto " + when, text);
                        ok = "Appunto salvato nel Diario.";
                    } else {
                        String list = Voice.listFor(c);
                        err = list == null ? "Non c'è nessun elenco di attività." : Sync.add(c, list, text, "", null, null, false);
                        ok = "Attività aggiunta.";
                    }
                    Voice.post(c, nid, topic != null ? topic : "ZNoteKeeper", msg != null ? msg : "", mode, text,
                            err == null ? ok : "Non salvato: " + err);
                } finally {
                    pr.finish();
                }
            }
        }).start();
    }
}
