package com.fastep1.qbank;

import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PatientSpeech")
public class PatientSpeech extends Plugin {
    private TextToSpeech engine;
    private boolean ready;
    private PluginCall pending;
    private final ArrayList<PluginCall> waiting = new ArrayList<>();
    private final LinkedHashMap<String,Voice> choices = new LinkedHashMap<>();

    @PluginMethod public synchronized void voices(PluginCall call) {
        waiting.add(call);
        if (ready) publishVoices();
        else if (engine == null) engine = new TextToSpeech(getContext(), this::init);
    }
    private void publishVoices() {
        JSArray list = new JSArray();
        for (Voice v : choices.values()) {
            JSObject row = new JSObject();
            row.put("id", v.getName());
            row.put("label", v.getLocale().getDisplayCountry() + " · " + v.getName());
            list.put(row);
        }
        JSObject result = new JSObject();
        result.put("voices", list);
        for (PluginCall c : waiting) c.resolve(result);
        waiting.clear();
    }

    @PluginMethod public synchronized void say(PluginCall call) {
        if (pending != null) pending.resolve();
        pending = call;
        if (ready) play();
        else if (engine == null) engine = new TextToSpeech(getContext(), this::init);
    }

    private synchronized void init(int status) {
        if (engine == null) return;
        if (status == TextToSpeech.SUCCESS && engine.getVoices() != null) {
            for (Voice voice : engine.getVoices()) {
                if (!voice.isNetworkConnectionRequired() && "en".equals(voice.getLocale().getLanguage())
                    && (voice.getFeatures() == null || !voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))) {
                    choices.put(voice.getName(),voice);
                }
            }
            if (!choices.isEmpty()) {
                ready = true;
                publishVoices();
                play();
                return;
            }
        }
        publishVoices();
        if (pending != null) pending.reject("No offline English speech voice");
        pending = null;
        engine.shutdown();
        engine = null;
    }

    private void play() {
        if (pending == null) return;
        Voice voice = choices.get(pending.getString("voice",""));
        if (voice == null) voice = choices.values().iterator().next();
        if (engine.setVoice(voice) != TextToSpeech.SUCCESS) {
            pending.reject("Voice unavailable");
            pending = null;
            return;
        }
        engine.setSpeechRate(pending.getDouble("rate", 0.96).floatValue());
        String text = pending.getString("text", "");
        if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "ward") == TextToSpeech.ERROR)
            pending.reject("Could not speak");
        else pending.resolve();
        pending = null;
    }

    private synchronized void silence() {
        if (pending != null) pending.resolve();
        pending = null;
        if (engine != null) engine.stop();
    }
    @PluginMethod public void stop(PluginCall call) { silence(); call.resolve(); }
    @Override protected void handleOnPause() { silence(); }
    @Override protected synchronized void handleOnDestroy() {
        silence();
        if (engine != null) engine.shutdown();
        engine = null;
        choices.clear();
        publishVoices();
        ready = false;
    }
}
