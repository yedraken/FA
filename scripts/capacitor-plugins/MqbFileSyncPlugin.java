package com.fastep1.qbank;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.JsonReader;
import android.util.JsonToken;
import android.util.JsonWriter;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.StringWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * Persistent Android Storage Access Framework (SAF) plugin for MQB Simple File Sync.
 * Uses ACTION_OPEN_DOCUMENT + takePersistableUriPermission so a `.mqb.json` file inside
 * Google Drive, OneDrive, Dropbox, or Syncthing stays linked across Android app restarts.
 *
 * Supports constant-memory streaming read/write sessions (via Android's built-in JsonReader
 * and JsonWriter on a background I/O thread) so 500 MB+ sync files never OOM the Java heap
 * or crash the Android WebView bridge.
 */
@CapacitorPlugin(name = "MqbFileSync")
public class MqbFileSyncPlugin extends Plugin {

    private static final int IO_BUFFER_SIZE = 64 * 1024;
    private static final int DEFAULT_BATCH_TARGET_BYTES = 1_200_000;
    private static final int MAX_LEGACY_SYNC_BYTES = 24 * 1024 * 1024;
    private static final long STALE_TEMP_TTL_MS = 60L * 60L * 1000L;

    private static final Set<String> SNAPSHOT_STORES = new HashSet<>(Arrays.asList(
        "blocks",
        "questions",
        "sessions",
        "sources",
        "cards",
        "reviewLogs",
        "notes",
        "flashcards",
        "pdfHighlights",
        "tutorThreads",
        "assets",
        "media",
        "wardEncounters",
        "ddxSchemas",
        "clinicalChains",
        "pdfManifest"
    ));

    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Map<String, WriteSession> writeSessions = new ConcurrentHashMap<>();

    private static final class WriteSession {
        final File tempFile;
        final BufferedOutputStream out;
        long bytesWritten = 0L;
        boolean closed = false;

        WriteSession(File tempFile, BufferedOutputStream out) {
            this.tempFile = tempFile;
            this.out = out;
        }
    }

    private static final class CountingInputStream extends FilterInputStream {
        long count = 0L;

        CountingInputStream(InputStream in) {
            super(in);
        }

        @Override
        public int read() throws IOException {
            int b = super.read();
            if (b != -1) count++;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            int n = super.read(b, off, len);
            if (n > 0) count += n;
            return n;
        }
    }

    private static final class CountingWriter extends Writer {
        private final Writer delegate;
        long charsWritten = 0L;

        CountingWriter(Writer delegate) {
            this.delegate = delegate;
        }

        @Override
        public void write(char[] cbuf, int off, int len) throws IOException {
            delegate.write(cbuf, off, len);
            charsWritten += len;
        }

        @Override
        public void flush() throws IOException {
            delegate.flush();
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }

    private static final class ItemMeta {
        String id;
        long createdAt = 0L;
    }

    @Override
    public void load() {
        super.load();
        ioExecutor.execute(this::cleanupStaleTempDirs);
    }

    @Override
    protected void handleOnDestroy() {
        for (Map.Entry<String, WriteSession> entry : writeSessions.entrySet()) {
            closeAndDeleteWriteSession(entry.getValue());
        }
        writeSessions.clear();
        ioExecutor.shutdownNow();
        super.handleOnDestroy();
    }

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

