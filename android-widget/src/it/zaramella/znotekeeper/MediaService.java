package it.zaramella.znotekeeper;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaDescription;
import android.media.MediaMetadata;
import android.media.browse.MediaBrowser;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.media.MediaBrowserService;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * ZNoteKeeper in Android Auto come app «audio» (consentita con «Origini sconosciute», a differenza delle app a schermate):
 * si sfogliano Oggi, Domani, Azioni per te ed Elenchi; toccando una voce la si ascolta (sintesi vocale),
 * con «Fatto» per spuntare un'attività e avanti/indietro per passare alla successiva.
 * «Riproduci» senza scegliere legge il riepilogo di oggi.
 */
public class MediaService extends MediaBrowserService {
    private static final String ROOT = "root", TODAY = "oggi", TOMORROW = "domani", ACTS = "azioni", LISTS = "elenchi";
    private static final String LIST_PREFIX = "l:", ITEM_SEP = "|";
    private static final String ACT_DONE = "fatto";
    private static final String STYLE_BROWSABLE = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT";
    private static final String STYLE_PLAYABLE = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT";
    private static final int STYLE_LIST = 1;

    private MediaSession session;
    private TextToSpeech tts;
    private boolean ttsReady;
    private String pending;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private AudioManager am;
    private AudioFocusRequest focus;

    /** Coda corrente: voci della cartella da cui si è partiti. */
    private final List<Agenda.Entry> queue = new ArrayList<>();
    private int pos = -1;

