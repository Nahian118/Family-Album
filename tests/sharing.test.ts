import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { manageShare, authorizeLink } from "../lib/share";
import { GET as cover } from "../app/album/[code]/cover.jpg/route";
import { generateMetadata } from "../app/album/[code]/page";
import { unseal } from "../lib/drive";
import { GET } from "../app/api/shared/route";

test("private album QR links scope the gallery and every image, and stop working after rotation or revocation", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-fixture";
  process.env.APP_URL = "https://album.example";
  const a = randomUUID(),
    b = randomUUID(),
    photo = randomUUID(),
    family = randomUUID();
  process.env.DRIVE_KEY = Buffer.alloc(32, 3).toString("base64");
  let screen: Uint8Array | undefined,
    fullReads = 0,
    previewWrites = 0;
  const files = new Map<string, any>();
  let cutoff = "",
    rotation = 0;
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
      if (path.endsWith("/consume_budget")) return Response.json(true);
      if (path.endsWith("/album_links")) {
        if (req.method === "POST") {
          const row = await req.json();
          files.set(row.album_id, row);
          return Response.json(row);
        }
        const id = params.get("album_id")?.slice(3);
        if (req.method === "DELETE") files.delete(id!);
        const prefix = params.get("token")?.slice(5, -1).replaceAll("\\_", "_");
        const row = prefix
          ? [...files.values()].find((f) => f.token.startsWith(prefix))
          : files.get(id!);
        return Response.json(
          row
            ? [
                {
                  ...row,
                  ...(params.get("select")?.includes("albums!")
                    ? {
                        albums: {
                          title: "Reunion",
                          family_id: family,
                          memory: "An evening by the river",
                        },
                      }
                    : {}),
                },
              ]
            : [],
        );
      }
      if (path.endsWith("/photos")) {
        cutoff = params.get("album_added_at") || "";
        if (
          !params.has("album_id") &&
          params.get("id") === "eq." + photo &&
          params.get("family_id") === "eq." + family &&
          params.get("select") === "id"
        )
          return Response.json([{ id: photo }]);
        assert.equal(params.get("album_id"), "eq." + a);
        assert.equal(params.get("family_id"), "eq." + family);
        if (params.has("id"))
          return Response.json(
            params.get("id") === "eq." + photo ? [{ id: photo, rotation }] : [],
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
      if (path.endsWith(photo + "/view.jpg")) {
        if (req.method !== "GET") previewWrites++;
        return screen
          ? new Response(new Uint8Array(screen))
          : Response.json({ error: "missing" }, { status: 404 });
      }
      if (path.endsWith(photo + "/full.jpg")) {
        fullReads++;
        return new Response(new Uint8Array(jpg));
      }
      if (path.endsWith(photo + "/thumb.webp"))
        return new Response(new Uint8Array(png));
      throw Error("Unexpected request " + path);
    },
  );
  const open = (
    token: string,
    query = "",
    headers: Record<string, string> = {},
  ) =>
    GET(
      new Request("https://album.example/api/shared" + query, {
        headers: { ...headers, Authorization: "Bearer " + token },
      }),
    );
  assert.equal((await manageShare(a, "shareStatus")).url, null);
  const { url, qr } = await manageShare(a, "enableShare");
  assert.ok(url && qr?.startsWith("data:image/png;base64,"));
  function credential(link: string) {
    const u = new URL(link);
    assert.match(u.pathname, /^\/album\/[a-zA-Z0-9_-]{16}$/);
    assert.match(u.hash, /^#[A-Za-z0-9_-]{22}$/);
    return u.pathname.split("/")[2] + "." + u.hash.slice(1);
  }
  const token = credential(url);
  const context = (token: string) => ({
    params: Promise.resolve({ code: token.split(".")[0] }),
  });
  const card = (token: string) =>
    cover(new Request("https://album.example"), context(token));
  const old = a + "." + unseal(files.get(a).token, "link:" + a);
  assert.equal((await open(old)).status, 200);
  const meta = await generateMetadata(context(token));
  assert.equal(meta.openGraph?.title, "Reunion · MemoryLane");
  assert.ok(!JSON.stringify(meta).includes(token.split(".")[1]));
  assert.ok(!JSON.stringify(meta).includes("An evening by the river"));
  const preview = await card(token);
  assert.equal(preview.status, 200);
  assert.equal(
    (await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width,
    1200,
  );
  assert.equal(fullReads, 0);
  assert.equal(cutoff, "lte." + files.get(a).created_at);
  assert.equal(files.size, 1);
  assert.equal((await authorizeLink("Bearer " + token))?.album_id, a);
  assert.equal((await open(b.slice(0, 16) + token.slice(16))).status, 404);
  assert.equal((await open(token.slice(0, -1))).status, 404);
  const response = await open(token);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    title: "Reunion",
    memory: "An evening by the river",
    total: 1,
    downloads: false,
    photos: [
      { id: photo, caption: "Garden", date: "2026-10-01", uploaded: true },
    ],
  });
  assert.equal(cutoff, "lte." + files.get(a).created_at);
  const image = "?photo=" + photo;
  assert.equal((await open(token, image + "&original")).status, 404);
  assert.equal((await open(token, "?photo=" + randomUUID())).status, 404);
  assert.equal((await open(token, image + "&thumb")).status, 200);
  const full = await open(token, image);
  assert.equal(full.status, 200);
  const info = await sharp(Buffer.from(await full.arrayBuffer())).metadata();
  assert.equal(info.width, 1920);
  assert.equal(info.exif, undefined);
  assert.equal(previewWrites, 0);
  // Older screen copies remain readable until their owner moves them.
  screen = new Uint8Array(await sharp(jpg).resize(1920).jpeg().toBuffer());
  assert.equal((await open(token, image)).status, 200);
  assert.equal(fullReads, 1);
  rotation = 90;
  const rotated = await sharp(
    Buffer.from(await (await open(token, image)).arrayBuffer()),
  ).metadata();
  assert.equal(rotated.height, info.width);
  assert.equal(rotated.width, info.height);
  rotation = 0;
  assert.equal((await open(token, image + "&download")).status, 404);
  assert.equal(cutoff, "lte." + files.get(a).created_at);
  const next = credential((await manageShare(a, "replaceShare")).url!);
  assert.equal((await card(token)).status, 404);
  assert.equal((await open(old)).status, 404);
  assert.notEqual(next, token);
  assert.equal((await open(token, image)).status, 404);
  assert.equal((await open(next)).status, 200);
  await manageShare(a, "revokeShare");
  assert.equal((await open(next)).status, 404);
  assert.equal((await open(next, image + "&thumb")).status, 404);
  assert.equal(files.size, 0);
  const locked = await manageShare(a, "enableShare", {
    expires: "never",
    password: "a-long-test",
    future: true,
    downloads: true,
  });
  const code = credential(locked.url!);
  assert.ok(
    !JSON.stringify(await generateMetadata(context(code))).includes("Reunion"),
  );
  cutoff = "untouched";
  assert.equal((await card(code)).status, 200);
  assert.equal(cutoff, "untouched");
  assert.equal((await open(code)).status, 401);
  assert.equal(
    (await open(code, image, { "x-album-password": "wrong-password" })).status,
    401,
  );
  const result = await (
    await open(code, "", { "x-album-password": "a-long-test" })
  ).json();
  assert.ok(result.session);
  const proof = { "x-album-session": result.session };
  assert.equal((await open(code, image + "&download", proof)).status, 200);
  assert.equal(cutoff, "");
  files.get(a).expires_at = "2001-01-01";
  assert.equal((await card(code)).status, 404);
  assert.equal((await open(code, image + "&thumb", proof)).status, 404);
  assert.equal((await manageShare(a, "shareStatus")).url, null);
});