    /**
     * Zero-byte metadata check via ContentResolver so Android can detect unchanged 500 MB+ files
     * without downloading or reading a single byte.
     */
    @PluginMethod
    public void statSyncFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing SAF file URI.");
            return;
        }
        ioExecutor.execute(() -> {
            Uri uri = Uri.parse(uriStr);
            JSObject ret = new JSObject();
            String name = "mqb-sync.mqb.json";
            long size = -1L;
            long mtimeMs = 0L;
            boolean exists = false;
            try (Cursor cursor = queryMetaCursor(uri)) {
                if (cursor != null && cursor.moveToFirst()) {
                    exists = true;
                    int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                        String n = cursor.getString(nameIdx);
                        if (n != null && !n.isEmpty()) name = n;
                    }
                    int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        size = cursor.getLong(sizeIdx);
                    }
                    int modIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                    if (modIdx >= 0 && !cursor.isNull(modIdx)) {
                        mtimeMs = cursor.getLong(modIdx);
                    }
                }
            } catch (Exception e) {
                call.reject("Could not stat Android sync file: " + e.getMessage());
                return;
            }
            ret.put("exists", exists);
            ret.put("name", name);
            ret.put("size", Math.max(0L, size));
            ret.put("mtimeMs", Math.max(0L, mtimeMs));
            call.resolve(ret);
        });
    }

    /**
     * Streams a `.mqb.json` (even 500 MB - 2 GB+) in constant ~8 MB Java heap using JsonReader,
     * splits every store array into ~1.2 MB batch files inside app cache, and returns lightweight
     * metadata + batch counts + `assetIndex`/`mediaIndex` so JS pulls only missing batches progressively.
     */
    @PluginMethod
    public void openReadSession(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing SAF file URI.");
            return;
        }
        int requestedBatch = call.getInt("batchTargetBytes", DEFAULT_BATCH_TARGET_BYTES);
        final int batchTargetBytes = Math.max(128 * 1024, Math.min(4 * 1024 * 1024, requestedBatch));

        ioExecutor.execute(() -> {
            Uri uri = Uri.parse(uriStr);
            String sessionId = "r_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
            File sessionDir = new File(getReadCacheRoot(), sessionId);
            if (!sessionDir.mkdirs() && !sessionDir.isDirectory()) {
                call.reject("Could not create Android sync read cache directory.");
                return;
            }

            long statSize = -1L;
            long statMtime = 0L;
            try (Cursor cursor = queryMetaCursor(uri)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) statSize = cursor.getLong(sizeIdx);
                    int modIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                    if (modIdx >= 0 && !cursor.isNull(modIdx)) statMtime = cursor.getLong(modIdx);
                }
            } catch (Exception ignored) {
                // Non-fatal: continue reading directly from stream
            }

            try (InputStream rawIn = getContext().getContentResolver().openInputStream(uri)) {
                if (rawIn == null) {
                    deleteRecursively(sessionDir);
                    JSObject ret = new JSObject();
                    ret.put("exists", false);
                    ret.put("empty", true);
                    call.resolve(ret);
                    return;
                }

                CountingInputStream countingIn = new CountingInputStream(rawIn);
                BufferedInputStream bufIn = new BufferedInputStream(countingIn, IO_BUFFER_SIZE);

                // Detect empty or whitespace-only file cleanly without throwing JSON parse error
                bufIn.mark(1024);
                int firstNonWs = -1;
                for (int k = 0; k < 1024; k++) {
                    int b = bufIn.read();
                    if (b == -1) break;
                    // Skip UTF-8 BOM bytes (EF BB BF) and ASCII whitespace
                    if (b == 0xEF || b == 0xBB || b == 0xBF || b == ' ' || b == '\t' || b == '\r' || b == '\n') {
                        continue;
                    }
                    firstNonWs = b;
                    break;
                }
                if (firstNonWs == -1) {
                    deleteRecursively(sessionDir);
                    JSObject ret = new JSObject();
                    ret.put("exists", true);
                    ret.put("empty", true);
                    ret.put("size", 0);
                    ret.put("mtimeMs", statMtime > 0 ? statMtime : System.currentTimeMillis());
                    call.resolve(ret);
                    return;
                }
                bufIn.reset();

                JSObject meta = new JSObject();
                JSObject batches = new JSObject();
                JSObject counts = new JSObject();
                JSArray assetIndex = new JSArray();
                JSArray mediaIndex = new JSArray();
                JSObject tombstones = new JSObject();

                try (JsonReader reader = new JsonReader(new BufferedReader(new InputStreamReader(bufIn, StandardCharsets.UTF_8), IO_BUFFER_SIZE))) {
                    reader.setLenient(true);
                    reader.beginObject();
                    while (reader.hasNext()) {
                        String key = reader.nextName();
                        if ("snapshot".equals(key) && reader.peek() == JsonToken.BEGIN_OBJECT) {
                            readSnapshotObject(reader, sessionDir, batchTargetBytes, meta, batches, counts, assetIndex, mediaIndex);
                        } else if ("tombstones".equals(key) && reader.peek() == JsonToken.BEGIN_OBJECT) {
                            tombstones = readTombstonesObject(reader);
                        } else if (SNAPSHOT_STORES.contains(key) && reader.peek() == JsonToken.BEGIN_ARRAY) {
                            // Legacy plain StudySnapshot backup (arrays at top level)
                            streamStoreArrayToBatches(
                                reader,
                                key,
                                sessionDir,
                                batchTargetBytes,
                                batches,
                                counts,
                                "assets".equals(key) ? assetIndex : ("media".equals(key) ? mediaIndex : null)
                            );
                        } else {
                            readMetadataField(reader, key, meta, false);
                        }
                    }
                    reader.endObject();
                }

                long totalBytes = statSize > 0 ? statSize : countingIn.count;
                JSObject ret = new JSObject();
                ret.put("exists", true);
                ret.put("empty", false);
                ret.put("sessionId", sessionId);
                ret.put("size", totalBytes);
                ret.put("mtimeMs", statMtime > 0 ? statMtime : System.currentTimeMillis());
                ret.put("app", meta.optString("app", ""));
                ret.put("format", meta.optString("format", ""));
                if (meta.has("version")) ret.put("version", meta.optInt("version"));
                if (meta.has("savedAt")) ret.put("savedAt", meta.optLong("savedAt"));
                if (meta.has("exportedAt")) ret.put("exportedAt", meta.optLong("exportedAt"));
                if (meta.has("deviceId")) ret.put("deviceId", meta.optString("deviceId"));
                if (meta.has("checksum")) ret.put("checksum", meta.optString("checksum"));
                ret.put("includesMedia", meta.optBoolean("includesMedia", true));
                ret.put("tombstones", tombstones);
                ret.put("batches", batches);
                ret.put("counts", counts);
                ret.put("assetIndex", assetIndex);
                ret.put("mediaIndex", mediaIndex);
                call.resolve(ret);
            } catch (Exception e) {
                deleteRecursively(sessionDir);
                call.reject("Could not stream Android sync file: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void readSessionBatch(PluginCall call) {
        String sessionId = call.getString("sessionId");
        String store = call.getString("store");
        Integer batchIndex = call.getInt("batchIndex");
        if (!isSafeToken(sessionId) || !SNAPSHOT_STORES.contains(store) || batchIndex == null || batchIndex < 0) {
            call.reject("Invalid readSessionBatch parameters.");
            return;
        }
        ioExecutor.execute(() -> {
            File batchFile = new File(new File(getReadCacheRoot(), sessionId), store + "-" + batchIndex + ".json");
            if (!batchFile.isFile()) {
                JSObject ret = new JSObject();
                ret.put("json", "[]");
                call.resolve(ret);
                return;
            }
            try {
                String json = readFileUtf8(batchFile);
                JSObject ret = new JSObject();
                ret.put("json", json);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not read sync batch: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void closeReadSession(PluginCall call) {
        String sessionId = call.getString("sessionId");
        if (!isSafeToken(sessionId)) {
            call.resolve();
            return;
        }
        ioExecutor.execute(() -> {
            deleteRecursively(new File(getReadCacheRoot(), sessionId));
            call.resolve();
        });
    }

    @PluginMethod
    public void beginWriteSession(PluginCall call) {
        ioExecutor.execute(() -> {
            String sessionId = "w_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
            File root = getWriteCacheRoot();
            if (!root.mkdirs() && !root.isDirectory()) {
                call.reject("Could not create Android sync write cache directory.");
                return;
            }
            File tempFile = new File(root, sessionId + ".tmp");
            try {
                BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(tempFile), IO_BUFFER_SIZE);
                writeSessions.put(sessionId, new WriteSession(tempFile, out));
                JSObject ret = new JSObject();
                ret.put("sessionId", sessionId);
                call.resolve(ret);
            } catch (Exception e) {
                tempFile.delete();
                call.reject("Could not open Android write session: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeSessionChunk(PluginCall call) {
        String sessionId = call.getString("sessionId");
        String chunk = call.getString("chunk");
        if (!isSafeToken(sessionId) || chunk == null) {
            call.reject("Invalid writeSessionChunk parameters.");
            return;
        }
        ioExecutor.execute(() -> {
            WriteSession session = writeSessions.get(sessionId);
            if (session == null || session.closed) {
                call.reject("Write session not found or already closed.");
                return;
            }
            try {
                byte[] bytes = chunk.getBytes(StandardCharsets.UTF_8);
                session.out.write(bytes);
                session.bytesWritten += bytes.length;
                JSObject ret = new JSObject();
                ret.put("bytesWritten", session.bytesWritten);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed writing sync chunk: " + e.getMessage());
            }
        });
    }

    /**
     * Copies preserved remote items from a read session's cached store batches directly into an open
     * write session on disk (skipping any IDs in `excludeIds`), so preserved remote `media` NEVER
     * enters WebView JS RAM on low-storage Android phones.
     */
    @PluginMethod
    public void appendReadSessionStoreToWrite(PluginCall call) {
        String readSessionId = call.getString("readSessionId");
        String writeSessionId = call.getString("writeSessionId");
        String store = call.getString("store");
        boolean prependComma = call.getBoolean("prependComma", false);
        JSArray excludeArr = call.getArray("excludeIds");

        if (!isSafeToken(readSessionId) || !isSafeToken(writeSessionId) || !SNAPSHOT_STORES.contains(store)) {
            call.reject("Invalid appendReadSessionStoreToWrite parameters.");
            return;
        }

        final Set<String> excludeIds = new HashSet<>();
        if (excludeArr != null) {
            for (int i = 0; i < excludeArr.length(); i++) {
                try {
                    String id = excludeArr.getString(i);
                    if (id != null && !id.isEmpty()) excludeIds.add(id);
                } catch (JSONException ignored) {
                }
            }
        }

        ioExecutor.execute(() -> {
            WriteSession writeSession = writeSessions.get(writeSessionId);
            if (writeSession == null || writeSession.closed) {
                call.reject("Write session not found or already closed.");
                return;
            }
            File readDir = new File(getReadCacheRoot(), readSessionId);
            if (!readDir.isDirectory()) {
                JSObject ret = new JSObject();
                ret.put("writtenCount", 0);
                call.resolve(ret);
                return;
            }

            int written = 0;
            boolean needComma = prependComma;
            int batchIdx = 0;
            try {
                while (true) {
                    File batchFile = new File(readDir, store + "-" + batchIdx + ".json");
                    if (!batchFile.isFile()) break;
                    try (JsonReader reader = new JsonReader(new BufferedReader(
                        new InputStreamReader(new FileInputStream(batchFile), StandardCharsets.UTF_8),
                        IO_BUFFER_SIZE
                    ))) {
                        reader.setLenient(true);
                        reader.beginArray();
                        while (reader.hasNext()) {
                            StringWriter itemSw = new StringWriter(4096);
                            ItemMeta itemMeta = new ItemMeta();
                            try (JsonWriter itemJw = new JsonWriter(itemSw)) {
                                copyStoreItemCaptureMeta(reader, itemJw, itemMeta);
                            }
                            if (itemMeta.id != null && excludeIds.contains(itemMeta.id)) {
                                continue;
                            }
                            if (needComma) {
                                writeSession.out.write(',');
                                writeSession.bytesWritten++;
                            }
                            byte[] itemBytes = itemSw.toString().getBytes(StandardCharsets.UTF_8);
                            writeSession.out.write(itemBytes);
                            writeSession.bytesWritten += itemBytes.length;
                            needComma = true;
                            written++;
                        }
                        reader.endArray();
                    }
                    batchIdx++;
                }
                JSObject ret = new JSObject();
                ret.put("writtenCount", written);
                ret.put("bytesWritten", writeSession.bytesWritten);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not stream preserved store to write session: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void commitWriteSession(PluginCall call) {
        String sessionId = call.getString("sessionId");
        String uriStr = call.getString("uri");
        if (!isSafeToken(sessionId) || uriStr == null || uriStr.isEmpty()) {
            call.reject("Invalid commitWriteSession parameters.");
            return;
        }
        ioExecutor.execute(() -> {
            WriteSession session = writeSessions.remove(sessionId);
            if (session == null) {
                call.reject("Write session not found.");
                return;
            }
            try {
                if (!session.closed) {
                    session.out.flush();
                    session.out.close();
                    session.closed = true;
                }
                Uri uri = Uri.parse(uriStr);
                long copied = 0L;
                try (
                    InputStream in = new BufferedInputStream(new FileInputStream(session.tempFile), IO_BUFFER_SIZE);
                    OutputStream os = openSafOutputStream(uri)
                ) {
                    if (os == null) {
                        call.reject("Could not open Android sync file for writing.");
                        return;
                    }
                    byte[] buf = new byte[IO_BUFFER_SIZE];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        os.write(buf, 0, n);
                        copied += n;
                    }
                    os.flush();
                }
                session.tempFile.delete();
                long mtimeMs = queryLastModified(uri);
                JSObject ret = new JSObject();
                ret.put("size", copied);
                ret.put("mtimeMs", mtimeMs > 0 ? mtimeMs : System.currentTimeMillis());
                call.resolve(ret);
            } catch (Exception e) {
                closeAndDeleteWriteSession(session);
                call.reject("Could not commit Android sync file: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void abortWriteSession(PluginCall call) {
        String sessionId = call.getString("sessionId");
        if (!isSafeToken(sessionId)) {
            call.resolve();
            return;
        }
        ioExecutor.execute(() -> {
            WriteSession session = writeSessions.remove(sessionId);
            if (session != null) closeAndDeleteWriteSession(session);
            call.resolve();
        });
    }

    /** Legacy whole-file read kept for small (< 24 MB) files & backwards compatibility; runs on I/O thread. */
    @PluginMethod
    public void readSyncFile(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing SAF file URI.");
            return;
        }
        ioExecutor.execute(() -> {
            Uri uri = Uri.parse(uriStr);
            try (InputStream is = getContext().getContentResolver().openInputStream(uri)) {
                if (is == null) {
                    JSObject ret = new JSObject();
                    ret.put("exists", false);
                    ret.put("text", "");
                    call.resolve(ret);
                    return;
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[IO_BUFFER_SIZE];
                int n;
                int total = 0;
                while ((n = is.read(buf)) != -1) {
                    total += n;
                    if (total > MAX_LEGACY_SYNC_BYTES) {
                        call.reject("Sync file exceeds 24 MB; use progressive streaming sync instead.");
                        return;
                    }
                    baos.write(buf, 0, n);
                }
                String text = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                long mtimeMs = queryLastModified(uri);
                JSObject ret = new JSObject();
                ret.put("exists", true);
                ret.put("text", text);
                ret.put("size", total);
                ret.put("mtimeMs", mtimeMs > 0 ? mtimeMs : System.currentTimeMillis());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not read Android sync file: " + e.getMessage());
            }
        });
    }

    /** Legacy whole-file write kept for small files & backwards compatibility; runs on I/O thread. */
    @PluginMethod
    public void writeSyncFile(PluginCall call) {
        String uriStr = call.getString("uri");
        String text = call.getString("text");
        if (uriStr == null || uriStr.isEmpty() || text == null) {
            call.reject("Missing SAF file URI or text.");
            return;
        }
        ioExecutor.execute(() -> {
            Uri uri = Uri.parse(uriStr);
            try (OutputStream os = openSafOutputStream(uri)) {
                if (os == null) {
                    call.reject("Could not open Android sync file for writing.");
                    return;
                }
                byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
                os.write(bytes);
                os.flush();
                long mtimeMs = queryLastModified(uri);
                JSObject ret = new JSObject();
                ret.put("size", bytes.length);
                ret.put("mtimeMs", mtimeMs > 0 ? mtimeMs : System.currentTimeMillis());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not write Android sync file: " + e.getMessage());
            }
        });
    }

    // ---------- Streaming JSON Helpers ----------

    private void readSnapshotObject(
        JsonReader reader,
        File sessionDir,
        int batchTargetBytes,
        JSObject meta,
        JSObject batches,
        JSObject counts,
        JSArray assetIndex,
        JSArray mediaIndex
    ) throws IOException {
        reader.beginObject();
        while (reader.hasNext()) {
            String key = reader.nextName();
            if (SNAPSHOT_STORES.contains(key) && reader.peek() == JsonToken.BEGIN_ARRAY) {
                streamStoreArrayToBatches(
                    reader,
                    key,
                    sessionDir,
                    batchTargetBytes,
                    batches,
                    counts,
                    "assets".equals(key) ? assetIndex : ("media".equals(key) ? mediaIndex : null)
                );
            } else {
                readMetadataField(reader, key, meta, true);
            }
        }
        reader.endObject();
    }

    private void readMetadataField(JsonReader reader, String key, JSObject meta, boolean insideSnapshot) throws IOException {
        JsonToken token = reader.peek();
        if ("app".equals(key) && token == JsonToken.STRING) {
            String v = reader.nextString();
            if (!insideSnapshot || !meta.has("app")) meta.put("app", v);
        } else if ("format".equals(key) && !insideSnapshot && token == JsonToken.STRING) {
            meta.put("format", reader.nextString());
        } else if ("version".equals(key) && token == JsonToken.NUMBER) {
            int v = (int) parseNumberAsLong(reader.nextString());
            if (!insideSnapshot || !meta.has("version")) meta.put("version", v);
        } else if ("savedAt".equals(key) && !insideSnapshot && token == JsonToken.NUMBER) {
            meta.put("savedAt", parseNumberAsLong(reader.nextString()));
        } else if ("exportedAt".equals(key) && token == JsonToken.NUMBER) {
            meta.put("exportedAt", parseNumberAsLong(reader.nextString()));
        } else if ("deviceId".equals(key) && !insideSnapshot && token == JsonToken.STRING) {
            meta.put("deviceId", reader.nextString());
        } else if ("checksum".equals(key) && !insideSnapshot && token == JsonToken.STRING) {
            meta.put("checksum", reader.nextString());
        } else if ("includesMedia".equals(key) && token == JsonToken.BOOLEAN) {
            meta.put("includesMedia", reader.nextBoolean());
        } else {
            reader.skipValue();
        }
    }

    private JSObject readTombstonesObject(JsonReader reader) throws IOException {
        JSObject out = new JSObject();
        reader.beginObject();
        while (reader.hasNext()) {
            String storeKey = reader.nextName();
            if (reader.peek() == JsonToken.BEGIN_OBJECT) {
                JSObject inner = new JSObject();
                reader.beginObject();
                while (reader.hasNext()) {
                    String id = reader.nextName();
                    if (reader.peek() == JsonToken.NUMBER) {
                        inner.put(id, parseNumberAsLong(reader.nextString()));
                    } else {
                        reader.skipValue();
                    }
                }
                reader.endObject();
                out.put(storeKey, inner);
            } else {
                reader.skipValue();
            }
        }
        reader.endObject();
        return out;
    }

    private void streamStoreArrayToBatches(
        JsonReader reader,
        String store,
        File sessionDir,
        int batchTargetBytes,
        JSObject batches,
        JSObject counts,
        JSArray indexOut
    ) throws IOException {
        boolean heavy = "assets".equals(store) || "media".equals(store);
        int maxItemsPerBatch = heavy ? 8 : 80;

        int batchIdx = 0;
        int totalCount = 0;
        int itemsInCurrentBatch = 0;
        CountingWriter cw = null;
        JsonWriter jw = null;

        reader.beginArray();
        try {
            while (reader.hasNext()) {
                if (jw == null) {
                    File batchFile = new File(sessionDir, store + "-" + batchIdx + ".json");
                    cw = new CountingWriter(new BufferedWriter(
                        new OutputStreamWriter(new FileOutputStream(batchFile), StandardCharsets.UTF_8),
                        IO_BUFFER_SIZE
                    ));
                    jw = new JsonWriter(cw);
                    jw.beginArray();
                    itemsInCurrentBatch = 0;
                }

                if (indexOut != null && reader.peek() == JsonToken.BEGIN_OBJECT) {
                    ItemMeta itemMeta = new ItemMeta();
                    copyStoreItemCaptureMeta(reader, jw, itemMeta);
                    if (itemMeta.id != null && !itemMeta.id.isEmpty()) {
                        JSObject entry = new JSObject();
                        entry.put("id", itemMeta.id);
                        entry.put("createdAt", itemMeta.createdAt);
                        entry.put("batch", batchIdx);
                        indexOut.put(entry);
                    }
                } else {
                    copyJsonValue(reader, jw);
                }

                totalCount++;
                itemsInCurrentBatch++;

                if (cw.charsWritten >= batchTargetBytes || itemsInCurrentBatch >= maxItemsPerBatch) {
                    jw.endArray();
                    jw.close();
                    jw = null;
                    cw = null;
                    batchIdx++;
                }
            }
            if (jw != null) {
                jw.endArray();
                jw.close();
                jw = null;
                cw = null;
                batchIdx++;
            }
        } finally {
            if (jw != null) {
                try {
                    jw.close();
                } catch (IOException ignored) {
                }
            }
        }
        reader.endArray();

        batches.put(store, batchIdx);
        counts.put(store, totalCount);
    }

    private void copyStoreItemCaptureMeta(JsonReader reader, JsonWriter writer, ItemMeta meta) throws IOException {
        if (reader.peek() != JsonToken.BEGIN_OBJECT) {
            copyJsonValue(reader, writer);
            return;
        }
        reader.beginObject();
        writer.beginObject();
        while (reader.hasNext()) {
            String name = reader.nextName();
            writer.name(name);
            JsonToken tok = reader.peek();
            if ("id".equals(name) && tok == JsonToken.STRING) {
                String id = reader.nextString();
                meta.id = id;
                writer.value(id);
            } else if ("createdAt".equals(name) && tok == JsonToken.NUMBER) {
                String raw = reader.nextString();
                meta.createdAt = parseNumberAsLong(raw);
                writeRawNumber(writer, raw);
            } else {
                copyJsonValue(reader, writer);
            }
        }
        reader.endObject();
        writer.endObject();
    }

    private void copyJsonValue(JsonReader reader, JsonWriter writer) throws IOException {
        JsonToken token = reader.peek();
        switch (token) {
            case BEGIN_OBJECT:
                reader.beginObject();
                writer.beginObject();
                while (reader.hasNext()) {
                    writer.name(reader.nextName());
                    copyJsonValue(reader, writer);
                }
                reader.endObject();
                writer.endObject();
                break;
            case BEGIN_ARRAY:
                reader.beginArray();
                writer.beginArray();
                while (reader.hasNext()) {
                    copyJsonValue(reader, writer);
                }
                reader.endArray();
                writer.endArray();
                break;
            case STRING:
                writer.value(reader.nextString());
                break;
            case NUMBER:
                writeRawNumber(writer, reader.nextString());
                break;
            case BOOLEAN:
                writer.value(reader.nextBoolean());
                break;
            case NULL:
                reader.nextNull();
                writer.nullValue();
                break;
            default:
                reader.skipValue();
                writer.nullValue();
                break;
        }
    }

    private static long parseNumberAsLong(String raw) {
        try {
            if (raw.indexOf('.') >= 0 || raw.indexOf('e') >= 0 || raw.indexOf('E') >= 0) {
                return (long) Double.parseDouble(raw);
            }
            return Long.parseLong(raw);
        } catch (NumberFormatException e) {
            return 0L;
        }
    }

    private static void writeRawNumber(JsonWriter writer, String raw) throws IOException {
        if (raw.indexOf('.') >= 0 || raw.indexOf('e') >= 0 || raw.indexOf('E') >= 0) {
            writer.value(Double.parseDouble(raw));
        } else {
            try {
                writer.value(Long.parseLong(raw));
            } catch (NumberFormatException e) {
                writer.value(Double.parseDouble(raw));
            }
        }
    }

    // ---------- File & SAF Utility Helpers ----------

    private OutputStream openSafOutputStream(Uri uri) throws IOException {
        try {
            OutputStream os = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (os != null) return os;
        } catch (IllegalArgumentException | UnsupportedOperationException | FileNotFoundException ignored) {
            // Some Android SAF providers only accept "w" instead of "wt"
        }
        return getContext().getContentResolver().openOutputStream(uri, "w");
    }

    private Cursor queryMetaCursor(Uri uri) {
        try {
            return getContext().getContentResolver().query(
                uri,
                new String[]{
                    OpenableColumns.DISPLAY_NAME,
                    OpenableColumns.SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                },
                null,
                null,
                null
            );
        } catch (Exception ignored) {
            return getContext().getContentResolver().query(uri, null, null, null, null);
        }
    }

    private long queryLastModified(Uri uri) {
        try (Cursor cursor = queryMetaCursor(uri)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                if (idx >= 0 && !cursor.isNull(idx)) {
                    return cursor.getLong(idx);
                }
            }
        } catch (Exception ignored) {
        }
        return 0L;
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

    private File getReadCacheRoot() {
        return new File(getContext().getCacheDir(), "mqb-sync-read");
    }

    private File getWriteCacheRoot() {
        return new File(getContext().getCacheDir(), "mqb-sync-write");
    }

    private void cleanupStaleTempDirs() {
        long cutoff = System.currentTimeMillis() - STALE_TEMP_TTL_MS;
        for (File root : new File[]{getReadCacheRoot(), getWriteCacheRoot()}) {
            File[] children = root.listFiles();
            if (children == null) continue;
            for (File child : children) {
                if (child.lastModified() < cutoff) {
                    deleteRecursively(child);
                }
            }
        }
    }

    private static void closeAndDeleteWriteSession(WriteSession session) {
        if (!session.closed) {
            session.closed = true;
            try {
                session.out.close();
            } catch (IOException ignored) {
            }
        }
        session.tempFile.delete();
    }

    private static void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        target.delete();
    }

    private static String readFileUtf8(File file) throws IOException {
        byte[] bytes = new byte[(int) file.length()];
        int offset = 0;
        try (InputStream in = new FileInputStream(file)) {
            while (offset < bytes.length) {
                int n = in.read(bytes, offset, bytes.length - offset);
                if (n == -1) break;
                offset += n;
            }
        }
        return new String(bytes, 0, offset, StandardCharsets.UTF_8);
    }

    private static boolean isSafeToken(String token) {
        if (token == null || token.isEmpty() || token.length() > 48) return false;
        for (int i = 0; i < token.length(); i++) {
            char c = token.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
            if (!ok) return false;
        }
        return true;
    }
}
