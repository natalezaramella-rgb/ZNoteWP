package it.zaramella.znotekeeper;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.app.TimePickerDialog;
import android.content.DialogInterface;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.DatePicker;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TimePicker;
import android.widget.Toast;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

/** Nuova attività dal pulsante «+» del widget: titolo, dettagli, data, ora e stella. */
public class AddActivity extends Activity {
    private EditText title, notes;
    private Button bDate, bTime, bStar;
    private AlertDialog dlg;
    private boolean busy, star;
    private String date, time;

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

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
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(4), dp(20), 0);

        title = new EditText(this);
        title.setHint("Titolo");
        title.setSingleLine(true);
        title.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        title.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        box.addView(title);

        notes = new EditText(this);
        notes.setHint("Dettagli");
        notes.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        notes.setMinLines(1);
        notes.setMaxLines(4);
        box.addView(notes);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(0, dp(6), 0, dp(4));
        bDate = small("Data");
        bTime = small("Ora");
        bStar = small("☆");
        row.addView(bDate, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.6f));
        row.addView(bTime, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        row.addView(bStar, new LinearLayout.LayoutParams(dp(56), LinearLayout.LayoutParams.WRAP_CONTENT));
        box.addView(row);

        bDate.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                pickDate();
            }
        });
        bDate.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                date = null;
                time = null;
                paint();
                return true;
            }
        });
        bTime.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                pickTime();
            }
        });
        bTime.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                time = null;
                paint();
                return true;
            }
        });
        bStar.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                star = !star;
                paint();
            }
        });
        paint();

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
                dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        save(list);
                    }
                });
                title.requestFocus();
            }
        });
        dlg.show();
    }

    private Button small(String s) {
        Button bt = new Button(this, null, android.R.attr.borderlessButtonStyle);
        bt.setText(s);
        bt.setAllCaps(false);
        bt.setTextSize(14);
        return bt;
    }

    private void paint() {
        if (date == null) bDate.setText("📅 Data");
        else {
            Calendar d = Sync.parseDay(date);
            String lab = date.equals(Sync.today()) ? "Oggi" : new SimpleDateFormat("EEE d MMM", Locale.ITALIAN).format(d.getTime());
            bDate.setText("📅 " + lab);
        }
        bTime.setEnabled(date != null);
        bTime.setText(time == null ? "🕒 Ora" : "🕒 " + time);
        bStar.setText(star ? "★" : "☆");
        bStar.setTextColor(star ? 0xFFFFD500 : 0xFF8A94A3);
        bStar.setTextSize(20);
    }

    private void pickDate() {
        Calendar c = date != null ? Sync.parseDay(date) : Calendar.getInstance();
        new DatePickerDialog(this, new DatePickerDialog.OnDateSetListener() {
            @Override
            public void onDateSet(DatePicker v, int y, int m, int d) {
                date = String.format(Locale.US, "%04d-%02d-%02d", y, m + 1, d);
                paint();
            }
        }, c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH)).show();
    }

    private void pickTime() {
        int h = 9, m = 0;
        if (time != null) {
            h = Integer.parseInt(time.substring(0, 2));
            m = Integer.parseInt(time.substring(3, 5));
        }
        new TimePickerDialog(this, new TimePickerDialog.OnTimeSetListener() {
            @Override
            public void onTimeSet(TimePicker v, int hh, int mm) {
                time = String.format(Locale.US, "%02d:%02d", hh, mm);
                paint();
            }
        }, h, m, true).show();
    }

    private void save(final String list) {
        final String t = title.getText().toString().trim();
        if (t.isEmpty()) {
            title.setError("Scrivi un titolo");
            return;
        }
        if (busy) return;
        busy = true;
        final String n = notes.getText().toString().trim();
        final String dd = date, tt = time;
        final boolean st = star;
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String err = Sync.add(getApplicationContext(), list, t, n, dd, tt, st);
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
