package it.zaramella.znotekeeper;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.format.DateUtils;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.lang.reflect.Method;

/** Schermata dell'app: collegamento, stato, aggiornamento e scollegamento. */
public class MainActivity extends Activity {
    private static final int BG = Color.parseColor("#0A0C10");
    private static final int CARD = Color.parseColor("#131820");
    private static final int TEXT = Color.parseColor("#E1E7EF");
    private static final int MUTED = Color.parseColor("#8A94A3");
    private static final int ACCENT = Color.parseColor("#FFD500");

    private LinearLayout root;
    private boolean busy;
    private String note;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG);
        sv.setFitsSystemWindows(true);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int p = dp(20);
        root.setPadding(p, p, p, p);
        sv.addView(root);
        setContentView(sv);
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 7);
        }
        handle(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        handle(i);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!busy) paint();
    }

    private void handle(Intent i) {
        Uri u = i != null ? i.getData() : null;
        if (u != null && "znotekeeper".equals(u.getScheme())) {
            i.setData(null);
            pair(u);
        } else {
            paint();
        }
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private TextView text(String s, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.15f);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        t.setLayoutParams(lp);
        return t;
    }

    private Button button(String s, boolean primary, View.OnClickListener l) {
        Button bt = new Button(this);
        bt.setText(s);
        bt.setAllCaps(false);
        bt.setTextSize(15);
        bt.setTextColor(primary ? BG : TEXT);
        GradientDrawable g = new GradientDrawable();
        g.setCornerRadius(dp(14));
        if (primary) g.setColor(ACCENT);
        else {
            g.setColor(CARD);
            g.setStroke(dp(1), Color.parseColor("#2A313C"));
        }
        bt.setBackground(g);
        bt.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        lp.topMargin = dp(12);
        bt.setLayoutParams(lp);
        return bt;
    }

    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable g = new GradientDrawable();
        g.setCornerRadius(dp(18));
        g.setColor(CARD);
        c.setBackground(g);
        c.setPadding(dp(16), dp(6), dp(16), dp(16));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(16);
        c.setLayoutParams(lp);
        return c;
    }

    private void header() {
        root.removeAllViews();
        TextView h = text("ZNoteKeeper", 24, TEXT, true);
        root.addView(h);
        root.addView(text("Le tue attività sulla schermata Home e in Android Auto, cifrate come in ZNoteKeeper.", 14, MUTED, false));
        if (note != null) {
            TextView n = text(note, 14, ACCENT, false);
            root.addView(n);
        }
    }

    private void paint() {
        header();
        if (!Store.paired(this)) {
            LinearLayout c = card();
            c.addView(text("Come collegarlo", 16, TEXT, true));
            c.addView(text("1. Apri ZNoteKeeper su questo telefono e sbloccalo.\n2. Impostazioni › App sul telefono e sul PC › Widget Android › Collega.\n3. Inserisci la password delle note e tocca «Apri l'app del widget».", 14, MUTED, false));
            root.addView(c);
            LinearLayout c2 = card();
            c2.addView(text("Hai copiato il codice?", 16, TEXT, true));
            final EditText in = new EditText(this);
            in.setHint("znotekeeper://pair?…");
            in.setTextColor(TEXT);
            in.setHintTextColor(MUTED);
            in.setSingleLine(true);
            c2.addView(in);
            c2.addView(button("Incolla dagli appunti", false, new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip().getItemCount() > 0) {
                        CharSequence s = cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this);
                        if (s != null) in.setText(s.toString().trim());
                    }
                }
            }));
            c2.addView(button("Collega", true, new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    String s = in.getText().toString().trim();
                    if (s.startsWith("znotekeeper://")) pair(Uri.parse(s));
                    else {
                        note = "Il codice deve iniziare con znotekeeper://";
                        paint();
                    }
                }
            }));
            root.addView(c2);
            return;
        }
        JSONObject cache = Store.cache(this);
        int lists = Sync.asList(cache.optJSONArray("lists")).size();
        int open = 0;
        for (JSONObject t : Sync.asList(cache.optJSONArray("tasks"))) if (!t.optBoolean("completed")) open++;
        LinearLayout c = card();
        c.addView(text("Collegato", 16, TEXT, true));
        String who = Store.user(this);
        c.addView(text((Store.site(this).isEmpty() ? Uri.parse(Store.app(this)).getHost() : Store.site(this)) + (who.isEmpty() ? "" : " · " + who), 14, MUTED, false));
        long last = Store.lastSync(this);
        c.addView(text(lists + (lists == 1 ? " elenco" : " elenchi") + " · " + open + " attività da fare\nUltimo aggiornamento: "
                + (last == 0 ? "mai" : DateUtils.getRelativeTimeSpanString(last, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)), 14, MUTED, false));
        String err = Store.error(this);
        if (err != null) c.addView(text(err, 14, Color.parseColor("#FF7A7A"), false));
        root.addView(c);

        int n = AppWidgetManager.getInstance(this).getAppWidgetIds(new ComponentName(this, TasksWidget.class)).length;
        LinearLayout w = card();
        w.addView(text(n == 0 ? "Aggiungi il widget" : (n == 1 ? "1 widget sulla Home" : n + " widget sulla Home"), 16, TEXT, true));
        w.addView(text("Tieni premuto su uno spazio vuoto della Home › Widget › ZNoteKeeper (Attività ZNoteKeeper). Tocca il nome dell'elenco nel widget per cambiarlo, il cerchio per completare un'attività, «+» per aggiungerne una. Si aggiorna da solo ogni 30 minuti circa.", 14, MUTED, false));
        if (canPin()) w.addView(button("Metti il widget sulla Home", n == 0, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                pin();
            }
        }));
        root.addView(w);

        root.addView(autoCard(cache));

        root.addView(button("Aggiorna ora", false, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                run("Aggiorno…", new Task() {
                    @Override
                    public String go() {
                        return Sync.refresh(getApplicationContext());
                    }
                }, "Aggiornato.");
            }
        }));
        root.addView(button("Apri ZNoteKeeper", false, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                ClickActivity.openApp(MainActivity.this);
            }
        }));
        root.addView(button("Scollega il widget", false, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("Scollegare il widget?")
                        .setMessage("Le attività e la chiave vengono cancellate da questo telefono. Per riaverle serve un nuovo collegamento da ZNoteKeeper.")
                        .setNegativeButton("Annulla", null)
                        .setPositiveButton("Scollega", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int x) {
                                run("Scollego…", new Task() {
                                    @Override
                                    public String go() {
                                        Sync.unpair(getApplicationContext());
                                        return null;
                                    }
                                }, "Widget scollegato.");
                            }
                        }).show();
            }
        }));
        root.addView(text("Versione " + BuildInfo.VERSION, 12, MUTED, false));
    }

    /** Android Auto: dove vanno attività e appunti dettati, permesso notifiche, come attivarlo. */
    private LinearLayout autoCard(final JSONObject cache) {
        LinearLayout a = card();
        a.addView(text("Android Auto", 16, TEXT, true));
        a.addView(text("In auto: agenda di oggi e domani con la prossima tappa, «Naviga» e «Chiama», «Fatto» sulle attività, "
                + "tutti gli elenchi di attività («Elenchi»), azioni assegnate a te. Sul telefono: promemoria (attività all'ora, "
                + "riunioni e visite 15 minuti prima) a cui puoi rispondere per aggiungere un'attività.", 14, MUTED, false));
        final java.util.List<JSONObject> lists = Sync.asList(cache.optJSONArray("lists"));
        String lid = Voice.listFor(this);
        JSONObject l = lid != null ? Sync.find(cache, "lists", lid) : null;
        a.addView(button("Attività dettate in: " + (l != null ? l.optString("title") : "—"), false, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (lists.isEmpty()) return;
                String[] names = new String[lists.size()];
                for (int i = 0; i < names.length; i++) names[i] = lists.get(i).optString("title", "Senza titolo");
                new AlertDialog.Builder(MainActivity.this).setTitle("Elenco per le attività dettate")
                        .setItems(names, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int i) {
                                Voice.setList(MainActivity.this, lists.get(i).optString("id"));
                                paint();
                            }
                        }).show();
            }
        }));
        final java.util.List<JSONObject> secs = Agenda.sections(cache);
        String sid = Voice.sectionFor(this);
        JSONObject sx = sid != null ? Sync.find(cache, "secs", sid) : null;
        a.addView(button("Appunti nel Diario in: " + (sx != null ? Agenda.secPath(cache, sx) : "—"), false, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (secs.isEmpty()) {
                    note = "Nessuna sezione del Diario: tocca «Aggiorna ora» o creane una in ZNoteKeeper.";
                    paint();
                    return;
                }
                String[] names = new String[secs.size()];
                for (int i = 0; i < names.length; i++) names[i] = Agenda.secPath(cache, secs.get(i));
                new AlertDialog.Builder(MainActivity.this).setTitle("Sezione per gli appunti dettati")
                        .setItems(names, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int i) {
                                Voice.setSection(MainActivity.this, secs.get(i).optString("id"));
                                paint();
                            }
                        }).show();
            }
        }));
        a.addView(button("Prova la dettatura qui", false, new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                Voice.prompt(getApplicationContext(), Voice.MODE_TASK);
                note = "Rispondi al messaggio nella tendina delle notifiche.";
                paint();
            }
        }));
        a.addView(text("Prima volta: l'app non viene dal Play Store, quindi in Android Auto serve attivare le origini sconosciute. "
                + "Sul telefono apri Impostazioni › Android Auto, tocca 10 volte «Versione» per attivare le impostazioni sviluppatore, "
                + "poi dal menu ⋮ › Impostazioni sviluppatore spunta «Origini sconosciute». Scollega e ricollega l'auto: "
                + "ZNoteKeeper compare tra le app.", 13, MUTED, false));
        return a;
    }

    interface Task {
        String go();
    }

    private void run(String doing, final Task t, final String ok) {
        busy = true;
        note = doing;
        paint();
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String err = t.go();
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        busy = false;
                        note = err == null ? ok : err;
                        paint();
                    }
                });
            }
        }).start();
    }

    private void pair(Uri u) {
        final String rest = u.getQueryParameter("r");
        final String app = u.getQueryParameter("a");
        final String tok = u.getQueryParameter("t");
        final String kb = u.getQueryParameter("k");
        final String site = u.getQueryParameter("n");
        if (rest == null || tok == null || kb == null || !rest.startsWith("https://")) {
            note = "Codice di collegamento non valido.";
            paint();
            return;
        }
        final byte[] k;
        try {
            k = Base64.decode(kb.replace(' ', '+'), Base64.DEFAULT);
        } catch (Exception e) {
            note = "Codice di collegamento non valido.";
            paint();
            return;
        }
        run("Collego il widget…", new Task() {
            @Override
            public String go() {
                try {
                    Sync.pair(getApplicationContext(), rest, app != null ? app : "", site != null ? site : "", tok, k);
                    return null;
                } catch (Exception e) {
                    return e.getMessage() != null ? e.getMessage() : "Collegamento non riuscito.";
                }
            }
        }, "Collegato! Ora aggiungi il widget alla Home o usa l'app in Android Auto.");
    }

    // AppWidgetManager.requestPinAppWidget esiste da Android 8: chiamata per riflessione (si compila con le API 23).
    private boolean canPin() {
        try {
            Method m = AppWidgetManager.class.getMethod("isRequestPinAppWidgetSupported");
            return (Boolean) m.invoke(AppWidgetManager.getInstance(this));
        } catch (Exception e) {
            return false;
        }
    }

    private void pin() {
        try {
            Method m = AppWidgetManager.class.getMethod("requestPinAppWidget", ComponentName.class, Bundle.class, android.app.PendingIntent.class);
            m.invoke(AppWidgetManager.getInstance(this), new ComponentName(this, TasksWidget.class), null, null);
        } catch (Exception ignored) {
        }
    }
}
