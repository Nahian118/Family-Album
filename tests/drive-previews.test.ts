import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { Files, seal } from "../lib/drive";
import { preview, movePreviews, screenCopy } from "../lib/preview";

test("New photo uploads keep three distinct Drive copies and clean up on a failed preview", async (t) => {
  const files = new Files("test");
  const uploaded: Buffer[] = [],
    trash: string[] = [];
  const original = Buffer.from("camera"),
    shared = Buffer.from("stripped"),
    screen = Buffer.from("small");
  t.mock.method(files, "albumFolder", async () => "album");
  t.mock.method(
    files,
    "upload",
    async (parent: string, name: string, type: string, bytes: Buffer) => {
      assert.equal(parent, "album");
      uploaded.push(bytes);
      if (uploaded.length === 6) throw Error("Drive full");
      return "file" + uploaded.length;
    },
  );
  t.mock.method(files, "trash", async (id: string) => {
    trash.push(id);
  });
  const upload = () =>
    files.pair(
      { root: "root" } as any,
      { id: "id", title: "Day" },
      "photo",
      "2026-05-01",
      original,
      "image/jpeg",
      shared,
      screen,
    );
  assert.deepEqual(await upload(), {
    original: "file1",
    shared_copy: "file2",
    low_copy: "file3",
    mime: "image/jpeg",
  });
  assert.deepEqual(uploaded, [original, shared, screen]);
  await assert.rejects(upload(), /Drive full/);
  assert.deepEqual(trash, ["file4", "file5"]);
});

test("Moving a preview verifies the bytes and active mapping before removing only view.jpg, and is safe to repeat", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test";
  process.env.DRIVE_KEY = Buffer.alloc(32, 8).toString("base64");
  const row = {
    id: "drive",
    family_id: "family",
    account: "owner",
    manager: "owner",
    secret: seal("refresh", "drive"),
    active: true,
    root: "root",
    folder: "album",
    backed_up: null,
  };
  const ref = {
    photo_id: "item",
    shared_copy: "stripped",
    low_copy: null as string | null,
  };
  const full = await sharp({
    create: { width: 2300, height: 900, channels: 3, background: "blue" },
  })
    .jpeg()
    .toBuffer();
  const screen = await screenCopy(full);
  const discarded: string[] = [];
  t.mock.method(Files.prototype, "trash", async (id: string) => {
    discarded.push(id);
  });
  let legacy = true,
    corrupt = true,
    active = false,
    uploads = 0,
    reads = 0,
    storageCalls = 0;
  const deletes: string[] = [];
  t.mock.method(Files.prototype, "check", async () => ({}));
  t.mock.method(Files.prototype, "mediaFolder", async (id: string) => {
    assert.equal(id, "stripped");
    return "album";
  });
  t.mock.method(
    Files.prototype,
    "upload",
    async (folder: string, _name: string, type: string, bytes: Buffer) => {
      assert.equal(folder, "album");
      assert.equal(type, "image/jpeg");
      assert.deepEqual(bytes, screen);
      uploads++;
      return "screen";
    },
  );
  t.mock.method(Files.prototype, "read", async (id: string) => {
    reads++;
    if (id === "stripped") return new Response(new Uint8Array(full));
    assert.equal(id, "screen");
    return new Response(corrupt ? "damaged" : new Uint8Array(screen));
  });
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      const req = new Request(input, init),
        url = new URL(req.url),
        path = url.pathname,
        q = url.searchParams;
      if (url.hostname === "oauth2.googleapis.com")
        return Response.json({ access_token: "test" });
      assert.equal(url.hostname, "test.supabase.co");
      if (path.endsWith("/drives")) return Response.json([row]);
      if (path.endsWith("/drive_files")) {
        assert.equal(q.get("drive_id"), "eq.drive");
        if (req.method === "PATCH") {
          assert.equal(q.get("low_copy"), "is.null");
          ref.low_copy = (await req.json()).low_copy;
          return Response.json([ref]);
        }
        if (q.has("drives.active")) {
          assert.equal(q.get("drives.active"), "eq.true");
          assert.equal(q.get("drives.family_id"), "eq.family");
          assert.equal(q.get("low_copy"), "eq.screen");
          return active
            ? Response.json(ref)
            : new Response(null, { status: 406 });
        }
        assert.equal(q.get("mime"), "like.image/%");
        return Response.json([ref]);
      }
      storageCalls++;
      if (path.endsWith("/list/family-photos")) {
        assert.equal((await req.json()).prefix, "item");
        return Response.json(legacy ? [{ name: "view.jpg" }] : []);
      }
      if (path.endsWith("item/view.jpg") && legacy)
        return new Response(new Uint8Array(screen));
      if (req.method === "DELETE") {
        const { prefixes } = await req.json();
        deletes.push(...prefixes);
        legacy = false;
        return Response.json([{ name: "item/view.jpg" }]);
      }
      return new Response(null, { status: 404 });
    },
  );
  assert.equal((await movePreviews(row, "")).failed, 1);
  assert.equal(uploads, 1);
  assert.deepEqual(deletes, []);
  assert.deepEqual(discarded, ["screen"]);
  assert.equal(ref.low_copy, null);
  corrupt = false;
  assert.equal((await movePreviews(row, "")).failed, 1);
  assert.deepEqual(deletes, []);
  active = true;
  assert.deepEqual(await movePreviews(row, ""), {
    checked: 1,
    after: "",
    freed: screen.length,
    failed: 0,
  });
  assert.deepEqual(deletes, ["item/view.jpg"]);
  assert.equal((await movePreviews(row, "")).freed, 0);
  assert.equal(uploads, 2);
  const before = storageCalls;
  const image = await preview("family", "item");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), screen);
  assert.equal(storageCalls, before);
  assert.equal(reads, 4);
  assert.deepEqual(deletes, ["item/view.jpg"]);
});
