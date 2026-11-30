package it.zaramella.znotekeeper;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.DialogInterface;
import android.content.Intent;
import android.os.Bundle;

import org.json.JSONObject;

import java.util.List;

/** Sceglie quale elenco mostra il widget (all'aggiunta e toccando il titolo del widget). */
public class ConfigActivity extends Activity {
    private int wid;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        wid = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        setResult(RESULT_CANCELED, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, wid));
        if (wid == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }
        if (!Store.paired(this)) {
            new AlertDialog.Builder(this)
                    .setTitle("Widget non collegato")
                    .setMessage("Apri ZNoteKeeper sul telefono › Impostazioni › Widget Android › Collega. Il widget si aggiorna da solo appena collegato.")
                    .setPositiveButton("Aggiungi comunque", new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface d, int w) {
                            done(null);
                        }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override
                        public void onCancel(DialogInterface d) {
                            finish();
                        }
                    })
                    .show();
            return;
        }
        if (Sync.asList(Store.cache(this).optJSONArray("lists")).isEmpty()) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    Sync.refresh(getApplicationContext());
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (!isFinishing()) choose();
                        }
                    });
                }
            }).start();
        } else {
            choose();
        }
    }

    private void choose() {
        final List<JSONObject> lists = Sync.asList(Store.cache(this).optJSONArray("lists"));
        if (lists.isEmpty()) {
            new AlertDialog.Builder(this).setTitle("Nessun elenco").setMessage(Store.error(this) != null ? Store.error(this) : "Crea un elenco di attività in ZNoteKeeper.")
                    .setPositiveButton("OK", new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface d, int w) {
                            done(null);
                        }
                    }).setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override
                        public void onCancel(DialogInterface d) {
                            finish();
                        }
                    }).show();
            return;
        }
        String cur = Store.widgetList(this, wid);
        String[] names = new String[lists.size()];
        int sel = -1;
        for (int i = 0; i < lists.size(); i++) {
            names[i] = lists.get(i).optString("title");
            if (lists.get(i).optString("id").equals(cur)) sel = i;
        }
        new AlertDialog.Builder(this)
                .setTitle("Elenco da mostrare")
                .setSingleChoiceItems(names, sel, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface d, int w) {
                        d.dismiss();
                        done(lists.get(w).optString("id"));
                    }
                })
                .setOnCancelListener(new DialogInterface.OnCancelListener() {
                    @Override
                    public void onCancel(DialogInterface d) {
                        if (getIntent().getBooleanExtra("switch", false)) finish();
                        else done(lists.get(0).optString("id"));
                    }
                })
                .show();
    }

    private void done(String list) {
        if (list != null) Store.setWidgetList(this, wid, list);
        AppWidgetManager m = AppWidgetManager.getInstance(this);
        TasksWidget.render(this, m, wid);
        m.notifyAppWidgetViewDataChanged(new int[]{wid}, R.id.w_list);
        RefreshJob.schedule(this);
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, wid));
        finish();
    }
}
