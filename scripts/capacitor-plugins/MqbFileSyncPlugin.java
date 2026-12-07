package com.fastep1.qbank;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Persistent Android Storage Access Framework (SAF) plugin for MQB Simple File Sync.
 * Uses ACTION_OPEN_DOCUMENT + takePersistableUriPermission so a `.mqb.json` file inside
 * Google Drive, OneDrive, Dropbox, or Syncthing stays linked across Android app restarts.
 */
@CapacitorPlugin(name = "MqbFileSync")
public class MqbFileSyncPlugin extends Plugin {

    @PluginMethod
    public void pickSyncFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handlePickSyncFile");
    }

    @ActivityCallback
    private void handlePickSyncFile(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(null);
            return;
        }
        Uri uri = result.getData().getData();
        int takeFlags = result.getData().getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (takeFlags == 0) {
            takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, takeFlags);
        } catch (SecurityException ignored) {
            // Some providers grant temporary read/write access; proceed gracefully.
        }
        JSObject ret = new JSObject();
        ret.put("uri", uri.toString());
        ret.put("name", queryDisplayName(uri));
        call.resolve(ret);
    }

    @PluginMethod
    public void readSyncFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing SAF file URI.");
            return;
        }
        Uri uri = Uri.parse(uriStr);
        try (InputStream is = getContext().getContentResolver().openInputStream(uri)) {
            if (is == null) {
                JSObject ret = new JSObject();
                ret.put("exists", false);
                ret.put("text", "");
                call.resolve(ret);
                return;
            }
            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                char[] buf = new char[8192];
                int n;
                while ((n = reader.read(buf)) != -1) {
                    sb.append(buf, 0, n);
                }
            }
            JSObject ret = new JSObject();
            ret.put("exists", true);
            ret.put("text", sb.toString());
            ret.put("size", sb.length());
            ret.put("mtimeMs", System.currentTimeMillis());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read Android sync file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void writeSyncFile(PluginCall call) {
        String uriStr = call.getString("uri");
        String text = call.getString("text");
        if (uriStr == null || uriStr.isEmpty() || text == null) {
            call.reject("Missing SAF file URI or text.");
            return;
        }
        Uri uri = Uri.parse(uriStr);
        try (OutputStream os = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (os == null) {
                call.reject("Could not open Android sync file for writing.");
                return;
            }
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            os.write(bytes);
            os.flush();
            JSObject ret = new JSObject();
            ret.put("size", bytes.length);
            ret.put("mtimeMs", System.currentTimeMillis());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not write Android sync file: " + e.getMessage());
        }
    }

    private String queryDisplayName(Uri uri) {
        String fallback = "mqb-sync.mqb.json";
        try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.isEmpty()) return name;
                }
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }
}
