package com.fastep1.qbank;

import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "PatientSpeech")
public class PatientSpeech extends Plugin {
    private TextToSpeech engine;
    private boolean ready;
    private PluginCall pending;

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
                    && engine.setVoice(voice) == TextToSpeech.SUCCESS) {
                    ready = true;
                    play();
                    return;
                }
            }
        }
        if (pending != null) pending.reject("No offline English speech voice");
        pending = null;
        engine.shutdown();
        engine = null;
    }

    private void play() {
        if (pending == null) return;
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
        ready = false;
    }
}
