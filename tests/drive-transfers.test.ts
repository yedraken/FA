import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  driveJournal,
  testDriveTransfers,
  uploadDriveJson,
  downloadDriveJson,
  listDriveSyncFiles,
} from "../src/lib/sync/googleDrive";
import { putOne, getOne, clearStores } from "../src/lib/db/qbankDb";
import { createHash } from "node:crypto";

function mockDrive() {
  const files = new Map<string, { name: string; data: Buffer }>();
  const ranges: string[] = [];
  let count = 0,
    name = "",
    bytes = Buffer.alloc(0),
    interrupt = true;
  const receipt = (id: string) => {
    const f = files.get(id)!;
    return {
      id,
      name: f.name,
      size: String(f.data.length),
      mimeType: "application/json",
      sha256Checksum: createHash("sha256").update(f.data).digest("hex"),
    };
  };
  const send = (id: string, name: string, data: Buffer) => {
    files.set(id, { name, data });
    return Response.json(receipt(id));
  };
  const fetcher = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input)),
      headers = new Headers(init.headers);
    assert.equal(url.origin, "https://www.googleapis.com");
    const id = url.pathname.split("/").at(-1)!;
    if (id === "session") {
      const range = headers.get("Content-Range")!;
      ranges.push(range);
      const resume = () =>
        new Response(null, {
          status: 308,
          headers: { Range: "bytes=0-" + (bytes.length - 1) },
        });
      if (range.startsWith("bytes */")) {
        assert.equal((init.body as Blob).size, 0);
        return resume();
      }
      const [, start, end, total] = range.match(/^bytes (\d+)-(\d+)\/(\d+)$/)!;
      assert.equal(+start, bytes.length);
      const body = Buffer.from(await (init.body as Blob).arrayBuffer());
      assert.equal(body.length, +end - +start + 1);
      if (interrupt) {
        interrupt = false;
        bytes = body.subarray(0, 262144);
        return new Response(null, { status: 503 });
      }
      bytes = Buffer.concat([bytes, body]);
      return bytes.length === +total
        ? send(String(++count), name, bytes)
        : resume();
    }
    assert.equal(headers.get("Authorization"), "Bearer test-token");
    if (url.searchParams.get("uploadType") === "resumable") {
      name = JSON.parse(init.body as string).name;
      return new Response(null, {
        headers: { Location: "https://www.googleapis.com/upload/session" },
      });
    }
    if (url.searchParams.get("uploadType") === "multipart") {
      const boundary = headers
        .get("content-type")
        ?.match(/^multipart\/related; boundary=(.+)$/)?.[1];
      assert(boundary);
      const raw = Buffer.from(await (init.body as Blob).arrayBuffer()).toString(
        "latin1",
      );
      const parts = raw.split("--" + boundary);
      assert.equal(parts[3], "--\r\n");
      const metadata = JSON.parse(parts[1].split("\r\n\r\n")[1]);
      const data = Buffer.from(
        parts[2].slice(parts[2].indexOf("\r\n\r\n") + 4, -2),
        "latin1",
      );
      if (init.method === "PATCH") {
        assert(files.has(id));
        return send(id, metadata.name, data);
      }
      assert.deepEqual(metadata.parents, ["folder"]);
      return send(String(++count), metadata.name, data);
    }
    if (init.method === "DELETE") {
      assert(files.get(id)?.name.startsWith("fa-transfer-test-"));
      files.delete(id);
      return new Response(null, { status: 204 });
    }
    if (url.searchParams.has("alt"))
      return new Response(new Blob([new Uint8Array(files.get(id)!.data)]));
    if (url.searchParams.get("q")?.includes("mimeType="))
      return Response.json({ files: [{ id: "folder" }] });
    const start = Number(url.searchParams.get("pageToken"));
    const page = [...files.keys()].slice(start, start + 1).map(receipt);
    return Response.json({
      files: page,
      nextPageToken: start + 1 < files.size ? String(start + 1) : undefined,
    });
  };
  return { files, ranges, fetcher };
}
test("Drive wire protocol handles patching, a lost chunk, range probes, pagination and two-device journal replay", async (t) => {
  const api = mockDrive();
  t.mock.method(globalThis, "fetch", api.fetcher);
  const data = { label: "Renal · α → β" };
  const file = await uploadDriveJson(
    "test-token",
    "folder",
    "example.json",
    data,
  );
  await uploadDriveJson("test-token", "folder", "example.json", data, file.id);
  assert.deepEqual(await downloadDriveJson("test-token", file.id), data);
  await testDriveTransfers("test-token", () => {});
  assert.equal(api.files.size, 1);
  assert.deepEqual(api.ranges, [
    "bytes 0-4194303/5242880",
    "bytes */5242880",
    "bytes 262144-4456447/5242880",
    "bytes 4456448-5242879/5242880",
  ]);
  let device = "dev_a";
  Object.assign(globalThis, {
    window: {
      localStorage: { getItem: () => device },
      dispatchEvent: () => true,
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const round = () => driveJournal("test-token", true, () => {});
  await putOne("assets", {
    id: "fig",
    dataUrl: "data:image/png;base64," + "x".repeat(1100000),
    height: 5,
    width: 5,
    createdAt: 1,
  });
  await round();
  assert.equal((await round()).bytes, 0);
  await putOne("sessions", {
    blockId: "b",
    startedAt: 1,
    mode: "tutor",
    status: "in_progress",
    currentIndex: 0,
    items: {},
  });
  assert((await round()).bytes < 2048);
  assert.equal(
    (await listDriveSyncFiles("test-token", "folder")).length,
    api.files.size,
  );
  device = "dev_b";
  await clearStores(["assets", "sessions"]);
  await round();
  assert.equal((await getOne("assets", "fig"))?.width, 5);
  assert.equal((await getOne("sessions", "b"))?.startedAt, 1);
});
test("expired Drive credentials prompt reconnect rather than silent retry", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 401 }),
  );
  await assert.rejects(
    uploadDriveJson("expired", "folder", "x", {}),
    /session expired/,
  );
});

test("Drive journal refuses altered remote data before writing anything", async (t) => {
  const api = mockDrive();
  api.files.set("corrupt", {
    name: "fa-part-" + "0".repeat(64) + ".json",
    data: Buffer.from("tampered"),
  });
  t.mock.method(globalThis, "fetch", api.fetcher);
  await assert.rejects(
    driveJournal("test-token", true, () => {}),
    /checksum/,
  );
  assert.equal(api.files.size, 1);
});
test("refuse oversized fallback when Drive does not expose a resumable session", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 200 }),
  );
  await assert.rejects(
    uploadDriveJson(
      "test-token",
      "folder",
      "large.json",
      "x".repeat(5 * 1024 * 1024),
    ),
    /resumable upload URL/,
  );
});
