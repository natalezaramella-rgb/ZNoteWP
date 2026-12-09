package it.zaramella.znotekeeper;

import androidx.annotation.NonNull;
import androidx.car.app.CarContext;
import androidx.car.app.CarToast;
import androidx.car.app.Screen;
import androidx.car.app.model.Action;
import androidx.car.app.model.ItemList;
import androidx.car.app.model.ListTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.Template;

/**
 * In auto non si scrive: ZNoteKeeper manda un messaggio, Android Auto lo legge e propone «Rispondi»;
 * la risposta dettata diventa una nuova attività o un appunto nel Diario.
 */
final class DictateScreen extends Screen {
    DictateScreen(@NonNull CarContext c) {
        super(c);
    }

    private void go(String mode) {
        Voice.prompt(getCarContext().getApplicationContext(), mode);
        CarToast.makeText(getCarContext(), "Rispondi a voce al messaggio di ZNoteKeeper", CarToast.LENGTH_LONG).show();
        getScreenManager().pop();
    }

    @NonNull
    @Override
    public Template onGetTemplate() {
        ItemList l = new ItemList.Builder()
                .addItem(new Row.Builder().setTitle("Nuova attività").addText("Va nell'elenco scelto nell'app sul telefono")
                        .setOnClickListener(() -> go(Voice.MODE_TASK)).build())
                .addItem(new Row.Builder().setTitle("Appunto nel Diario").addText("Nuova pagina nella sezione scelta nell'app")
                        .setOnClickListener(() -> go(Voice.MODE_PAGE)).build())
                .build();
        return new ListTemplate.Builder().setTitle("Detta").setHeaderAction(Action.BACK).setSingleList(l).build();
    }
}
