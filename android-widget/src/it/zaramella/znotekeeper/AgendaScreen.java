package it.zaramella.znotekeeper;

import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.car.app.CarContext;
import androidx.car.app.CarToast;
import androidx.car.app.Screen;
import androidx.car.app.constraints.ConstraintManager;
import androidx.car.app.model.Action;
import androidx.car.app.model.ActionStrip;
import androidx.car.app.model.ItemList;
import androidx.car.app.model.ListTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.SectionedItemList;
import androidx.car.app.model.Template;
import androidx.lifecycle.DefaultLifecycleObserver;
import androidx.lifecycle.LifecycleOwner;

import org.json.JSONObject;

import java.util.List;

/** Schermata principale in auto: Oggi, Domani, Azioni per te. */
final class AgendaScreen extends Screen {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean loading;

    AgendaScreen(@NonNull CarContext c) {
        super(c);
        getLifecycle().addObserver(new DefaultLifecycleObserver() {
            @Override
            public void onStart(@NonNull LifecycleOwner o) {
                refresh(false);
            }
        });
    }

    void refresh(final boolean manual) {
        if (loading) return;
        loading = true;
        invalidate();
        final CarContext c = getCarContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String err = Store.paired(c) ? Sync.refresh(c.getApplicationContext()) : null;
                ui.post(new Runnable() {
                    @Override
                    public void run() {
                        loading = false;
                        if (manual || (err != null && !"Nessuna connessione con il sito.".equals(err))) {
                            CarToast.makeText(getCarContext(), err == null ? "Aggiornato" : err, CarToast.LENGTH_SHORT).show();
                        }
                        invalidate();
                    }
                });
            }
        }).start();
    }

    private int limit() {
        try {
            return getCarContext().getCarService(ConstraintManager.class).getContentLimit(ConstraintManager.CONTENT_LIMIT_TYPE_LIST);
        } catch (Exception e) {
            return 6;
        }
    }

    static String line(Agenda.Entry e) {
        StringBuilder b = new StringBuilder();
        if (e.late) b.append("In ritardo");
        else if (e.type == Agenda.ACTION) b.append(e.day.length() == 10 ? "Entro " + Agenda.dayLabel(e.day) : "Senza scadenza");
        if (!e.time.isEmpty()) b.append(b.length() > 0 ? " · " : "").append(e.time);
        if (e.type == Agenda.MEETING) b.append(b.length() > 0 ? " · " : "").append(e.place.isEmpty() ? "Riunione" : e.place);
        if (e.type == Agenda.VISIT) b.append(b.length() > 0 ? " · " : "").append(e.place.isEmpty() ? e.where : e.place);
        if (!e.where.isEmpty() && e.type != Agenda.MEETING) b.append(b.length() > 0 ? " · " : "").append(e.where);
        return b.length() == 0 ? "Tutto il giorno" : b.toString();
    }

    private Row row(final Agenda.Entry e) {
        return new Row.Builder()
                .setTitle(e.title)
                .addText(line(e))
                .setBrowsable(true)
                .setOnClickListener(() -> getScreenManager().push(new DetailScreen(getCarContext(), e, this)))
                .build();
    }

    @NonNull
    @Override
    public Template onGetTemplate() {
        ListTemplate.Builder t = new ListTemplate.Builder().setTitle("ZNoteKeeper").setHeaderAction(Action.APP_ICON);
        Action dict = new Action.Builder().setTitle("Elenchi").setOnClickListener(() -> getScreenManager().push(new ListsScreen(getCarContext(), this, null))).build();
        Action upd = new Action.Builder().setTitle("Aggiorna").setOnClickListener(() -> refresh(true)).build();
        t.setActionStrip(new ActionStrip.Builder().addAction(dict).addAction(upd).build());
        if (!Store.paired(getCarContext())) {
            return t.setSingleList(new ItemList.Builder().setNoItemsMessage("Collega l'app dal telefono: ZNoteKeeper › Impostazioni › App sul telefono.").build()).build();
        }
        JSONObject cache = Store.cache(getCarContext());
        if (loading && cache.length() == 0) return t.setLoading(true).build();
        List<Agenda.Entry> days = Agenda.days(cache);
        List<Agenda.Entry> acts = Agenda.actions(cache);
        int max = limit(), used = 0;
        ItemList.Builder today = new ItemList.Builder(), tomorrow = new ItemList.Builder(), mine = new ItemList.Builder();
        int nt = 0, nd = 0, na = 0;
        String td = Agenda.day(0);
        // Giro del giorno: la prossima visita o riunione con un indirizzo, in evidenza con «Naviga».
        Agenda.Entry next = null;
        long now = System.currentTimeMillis();
        for (Agenda.Entry e : days) {
            if (e.day.equals(td) && !e.place.isEmpty() && (e.type == Agenda.VISIT || e.type == Agenda.MEETING) && (e.at == 0 || e.at > now - 30 * 60 * 1000L)) {
                next = e;
                break;
            }
        }
        if (next != null) {
            t.addSectionedList(SectionedItemList.create(new ItemList.Builder().addItem(row(next)).build(), "Prossima tappa"));
            used++;
        }
        for (Agenda.Entry e : days) {
            if (used >= max) break;
            if (e == next) continue;
            if (e.day.equals(td)) { today.addItem(row(e)); nt++; }
            else { tomorrow.addItem(row(e)); nd++; }
            used++;
        }
        for (Agenda.Entry e : acts) {
            if (used >= max) break;
            mine.addItem(row(e));
            na++;
            used++;
        }
        if (nt + nd + na == 0 && next == null) {
            return t.setSingleList(new ItemList.Builder().setNoItemsMessage("Niente in programma per oggi e domani: tocca «Elenchi» per tutte le attività.").build()).build();
        }
        if (nt > 0) t.addSectionedList(SectionedItemList.create(today.build(), "Oggi"));
        if (nd > 0) t.addSectionedList(SectionedItemList.create(tomorrow.build(), "Domani"));
        if (na > 0) t.addSectionedList(SectionedItemList.create(mine.build(), "Azioni per te"));
        return t.build();
    }
}
