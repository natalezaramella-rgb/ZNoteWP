package it.zaramella.znotekeeper;

import androidx.annotation.NonNull;
import androidx.car.app.CarContext;
import androidx.car.app.Screen;
import androidx.car.app.constraints.ConstraintManager;
import androidx.car.app.model.Action;
import androidx.car.app.model.ItemList;
import androidx.car.app.model.ListTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.Template;

import org.json.JSONObject;

import java.util.List;

/** In auto: gli elenchi delle attività (list = null) oppure le attività da fare di un elenco. */
final class ListsScreen extends Screen {
    private final AgendaScreen home;
    private final JSONObject list;

    ListsScreen(@NonNull CarContext c, AgendaScreen home, JSONObject list) {
        super(c);
        this.home = home;
        this.list = list;
    }

    private int limit() {
        try {
            return getCarContext().getCarService(ConstraintManager.class).getContentLimit(ConstraintManager.CONTENT_LIMIT_TYPE_LIST);
        } catch (Exception e) {
            return 6;
        }
    }

    private static Agenda.Entry entry(JSONObject t, String listTitle) {
        JSONObject d = t.optJSONObject("d");
        if (d == null) d = new JSONObject();
        Agenda.Entry e = new Agenda.Entry();
        e.type = Agenda.TASK;
        e.id = t.optString("id");
        e.title = d.optString("title", "").trim();
        if (e.title.isEmpty()) e.title = "Senza titolo";
        JSONObject due = d.optJSONObject("due");
        String date = due != null ? due.optString("date", "") : "";
        e.late = date.length() == 10 && date.compareTo(Agenda.day(0)) < 0;
        e.day = date.length() == 10 ? date : "";
        e.time = due != null && !due.isNull("time") ? due.optString("time", "") : "";
        e.where = listTitle;
        e.notes = d.optString("notes", "");
        return e;
    }

    @NonNull
    @Override
    public Template onGetTemplate() {
        JSONObject cache = Store.cache(getCarContext());
        ItemList.Builder b = new ItemList.Builder();
        int max = limit(), n = 0;
        if (list == null) {
            for (final JSONObject l : Sync.asList(cache.optJSONArray("lists"))) {
                if (n++ >= max) break;
                int open = Sync.children(cache, l.optString("id"), true).size();
                b.addItem(new Row.Builder().setTitle(l.optString("title", "Senza titolo"))
                        .addText(open == 0 ? "Niente da fare" : open + " da fare")
                        .setBrowsable(true)
                        .setOnClickListener(() -> getScreenManager().push(new ListsScreen(getCarContext(), home, l)))
                        .build());
            }
            if (n == 0) b.setNoItemsMessage("Nessun elenco.");
            return new ListTemplate.Builder().setTitle("Elenchi").setHeaderAction(Action.BACK).setSingleList(b.build()).build();
        }
        List<JSONObject> tasks = Sync.children(cache, list.optString("id"), true);
        for (JSONObject t : tasks) {
            if (n++ >= max) break;
            final Agenda.Entry e = entry(t, list.optString("title"));
            String meta = e.late ? "In ritardo" : e.day.isEmpty() ? "" : Agenda.dayLabel(e.day);
            if (!e.time.isEmpty()) meta += (meta.isEmpty() ? "" : " ") + e.time;
            Row.Builder r = new Row.Builder().setTitle(e.title).setBrowsable(true)
                    .setOnClickListener(() -> getScreenManager().push(new DetailScreen(getCarContext(), e, home)));
            if (!meta.isEmpty()) r.addText(meta);
            b.addItem(r.build());
        }
        if (n == 0) b.setNoItemsMessage("Niente da fare in questo elenco.");
        return new ListTemplate.Builder().setTitle(list.optString("title", "Attività")).setHeaderAction(Action.BACK).setSingleList(b.build()).build();
    }
}
