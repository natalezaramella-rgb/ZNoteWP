package it.zaramella.znotekeeper;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

/** Tocchi sulle righe del widget: spunta (passa al widget, che lavora in background) o apre ZNoteKeeper. */
public class ClickActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent i = getIntent();
        String a = i.getStringExtra("a");
        String id = i.getStringExtra("id");
        if ("check".equals(a) && id != null) {
            sendBroadcast(new Intent(this, TasksWidget.class).setAction(TasksWidget.ACTION_CHECK).putExtra("id", id));
        } else {
            openApp(this);
        }
        finish();
    }

    static void openApp(Activity a) {
        String url = Store.app(a);
        if (url.isEmpty()) {
            a.startActivity(new Intent(a, MainActivity.class));
            return;
        }
        try {
            a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) {
        }
    }
}
