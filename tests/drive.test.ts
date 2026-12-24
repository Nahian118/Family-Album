import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { Files, seal, unseal } from "../lib/drive";

test("Drive credential isolation", () => {
  process.env.DRIVE_KEY = randomBytes(32).toString("base64");
  const value = seal("refresh-example", "drive-a");
  assert.equal(unseal(value, "drive-a"), "refresh-example");
  assert.throws(() => unseal(value, "drive-b"));
});

test("Drive API adapter enforces private folders and verifies uploaded bytes", async (t) => {
  const files = new Files("mock");
  const photo = Buffer.alloc(5_500_000, 3);
  let trash = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url);
    assert.equal(path.hostname, "www.googleapis.com");
    if (path.searchParams.get("uploadType") === "resumable") {
      return new Response(null, {
        headers: { location: "https://www.googleapis.com/session" },
      });
    }
    if (path.pathname === "/session") {
      assert.deepEqual(Buffer.from(init.body as Uint8Array), photo);
      return Response.json({
        id: "large",
        md5Checksum: createHash("md5").update(photo).digest("hex"),
      });
    }
    if (path.searchParams.get("uploadType") === "multipart") {
      const body = Buffer.from(init.body as Uint8Array);
      assert.ok(body.includes("nice photo"));
      return Response.json({ id: "small", md5Checksum: "wrong" });
    }
    if (init.method === "PATCH") {
      trash = JSON.parse(String(init.body)).trashed;
      return Response.json({});
    }
    return Response.json({
      ownedByMe: true,
      shared: true,
      mimeType: "application/vnd.google-apps.folder",
    });
  });
  await assert.rejects(files.check("shared"));
  assert.equal(
    await files.upload("root", "large.jpg", "image/jpeg", photo),
    "large",
  );
  await assert.rejects(
    files.upload("root", "small.jpg", "image/jpeg", Buffer.from("nice photo")),
  );
  assert.ok(trash);
});
