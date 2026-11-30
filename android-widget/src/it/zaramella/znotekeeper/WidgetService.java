package it.zaramella.znotekeeper;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

public class WidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext(), intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0));
    }

    static final class Row {
        final JSONObject t;
        final boolean sub;
        Row(JSONObject t, boolean sub) { this.t = t; this.sub = sub; }
    }

    static final class Factory implements RemoteViewsFactory {
        private final Context c;
        private final int wid;
        private List<Row> rows = new ArrayList<>();

        Factory(Context c, int wid) {
            this.c = c;
            this.wid = wid;
        }

        @Override public void onCreate() { load(); }
        @Override public void onDataSetChanged() { load(); }
        @Override public void onDestroy() { rows = new ArrayList<>(); }
        @Override public int getCount() { return rows.size(); }
        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 1; }
        @Override public long getItemId(int i) { return i < rows.size() ? rows.get(i).t.optString("id").hashCode() : i; }
        @Override public boolean hasStableIds() { return true; }

        private void load() {
            List<Row> out = new ArrayList<>();
            if (Store.paired(c)) {
                JSONObject cache = Store.cache(c);
                String list = TasksWidget.listFor(c, wid, cache);
                if (list != null) {
                    for (JSONObject t : Sync.children(cache, list, true)) {
                        out.add(new Row(t, false));
                        for (JSONObject s : Sync.children(cache, t.optString("id"), true)) out.add(new Row(s, true));
                    }
                }
            }
            rows = out;
        }

        private int dp(int v) {
            return Math.round(v * c.getResources().getDisplayMetrics().density);
        }

        @Override
        public RemoteViews getViewAt(int i) {
            RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.row);
            if (i >= rows.size()) return rv;
            Row r = rows.get(i);
            JSONObject d = r.t.optJSONObject("d");
            if (d == null) d = new JSONObject();
            String title = d.optString("title", "").trim();
            rv.setTextViewText(R.id.r_title, title.isEmpty() ? "Senza titolo" : title);
            rv.setViewPadding(R.id.r_root, r.sub ? dp(36) : dp(4), 0, dp(10), 0);
            rv.setViewVisibility(R.id.r_star, d.optBoolean("star") ? View.VISIBLE : View.GONE);

            JSONObject due = d.optJSONObject("due");
            String date = due != null ? due.optString("date", "") : "";
            if (date.length() == 10) {
                String time = due.isNull("time") ? "" : due.optString("time", "");
                String today = Sync.today();
                int cmp = date.compareTo(today);
                rv.setTextViewText(R.id.r_meta, dayLabel(date, today) + (time.isEmpty() ? "" : " " + time) + (repeats(d) ? "  ↻" : ""));
                rv.setTextColor(R.id.r_meta, c.getResources().getColor(cmp < 0 ? R.color.late : cmp == 0 ? R.color.today : R.color.muted, null));
                rv.setViewVisibility(R.id.r_meta, View.VISIBLE);
            } else {
                rv.setViewVisibility(R.id.r_meta, View.GONE);
            }

            String id = r.t.optString("id");
            rv.setOnClickFillInIntent(R.id.r_check, new Intent().putExtra("a", "check").putExtra("id", id));
            rv.setOnClickFillInIntent(R.id.r_body, new Intent().putExtra("a", "open").putExtra("id", id));
            return rv;
        }

        private static boolean repeats(JSONObject d) {
            JSONObject r = d.optJSONObject("repeat");
            return r != null && !"none".equals(r.optString("every", "none"));
        }

        private static String dayLabel(String date, String today) {
            Calendar d = Sync.parseDay(date);
            Calendar t = Sync.parseDay(today);
            long diff = Math.round((d.getTimeInMillis() - t.getTimeInMillis()) / 86400000.0);
            if (diff == 0) return "Oggi";
            if (diff == 1) return "Domani";
            if (diff == -1) return "Ieri";
            Locale it = Locale.ITALIAN;
            String f = d.get(Calendar.YEAR) == t.get(Calendar.YEAR) ? "EEE d MMM" : "d MMM yyyy";
            return new SimpleDateFormat(f, it).format(d.getTime());
        }
    }
}
