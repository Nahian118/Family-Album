import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { seal } from "../lib/drive";
import { cameraStamp, parseInfo, photoInfo } from "../lib/photoInfo";
import { loadPhotoInfo, infoMetadata } from "../lib/photoInfoStore";

test("Camera values keep local time, reject invalid dates and preserve zero coordinates", () => {
  assert.equal(cameraStamp("2025:02:29 14:03:21"), null);
  assert.equal(cameraStamp("2024:02:29 14:03:21"), "2024-02-29T14:03:21");
  const info = photoInfo({
    latitude: 0,
    longitude: 0,
    make: "Apple",
    model: "Apple Camera",
  });
  assert.equal(info.camera, "Apple Camera");
  assert.equal(info.location, "0.000000, 0.000000");
  assert.equal(parseInfo({ ...info, time: "24:01" }), null);
  assert.equal(parseInfo({ ...info, location: "a".repeat(161) }), null);
  assert.equal(photoInfo({ latitude: 94, longitude: 0 }).location, "");
});

test("Existing photos use Drive fields until an editor saves or clears details", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test";
  process.env.DRIVE_KEY = randomBytes(32).toString("base64");
  let metadata = {},
    lookups = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const path = url.pathname;
    if (path.endsWith("/thumb.webp")) return Response.json({ metadata });
    if (path.endsWith("/drives"))
      return Response.json([{ id: "d", secret: seal("refresh", "d") }]);
    if (path.endsWith("/drive_files"))
      return Response.json([{ original: "original" }]);
    if (path.endsWith("/token"))
      return Response.json({ access_token: "token" });
    if (path.endsWith("/files/original")) {
      assert.ok(
        url.searchParams.get("fields")?.startsWith("imageMediaMetadata("),
      );
      assert.equal(url.searchParams.has("alt"), false);
      lookups++;
      return Response.json({
        imageMediaMetadata: {
          width: 800,
          height: 600,
          cameraMake: "Apple",
          cameraModel: "iPhone 15",
          location: { latitude: 23.5, longitude: 90.25 },
        },
      });
    }
    throw Error("Unexpected request");
  });
  const info = await loadPhotoInfo("family", "photo", "2024-07-13T17:12:44");
  assert.deepEqual(info, {
    location: "23.500000, 90.250000",
    camera: "Apple iPhone 15",
    resolution: "800 × 600",
    time: "17:12:44",
  });
  const edited = { ...info, time: "", camera: "", location: "ঢাকা" };
  metadata = infoMetadata(edited);
  assert.deepEqual(
    await loadPhotoInfo("family", "photo", "2024-07-13T17:12:44"),
    edited,
  );
  assert.equal(lookups, 1);
});
