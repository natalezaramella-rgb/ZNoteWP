package it.zaramella.znotekeeper;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.List;

public class TasksWidget extends AppWidgetProvider {
    static final String ACTION_REFRESH = "it.zaramella.znotekeeper.REFRESH";
    static final String ACTION_CHECK = "it.zaramella.znotekeeper.CHECK";
    static final int IMMUTABLE = 0x04000000; // PendingIntent.FLAG_IMMUTABLE
    static final int MUTABLE = 0x02000000;   // PendingIntent.FLAG_MUTABLE (Android 12+)

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) render(c, m, id);
        RefreshJob.schedule(c);
        if (System.currentTimeMillis() - Store.lastSync(c) > 10 * 60 * 1000L) RefreshJob.now(c);
    }

    @Override
    public void onEnabled(Context c) {
        RefreshJob.schedule(c);
    }

    @Override
    public void onDisabled(Context c) {
        RefreshJob.cancel(c);
    }

    @Override
    public void onDeleted(Context c, int[] ids) {
        for (int id : ids) Store.forgetWidget(c, id);
    }

    @Override
    public void onReceive(final Context c, Intent i) {
        super.onReceive(c, i);
        final String a = i.getAction();
        if (!ACTION_REFRESH.equals(a) && !ACTION_CHECK.equals(a)) return;
        final String task = i.getStringExtra("id");
        final PendingResult pr = goAsync();
        final Context app = c.getApplicationContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String err = ACTION_CHECK.equals(a) ? Sync.complete(app, task) : Sync.refresh(app);
                if (err != null) {
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(app, err, Toast.LENGTH_LONG).show();
                        }
                    });
                }
                pr.finish();
            }
        }).start();
    }

    static void updateAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, TasksWidget.class));
        for (int id : ids) render(c, m, id);
        m.notifyAppWidgetViewDataChanged(ids, R.id.w_list);
    }

    static String listFor(Context c, int id, JSONObject cache) {
        String l = Store.widgetList(c, id);
        if (l != null && Sync.find(cache, "lists", l) != null) return l;
        List<JSONObject> ls = Sync.asList(cache.optJSONArray("lists"));
        return ls.isEmpty() ? null : ls.get(0).optString("id");
    }

    private static PendingIntent activity(Context c, int req, Intent i) {
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | IMMUTABLE);
    }

    static void render(Context c, AppWidgetManager m, int id) {
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget);
        Intent svc = new Intent(c, WidgetService.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
        rv.setRemoteAdapter(R.id.w_list, svc);
        rv.setEmptyView(R.id.w_list, R.id.w_empty);

        Intent tpl = new Intent(c, ClickActivity.class);
        rv.setPendingIntentTemplate(R.id.w_list, PendingIntent.getActivity(c, id, tpl,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? MUTABLE : 0)));

        Intent refresh = new Intent(c, TasksWidget.class).setAction(ACTION_REFRESH);
        rv.setOnClickPendingIntent(R.id.w_refresh, PendingIntent.getBroadcast(c, 0, refresh, PendingIntent.FLAG_UPDATE_CURRENT | IMMUTABLE));

        if (!Store.paired(c)) {
            rv.setTextViewText(R.id.w_title, "ZNoteKeeper");
            rv.setTextViewText(R.id.w_count, "");
            rv.setTextViewText(R.id.w_empty, "Apri l'app ZNoteKeeper Widget per collegarlo alle tue attività.");
            PendingIntent open = activity(c, 1, new Intent(c, MainActivity.class));
            rv.setOnClickPendingIntent(R.id.w_empty, open);
            rv.setOnClickPendingIntent(R.id.w_head, open);
            rv.setOnClickPendingIntent(R.id.w_add, open);
            m.updateAppWidget(id, rv);
            return;
        }
        JSONObject cache = Store.cache(c);
        String list = listFor(c, id, cache);
        JSONObject lo = list != null ? Sync.find(cache, "lists", list) : null;
        String err = Store.error(c);
        rv.setTextViewText(R.id.w_title, lo != null ? lo.optString("title") : "Attività");
        int n = 0;
        if (list != null) n = Sync.children(cache, list, true).size();
        rv.setTextViewText(R.id.w_count, err != null ? "· da aggiornare" : n > 0 ? String.valueOf(n) : "");
        rv.setTextViewText(R.id.w_empty, err != null ? err : list == null ? (Store.lastSync(c) == 0 ? "Carico le attività…" : "Nessun elenco: creane uno in ZNoteKeeper.") : "Nessuna attività da fare");
        rv.setOnClickPendingIntent(R.id.w_empty, activity(c, 2, new Intent(c, MainActivity.class)));

        Intent cfg = new Intent(c, ConfigActivity.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra("switch", true);
        cfg.setData(Uri.parse("znk://cfg/" + id));
        rv.setOnClickPendingIntent(R.id.w_head, activity(c, 100000 + id, cfg));

        Intent add = new Intent(c, AddActivity.class).putExtra("list", list).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        add.setData(Uri.parse("znk://add/" + id));
        add.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        rv.setOnClickPendingIntent(R.id.w_add, list != null ? activity(c, 200000 + id, add) : activity(c, 3, new Intent(c, MainActivity.class)));
        rv.setViewVisibility(R.id.w_add, View.VISIBLE);
        m.updateAppWidget(id, rv);
    }
}
