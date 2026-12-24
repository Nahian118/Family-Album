import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { manageShare, authorizeLink } from "../lib/share";
import { GET } from "../app/api/shared/route";

test("private album QR links scope the gallery and every image, and stop working after rotation or revocation", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-fixture";
  process.env.APP_URL = "https://album.example";
  const a = randomUUID(),
    b = randomUUID(),
    photo = randomUUID(),
    family = randomUUID();
  const files = new Map<string, Buffer>();
  const jpg = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: "#fff" },
  })
    .withMetadata()
    .jpeg()
    .toBuffer();
  const png = await sharp(jpg).resize(30).webp().toBuffer();
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string | URL | Request, options: RequestInit = {}) => {
      const req = new Request(input, options),
        url = new URL(req.url);
      assert.equal(url.hostname, "test.supabase.co");
      const path = url.pathname,
        params = url.searchParams;
      if (path.endsWith("/object/list/family-photos")) {
        const { prefix } = await req.json();
        return Response.json(
          [...files.keys()]
            .filter((k) => k.startsWith(prefix))
            .map((k) => ({ name: k.split("/").pop(), id: randomUUID() })),
        );
      }
      if (req.method === "DELETE") {
        const { prefixes } = await req.json();
        for (const name of prefixes) files.delete(name);
        return Response.json([]);
      }
      if (path.includes("/object/family-photos/") && req.method === "POST") {
        files.set(
          path.split("family-photos/")[1],
          Buffer.from(await req.arrayBuffer()),
        );
        return Response.json({ Key: path, Id: randomUUID() });
      }
      if (path.endsWith("/albums")) {
        assert.equal(params.get("id"), "eq." + a);
        return Response.json([{ id: a, title: "Reunion", family_id: family }]);
      }
      if (path.endsWith("/photos")) {
        assert.equal(params.get("album_id"), "eq." + a);
        assert.equal(params.get("family_id"), "eq." + family);
        if (params.has("id"))
          return Response.json(
            params.get("id") === "eq." + photo ? [{ id: photo }] : [],
          );
        return Response.json([
          {
            id: photo,
            caption: "Garden",
            created_at: "2026-10-01T00:00:00",
            private: "secret",
            uploader_id: "secret",
          },
        ]);
      }
      if (path.endsWith("/drives")) return Response.json([]);
      if (path.endsWith(photo + "/full.jpg"))
        return new Response(new Uint8Array(jpg));
      if (path.endsWith(photo + "/thumb.webp"))
        return new Response(new Uint8Array(png));
      throw Error("Unexpected request " + path);
    },
  );
  const open = (token: string, query = "") =>
    GET(
      new Request("https://album.example/api/shared" + query, {
        headers: { Authorization: "Bearer " + token },
      }),
    );
  assert.equal((await manageShare(a, "shareStatus")).url, null);
  const { url, qr } = await manageShare(a, "enableShare");
  assert.ok(url && qr?.startsWith("data:image/png;base64,"));
  const token = new URL(url).hash.slice(1);
  assert.equal(files.size, 1);
  assert.equal(await authorizeLink("Bearer " + token), a);
  assert.equal((await open(token.replace(a, b))).status, 404);
  assert.equal((await open(token.slice(0, -1))).status, 404);
  const response = await open(token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    title: "Reunion",
    photos: [{ id: photo, caption: "Garden", date: "2026-10-01" }],
  });
  const image = "?photo=" + photo;
  assert.equal((await open(token, image + "&original")).status, 404);
  assert.equal((await open(token, "?photo=" + randomUUID())).status, 404);
  assert.equal((await open(token, image + "&thumb")).status, 200);
  const full = await open(token, image);
  assert.equal(full.status, 200);
  const info = await sharp(Buffer.from(await full.arrayBuffer())).metadata();
  assert.equal(info.width, 1920);
  assert.equal(info.exif, undefined);
  const next = new URL((await manageShare(a, "replaceShare")).url!).hash.slice(
    1,
  );
  assert.notEqual(next, token);
  assert.equal((await open(token, image)).status, 404);
  assert.equal((await open(next)).status, 200);
  await manageShare(a, "revokeShare");
  assert.equal((await open(next)).status, 404);
  assert.equal((await open(next, image + "&thumb")).status, 404);
  assert.equal(files.size, 0);
});
