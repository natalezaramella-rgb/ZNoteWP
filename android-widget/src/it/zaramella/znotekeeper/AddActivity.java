package it.zaramella.znotekeeper;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

/** Nuova attività dal pulsante «+» del widget. */
public class AddActivity extends Activity {
    private EditText in;
    private AlertDialog dlg;
    private boolean busy;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        final String list = getIntent().getStringExtra("list");
        JSONObject lo = list != null ? Sync.find(Store.cache(this), "lists", list) : null;
        if (lo == null) {
            Toast.makeText(this, "Elenco non trovato: aggiorna il widget.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        in = new EditText(this);
        in.setHint("Titolo");
        in.setSingleLine(true);
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        in.setImeOptions(EditorInfo.IME_ACTION_DONE);
        FrameLayout box = new FrameLayout(this);
        int p = Math.round(20 * getResources().getDisplayMetrics().density);
        box.setPadding(p, p / 3, p, 0);
        box.addView(in);
        dlg = new AlertDialog.Builder(this)
                .setTitle("Nuova attività in «" + lo.optString("title") + "»")
                .setView(box)
                .setNegativeButton("Annulla", null)
                .setPositiveButton("Aggiungi", null)
                .setOnDismissListener(new DialogInterface.OnDismissListener() {
                    @Override
                    public void onDismiss(DialogInterface d) {
                        if (!busy) finish();
                    }
                })
                .create();
        dlg.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        dlg.setOnShowListener(new DialogInterface.OnShowListener() {
            @Override
            public void onShow(DialogInterface d) {
                Button ok = dlg.getButton(AlertDialog.BUTTON_POSITIVE);
                ok.setOnClickListener(new android.view.View.OnClickListener() {
                    @Override
                    public void onClick(android.view.View v) {
                        save(list);
                    }
                });
                in.requestFocus();
            }
        });
        in.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int a, KeyEvent e) {
                save(list);
                return true;
            }
        });
        dlg.show();
    }

    private void save(final String list) {
        final String t = in.getText().toString().trim();
        if (t.isEmpty() || busy) return;
        busy = true;
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String err = Sync.add(getApplicationContext(), list, t);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        busy = false;
                        if (err == null) {
                            Toast.makeText(AddActivity.this, "Attività aggiunta", Toast.LENGTH_SHORT).show();
                            dlg.dismiss();
                            finish();
                        } else {
                            Toast.makeText(AddActivity.this, err, Toast.LENGTH_LONG).show();
                            dlg.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                        }
                    }
                });
            }
        }).start();
    }
}
