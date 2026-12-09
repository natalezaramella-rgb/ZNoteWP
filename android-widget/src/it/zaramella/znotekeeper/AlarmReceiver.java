package it.zaramella.znotekeeper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Sveglia dei promemoria (vedi Voice.schedule). */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (Store.paired(c)) Voice.fire(c.getApplicationContext());
    }
}