    @Override
    public void onCreate() {
        super.onCreate();
        am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        session = new MediaSession(this, "ZNoteKeeper");
        session.setCallback(new Cb());
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        setSessionToken(session.getSessionToken());
        state(PlaybackState.STATE_STOPPED, null);
        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                tts.setLanguage(Locale.ITALIAN);
                tts.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { }
                    @Override public void onDone(String id) { ui.post(() -> finished()); }
                    @Override public void onError(String id) { ui.post(() -> finished()); }
                });
                ttsReady = true;
                if (pending != null) {
                    String p = pending;
                    pending = null;
                    speak(p);
                }
            }
        });
        new Thread(() -> {
            if (Store.paired(getApplicationContext())) Sync.refresh(getApplicationContext());
            ui.post(() -> {
                notifyChildrenChanged(TODAY);
                notifyChildrenChanged(TOMORROW);
                notifyChildrenChanged(ACTS);
                notifyChildrenChanged(LISTS);
            });
        }).start();
    }

    @Override
    public void onDestroy() {
        if (tts != null) tts.shutdown();
        abandon();
        session.release();
        super.onDestroy();
    }

    // ---------- sfoglia ----------

    @Override
    public BrowserRoot onGetRoot(String client, int uid, Bundle hints) {
        Bundle extras = new Bundle();
        extras.putInt(STYLE_BROWSABLE, STYLE_LIST);
        extras.putInt(STYLE_PLAYABLE, STYLE_LIST);
        return new BrowserRoot(ROOT, extras);
    }

    private static MediaBrowser.MediaItem folder(String id, String title, String sub) {
        return new MediaBrowser.MediaItem(new MediaDescription.Builder().setMediaId(id).setTitle(title).setSubtitle(sub).build(),
                MediaBrowser.MediaItem.FLAG_BROWSABLE);
    }

    private static MediaBrowser.MediaItem playable(String id, Agenda.Entry e) {
        return new MediaBrowser.MediaItem(new MediaDescription.Builder().setMediaId(id).setTitle(e.title)
                .setSubtitle(AgendaScreen.line(e)).build(), MediaBrowser.MediaItem.FLAG_PLAYABLE);
    }

    private List<Agenda.Entry> entries(String parent) {
        JSONObject cache = Store.cache(this);
        List<Agenda.Entry> out = new ArrayList<>();
        if (TODAY.equals(parent) || TOMORROW.equals(parent)) {
            String d = Agenda.day(TODAY.equals(parent) ? 0 : 1);
            for (Agenda.Entry e : Agenda.days(cache)) if (e.day.equals(d)) out.add(e);
        } else if (ACTS.equals(parent)) {
            out.addAll(Agenda.actions(cache));
        } else if (parent.startsWith(LIST_PREFIX)) {
            JSONObject l = Sync.find(cache, "lists", parent.substring(LIST_PREFIX.length()));
            if (l != null) for (JSONObject t : Sync.children(cache, l.optString("id"), true)) out.add(ListsScreen.entry(t, l.optString("title")));
        }
        return out;
    }

    @Override
    public void onLoadChildren(String parent, Result<List<MediaBrowser.MediaItem>> result) {
        List<MediaBrowser.MediaItem> items = new ArrayList<>();
        JSONObject cache = Store.cache(this);
        if (!Store.paired(this)) {
            if (ROOT.equals(parent)) items.add(folder(TODAY, "Collega l'app", "Apri ZNoteKeeper sul telefono"));
            result.sendResult(items);
            return;
        }
        if (ROOT.equals(parent)) {
            items.add(folder(TODAY, "Oggi", null));
            items.add(folder(TOMORROW, "Domani", null));
            items.add(folder(ACTS, "Azioni", null));
            items.add(folder(LISTS, "Elenchi", null));
        } else if (LISTS.equals(parent)) {
            for (JSONObject l : Sync.asList(cache.optJSONArray("lists"))) {
                int open = Sync.children(cache, l.optString("id"), true).size();
                items.add(folder(LIST_PREFIX + l.optString("id"), l.optString("title", "Senza titolo"), open == 0 ? "Niente da fare" : open + " da fare"));
            }
        } else {
            List<Agenda.Entry> es = entries(parent);
            for (int i = 0; i < es.size(); i++) items.add(playable(parent + ITEM_SEP + i + ITEM_SEP + es.get(i).id, es.get(i)));
        }
        result.sendResult(items);
    }

    // ---------- ascolta ----------

    private static String text(Agenda.Entry e) {
        StringBuilder b = new StringBuilder(e.title).append(". ");
        String kind = e.type == Agenda.MEETING ? "Riunione" : e.type == Agenda.VISIT ? "Appuntamento" : e.type == Agenda.ACTION ? "Azione" : "";
        if (!kind.isEmpty()) b.append(kind).append(". ");
        if (e.late) b.append("In ritardo. ");
        else if (e.day.length() == 10) b.append(e.type == Agenda.ACTION ? "Entro " : "").append(Agenda.dayLabel(e.day)).append(". ");
        if (!e.time.isEmpty()) b.append("Alle ").append(e.time).append(". ");
        if (!e.place.isEmpty()) b.append("A ").append(e.place).append(". ");
        if (!e.where.isEmpty()) b.append(e.where).append(". ");
        String n = e.notes.replaceAll("[#*_>`~\\[\\]]", "").replaceAll("\\s+", " ").trim();
        if (!n.isEmpty()) b.append(n.length() > 300 ? n.substring(0, 300) : n).append('.');
        return b.toString();
    }

    private void play(int i) {
        if (i < 0 || i >= queue.size()) {
            stop();
            return;
        }
        pos = i;
        Agenda.Entry e = queue.get(i);
        session.setMetadata(new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, e.id)
                .putString(MediaMetadata.METADATA_KEY_TITLE, e.title)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, e.title)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, AgendaScreen.line(e))
                .putString(MediaMetadata.METADATA_KEY_ARTIST, AgendaScreen.line(e))
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "ZNoteKeeper")
                .build());
        state(PlaybackState.STATE_PLAYING, e);
        speak(text(e));
    }

    private void summary() {
        List<Agenda.Entry> es = entries(TODAY);
        queue.clear();
        queue.addAll(es);
        pos = -1;
        StringBuilder b = new StringBuilder();
        if (es.isEmpty()) b.append("Oggi non hai niente in programma.");
        else {
            b.append("Oggi hai ").append(es.size()).append(es.size() == 1 ? " impegno. " : " impegni. ");
            for (Agenda.Entry e : es) b.append(e.time.isEmpty() ? "" : "Alle " + e.time + ", ").append(e.title).append(". ");
        }
        session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, "Oggi")
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, "Oggi")
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, es.size() + " impegni").build());
        state(PlaybackState.STATE_PLAYING, null);
        speak(b.toString());
    }

    private void speak(String s) {
        if (!ttsReady) {
            pending = s;
            return;
        }
        if (!gain()) return;
        session.setActive(true);
        tts.speak(s, TextToSpeech.QUEUE_FLUSH, null, "znk");
    }

    private void finished() {
        PlaybackState ps = session.getController().getPlaybackState();
        if (ps != null && ps.getState() == PlaybackState.STATE_PLAYING) {
            Agenda.Entry e = pos >= 0 && pos < queue.size() ? queue.get(pos) : null;
            state(PlaybackState.STATE_PAUSED, e);
            abandon();
        }
    }

    private void stop() {
        if (tts != null) tts.stop();
        state(PlaybackState.STATE_STOPPED, null);
        abandon();
        session.setActive(false);
    }

    private boolean gain() {
        if (am == null) return true;
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setOnAudioFocusChangeListener(ch -> { if (ch == AudioManager.AUDIOFOCUS_LOSS) ui.post(this::stop); })
                    .build();
            return am.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandon() {
        if (am == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            if (focus != null) am.abandonAudioFocusRequest(focus);
        } else {
            am.abandonAudioFocus(null);
        }
    }

    private void state(int st, Agenda.Entry e) {
        PlaybackState.Builder b = new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP
                        | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_PLAY_FROM_MEDIA_ID
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS)
                .setState(st, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f);
        if (e != null && e.type == Agenda.TASK) {
            b.addCustomAction(new PlaybackState.CustomAction.Builder(ACT_DONE, "Fatto", R.drawable.ic_done).build());
        }
        session.setPlaybackState(b.build());
    }

    private final class Cb extends MediaSession.Callback {
        @Override
        public void onPlayFromMediaId(String mediaId, Bundle extras) {
            String[] p = mediaId.split("\\|", 3);
            if (p.length < 3) {
                summary();
                return;
            }
            List<Agenda.Entry> es = entries(p[0]);
            queue.clear();
            queue.addAll(es);
            int i = -1;
            for (int k = 0; k < es.size(); k++) if (es.get(k).id.equals(p[2])) { i = k; break; }
            if (i < 0) {
                try { i = Integer.parseInt(p[1]); } catch (Exception ignored) { i = 0; }
            }
            play(i);
        }

        @Override
        public void onPlay() {
            if (pos >= 0 && pos < queue.size()) play(pos);
            else summary();
        }

        @Override
        public void onPlayFromSearch(String query, Bundle extras) {
            summary();
        }

        @Override
        public void onPause() {
            if (tts != null) tts.stop();
            Agenda.Entry e = pos >= 0 && pos < queue.size() ? queue.get(pos) : null;
            state(PlaybackState.STATE_PAUSED, e);
            abandon();
        }

        @Override
        public void onStop() {
            stop();
        }

        @Override
        public void onSkipToNext() {
            play(pos + 1);
        }

        @Override
        public void onSkipToPrevious() {
            play(Math.max(0, pos - 1));
        }

        @Override
        public void onCustomAction(String action, Bundle extras) {
            if (!ACT_DONE.equals(action) || pos < 0 || pos >= queue.size()) return;
            final Agenda.Entry e = queue.get(pos);
            if (e.type != Agenda.TASK) return;
            new Thread(() -> {
                final String err = Sync.complete(getApplicationContext(), e.id);
                ui.post(() -> {
                    speak(err == null ? "Fatto." : err);
                    if (err == null) {
                        queue.remove(pos);
                        if (pos >= queue.size()) pos = queue.size() - 1;
                        notifyChildrenChanged(TODAY);
                        notifyChildrenChanged(TOMORROW);
                        for (JSONObject l : Sync.asList(Store.cache(getApplicationContext()).optJSONArray("lists"))) notifyChildrenChanged(LIST_PREFIX + l.optString("id"));
                    }
                });
            }).start();
        }
    }
}
