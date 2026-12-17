package com.fastep1.qbank;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RecallLaunch")
public class RecallLaunch extends Plugin {
    private void consume(Intent intent) {
        if (intent != null && "com.fastep1.qbank.RECALL".equals(intent.getAction())) {
            intent.setAction(Intent.ACTION_MAIN);
            notifyListeners("openRecall", new JSObject(), true);
        }
    }

    @Override protected void handleOnResume() {
        consume(getActivity().getIntent());
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        consume(intent);
    }
}
