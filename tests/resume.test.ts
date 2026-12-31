import test from "node:test";
import assert from "node:assert/strict";
import { sendPart } from "../lib/resumable";
import { uploadVideo } from "../app/videoUpload";
import { inlineLimit } from "../lib/types";
import { createHash } from "node:crypto";
test("Drive offset probe and 308 acknowledgement", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    calls.push(new Headers(init.headers).get("content-range")!);
    return new Response(null, {
      status: 308,
      headers: { Range: "bytes=0-262143" },
    });
  });
  const url = "https://www.googleapis.com/upload/drive/v3/files";
  await sendPart(url, 300000, 0, new Uint8Array(262144));
  assert.equal((await sendPart(url, 300000, 0)).offset, 262144);
  assert.deepEqual(calls, ["bytes 0-262143/300000", "bytes */300000"]);
});
test("A resumed transfer sends only the unacknowledged tail of the matching file", async (t) => {
  const body = new Uint8Array(inlineLimit + 15);
  const file = new File([body], "reunion.mov", { type: "video/quicktime" });
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const form = init.body as FormData;
    requests++;
    if (requests === 1) {
      assert.equal(form.get("duration"), "60");
      assert.equal(
        form.get("fingerprint"),
        createHash("sha256").update(body).digest("hex"),
      );
      return Response.json({ id: "session" });
    }
    if (requests === 2) {
      assert.equal(form.has("part"), false);
      return Response.json({ offset: inlineLimit });
    }
    assert.equal(form.get("offset"), String(inlineLimit));
    assert.equal((form.get("part") as File).size, 15);
    return Response.json({ done: true });
  });
  await uploadVideo(
    file,
    new FormData(),
    "family",
    "album",
    () => {},
    async () => 60,
  );
  assert.equal(requests, 3);
});
test("A clip over one minute never starts an upload", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected request");
  });
  const file = new File(["sample"], "long.mp4", { type: "video/mp4" });
  await assert.rejects(
    uploadVideo(
      file,
      new FormData(),
      "family",
      "album",
      () => {},
      async () => 60.001,
    ),
    /long.mp4.*1 minute/,
  );
  assert.equal(fetch.mock.callCount(), 0);
});
