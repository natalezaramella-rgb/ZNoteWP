package it.zaramella.znotekeeper;

import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.car.app.CarContext;
import androidx.car.app.CarToast;
import androidx.car.app.Screen;
import androidx.car.app.model.Action;
import androidx.car.app.model.Pane;
import androidx.car.app.model.PaneTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.Template;

/** Dettaglio in auto: «Naviga» verso il luogo della riunione, «Fatto» per le attività. */
final class DetailScreen extends Screen {
    private final Agenda.Entry e;
    private final AgendaScreen back;
    private boolean busy;

    DetailScreen(@NonNull CarContext c, Agenda.Entry e, AgendaScreen back) {
        super(c);
        this.e = e;
        this.back = back;
    }

    private static String shorten(String s, int n) {
        s = s.replaceAll("[#*_>`~\\[\\]]", "").replaceAll("\\s+", " ").trim();
        return s.length() > n ? s.substring(0, n - 1) + "…" : s;
    }

    private void navigate() {
        try {
            getCarContext().startCarApp(new Intent(CarContext.ACTION_NAVIGATE, Uri.parse("geo:0,0?q=" + Uri.encode(e.place))));
        } catch (Exception ex) {
            CarToast.makeText(getCarContext(), "Nessuna app di navigazione disponibile", CarToast.LENGTH_LONG).show();
        }
    }

    private void call() {
        try {
            getCarContext().startCarApp(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(e.phone))));
        } catch (Exception ex) {
            CarToast.makeText(getCarContext(), "Chiamata non disponibile", CarToast.LENGTH_LONG).show();
        }
    }

    private void done() {
        if (busy) return;
        busy = true;
        invalidate();
        final Handler ui = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            final String err = Sync.complete(getCarContext().getApplicationContext(), e.id);
            ui.post(() -> {
                busy = false;
                CarToast.makeText(getCarContext(), err == null ? "Fatto!" : err, CarToast.LENGTH_SHORT).show();
                if (err == null) {
                    back.invalidate();
                    getScreenManager().pop();
                } else {
                    invalidate();
                }
            });
        }).start();
    }

    @NonNull
    @Override
    public Template onGetTemplate() {
        Pane.Builder p = new Pane.Builder();
        if (busy) p.setLoading(true);
        else {
            String kind = e.type == Agenda.MEETING ? "Riunione" : e.type == Agenda.ACTION ? "Azione" : e.type == Agenda.VISIT ? "Appuntamento" : "Attività";
            String when = e.type == Agenda.ACTION
                    ? (e.day.length() == 10 ? "Scadenza: " + Agenda.dayLabel(e.day) : "Senza scadenza")
                    : (e.late ? "In ritardo" : Agenda.dayLabel(e.day)) + (e.time.isEmpty() ? "" : " alle " + e.time);
            if (when.trim().isEmpty()) when = "Senza data";
            p.addRow(new Row.Builder().setTitle(kind).addText(when).build());
            if (!e.place.isEmpty()) p.addRow(new Row.Builder().setTitle("Dove").addText(e.place).build());
            if (!e.where.isEmpty()) p.addRow(new Row.Builder().setTitle(e.type == Agenda.TASK ? "Elenco" : e.type == Agenda.MEETING ? "Progetto" : e.type == Agenda.VISIT ? "Cosa" : "Da").addText(e.where).build());
            if (!e.notes.trim().isEmpty()) p.addRow(new Row.Builder().setTitle("Note").addText(shorten(e.notes, 160)).build());
            if (!e.place.isEmpty()) p.addAction(new Action.Builder().setTitle("Naviga").setOnClickListener(this::navigate).build());
            if (e.type == Agenda.VISIT && !e.phone.isEmpty()) p.addAction(new Action.Builder().setTitle("Chiama").setOnClickListener(this::call).build());
            if (e.type == Agenda.TASK) p.addAction(new Action.Builder().setTitle("Fatto").setOnClickListener(this::done).build());
        }
        return new PaneTemplate.Builder(p.build()).setTitle(e.title).setHeaderAction(Action.BACK).build();
    }
}
