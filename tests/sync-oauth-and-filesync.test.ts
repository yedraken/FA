import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

import { BACKUP_APP_ID, BACKUP_VERSION, type StudySnapshot } from "../src/lib/sync/backup";
import {
  buildSyncEnvelope,
  computeFileSyncMerge,
  computeSyncChecksum,
  extractIdBaseline,
  parseSyncFileText,
} from "../src/lib/sync/fileSync";
import { detectOAuthEnvironment } from "../src/lib/sync/googleDrive";

const require = createRequire(import.meta.url);
const googleOAuth = require("../electron/googleOAuth.cjs");
const fileSyncBridge = require("../electron/fileSyncBridge.cjs");

function emptySnapshot(overrides: Partial<StudySnapshot> = {}): StudySnapshot {
  return {
    app: BACKUP_APP_ID,
    version: BACKUP_VERSION,
    exportedAt: 1_700_000_000_000,
    includesMedia: true,
    blocks: [],
    questions: [],
    sessions: [],
    sources: [],
    cards: [],
    reviewLogs: [],
    notes: [],
    flashcards: [],
    tutorThreads: [],
    assets: [],
    media: [],
    wardEncounters: [],
    ddxSchemas: [],
    clinicalChains: [],
    pdfManifest: [],
    ...overrides,
  };
}

describe("Google Desktop OAuth 2.0 Loopback + PKCE", () => {
  it("detects OAuth environments accurately (web, Android WebView, unsupported app://)", () => {
    assert.equal(detectOAuthEnvironment({ location: { protocol: "https:" }, navigator: { userAgent: "Mozilla/5.0 Chrome/130" } }), "web_browser");
    assert.equal(
      detectOAuthEnvironment({
        location: { protocol: "https:" },
        navigator: { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36" },
      }),
      "android_webview",
    );
    assert.equal(
      detectOAuthEnvironment({
        location: { protocol: "https:" },
        Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
      }),
      "android_webview",
    );
    assert.equal(detectOAuthEnvironment({ location: { protocol: "app:" } }), "unsupported_origin");
  });

  it("completes full loopback 127.0.0.1 + PKCE S256 authorization code exchange", async () => {
    let capturedAuthUrl = "";
    let tokenBody = "";

    const fakeFetch = async (_url: string, init?: { body?: string }) => {
      tokenBody = String(init?.body ?? "");
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: "ya29.test_access_token",
            refresh_token: "1//test_refresh_token",
            expires_in: 3600,
          }),
      };
    };

    const result = await googleOAuth.startDesktopOAuth(
      {
        clientId: "12345.apps.googleusercontent.com",
        clientSecret: "GOCSPX-secret123",
      },
      {
        fetch: fakeFetch,
        openExternal: async (authUrl: string) => {
          capturedAuthUrl = authUrl;
          const u = new URL(authUrl);
          const redirectUri = u.searchParams.get("redirect_uri")!;
          const state = u.searchParams.get("state")!;
          assert.match(redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/);
          assert.equal(u.searchParams.get("code_challenge_method"), "S256");
          assert.equal(u.searchParams.get("response_type"), "code");

          // Simulate Google redirecting system browser back to loopback server
          const cbRes = await fetch(`${redirectUri}?code=test_auth_code_99&state=${encodeURIComponent(state)}`);
          assert.equal(cbRes.status, 200);
          const html = await cbRes.text();
          assert.ok(html.includes("Signed in to Medical Question Bank"));
        },
      },
    );

    assert.ok(capturedAuthUrl.startsWith("https://accounts.google.com/o/oauth2/v2/auth?"));
    assert.equal(result.accessToken, "ya29.test_access_token");
    assert.equal(result.refreshToken, "1//test_refresh_token");
    assert.ok(tokenBody.includes("code=test_auth_code_99"));
    assert.ok(tokenBody.includes("client_secret=GOCSPX-secret123"));
    assert.ok(tokenBody.includes("code_verifier="));
  });

  it("refreshes access token via refreshDesktopToken", async () => {
    const res = await googleOAuth.refreshDesktopToken(
      {
        clientId: "12345.apps.googleusercontent.com",
        clientSecret: "GOCSPX-secret123",
        refreshToken: "1//saved_rt",
      },
      {
        fetch: async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ access_token: "ya29.refreshed", expires_in: 3600 }),
        }),
      },
    );
    assert.equal(res.accessToken, "ya29.refreshed");
    assert.equal(res.refreshToken, "1//saved_rt");
  });
});

describe("Simple File / Folder Sync Engine & Electron Atomic Bridge", () => {
  it("skips rewriting when checksum matches remote and no changes occurred", () => {
    const snap = emptySnapshot({
      notes: [{ id: "n1", title: "DKA", text: "Anion gap", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 200 }],
    });
    const remote = buildSyncEnvelope(snap, {}, { savedAt: 500, deviceId: "dev_a" });
    const baseline = extractIdBaseline(snap);

    const res = computeFileSyncMerge({
      local: { ...snap, exportedAt: 999999 },
      remote,
      baseline,
      includeMedia: true,
      now: 1000,
    });
    assert.equal(res.needsLocalWrite, false);
    assert.equal(res.needsFileWrite, false);
    assert.equal(res.summary.skippedUnchanged, true);
    assert.equal(computeSyncChecksum(snap, {}), remote.checksum);
  });

  it("propagates deletions via tombstones while allowing newer edits on another device to survive", () => {
    const n1 = { id: "n1", title: "Delete me", text: "Old", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 200 };
    const n2Old = { id: "n2", title: "Edited remotely", text: "v1", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 200 };
    const n2Newer = { id: "n2", title: "Edited remotely", text: "v2 edited after delete", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 5000 };

    // Previous synced state had both n1 and n2
    const baseline = extractIdBaseline(emptySnapshot({ notes: [n1, n2Old] }));
    // Local device deleted BOTH n1 and n2 at t=1000
    const local = emptySnapshot({ notes: [] });
    // Remote device still has n1 (old, updatedAt=200) and edited n2 at t=5000
    const remote = buildSyncEnvelope(emptySnapshot({ notes: [n1, n2Newer] }), {}, { savedAt: 5000 });

    const res = computeFileSyncMerge({
      local,
      remote,
      baseline,
      includeMedia: true,
      now: 1000,
    });

    // n1 tombstone (1000 > 200) deletes n1; n2 newer edit (5000 > 1000) survives!
    assert.deepEqual(
      res.mergedForLocal.notes.map((n) => n.id),
      ["n2"],
    );
    assert.equal(res.mergedForLocal.notes[0].text, "v2 edited after delete");
    assert.equal(res.envelopeToWrite.tombstones.notes?.["n1"], 1000);
  });

  it("folds cloud conflicted copies cleanly in a single atomic merge round", () => {
    const local = emptySnapshot({
      notes: [{ id: "n_local", title: "Local", text: "From laptop", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 100 }],
    });
    const primary = buildSyncEnvelope(
      emptySnapshot({
        notes: [{ id: "n_primary", title: "Primary", text: "From desktop", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 100 }],
      }),
    );
    const conflict = buildSyncEnvelope(
      emptySnapshot({
        notes: [{ id: "n_conflict", title: "Conflict", text: "From phone", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 100 }],
      }),
    );

    const res = computeFileSyncMerge({
      local,
      remote: primary,
      conflicts: [conflict],
      baseline: null,
      includeMedia: true,
    });

    assert.equal(res.summary.conflictsFolded, 1);
    assert.equal(res.needsFileWrite, true);
    assert.deepEqual(
      res.mergedForLocal.notes.map((n) => n.id).sort(),
      ["n_conflict", "n_local", "n_primary"],
    );
  });

  it("parses legacy plain MQB StudySnapshot JSON backups as sync envelopes", () => {
    const legacy = emptySnapshot({
      notes: [{ id: "n_legacy", title: "Legacy", text: "Hello", tags: [], flashcardIds: [], source: "user" as const, starred: false, createdAt: 100, updatedAt: 100 }],
    });
    const parsed = parseSyncFileText(JSON.stringify(legacy));
    assert.equal(parsed.format, "mqb-sync-v1");
    assert.equal(parsed.snapshot.notes.length, 1);
  });

  it("detects cloud conflict filenames and performs atomic folder write + conflict cleanup on disk", async () => {
    assert.equal(fileSyncBridge.isConflictFilename("mqb-sync.mqb.json", "mqb-sync.mqb.json"), false);
    assert.equal(fileSyncBridge.isConflictFilename("mqb-sync (John's conflicted copy 2026-12-07).mqb.json", "mqb-sync.mqb.json"), true);
    assert.equal(fileSyncBridge.isConflictFilename("mqb-sync.sync-conflict-20261207-120000-ABCD.mqb.json", "mqb-sync.mqb.json"), true);
    assert.equal(fileSyncBridge.isConflictFilename("mqb-sync (1).mqb.json", "mqb-sync.mqb.json"), true);
    assert.equal(fileSyncBridge.isConflictFilename("mqb-sync - Copy.mqb.json", "mqb-sync.mqb.json"), true);
    assert.equal(fileSyncBridge.isConflictFilename("unrelated.json", "mqb-sync.mqb.json"), false);

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "mqb-sync-test-"));
    try {
      const target = { mode: "folder", targetPath: tmpDir };
      const conflictFile = "mqb-sync (Phone conflicted copy 2026-12-07).mqb.json";
      await fs.promises.writeFile(
        path.join(tmpDir, conflictFile),
        JSON.stringify(buildSyncEnvelope(emptySnapshot())),
        "utf8",
      );

      // Atomic write primary file and clean resolved conflict copy
      const wr = await fileSyncBridge.writeSyncTargetAtomic({
        ...target,
        text: JSON.stringify(buildSyncEnvelope(emptySnapshot())),
        resolvedConflictNames: [conflictFile],
      });
      assert.equal(wr.cleanedConflicts.length, 1);
      assert.equal(fs.existsSync(path.join(tmpDir, conflictFile)), false);

      const st = await fileSyncBridge.statSyncTarget(target);
      assert.equal(st.exists, true);
      assert.equal(st.conflictFiles.length, 0);

      const rd = await fileSyncBridge.readSyncTarget(target);
      assert.equal(rd.exists, true);
      assert.ok(rd.text && rd.text.includes("mqb-sync-v1"));
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
