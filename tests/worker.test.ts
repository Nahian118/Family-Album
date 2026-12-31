import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { seal } from "../lib/drive";
import { work } from "../worker/video";

test("Worker checks original and uploads verified playback and poster before publishing", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test";
  process.env.DRIVE_KEY = randomBytes(32).toString("base64");
  const sample = execFileSync(require("ffmpeg-static"), [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:size=1920x1080",
    "-t",
    "0.5",
    "-c:v",
    "libx264",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  const hash = (input: Uint8Array) =>
    createHash("sha256").update(input).digest("hex");
  const job = {
    id: "video",
    drive_id: "d",
    family_id: "family",
    lease: "token",
    attempts: 1,
    original: "source",
    bytes: sample.length,
    fingerprint: hash(sample),
    folder: "album",
  };
  let copies = 0,
    poster = false,
    published = false;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname;
      const json = Response.json.bind(Response);
      if (path.endsWith("/claim_video")) return json(job);
      if (path.endsWith("/drives"))
        return json([{ id: "d", secret: seal("refresh", "d") }]);
      if (path.endsWith("/token")) return json({ access_token: "test" });
      if (path.endsWith("/files/source")) {
        if (new URL(input).searchParams.get("fields") === "appProperties")
          return json({ appProperties: { maxVideoSeconds: "60" } });
        return new Response(sample);
      }
      if (path.endsWith("/video_jobs")) return json({ id: "video" });
      if (path.endsWith("/generateIds"))
        return json({ ids: ["copy" + ++copies] });
      if (path.endsWith("/files"))
        return new Response(null, {
          headers: { location: "https://www.googleapis.com/part" },
        });
      if (path.endsWith("/part"))
        return json({
          id: "copy" + copies,
          sha256Checksum: hash(init.body as Uint8Array),
        });
      if (path.endsWith("thumb.webp")) {
        poster = true;
        return json({ Key: "thumb.webp" });
      }
      if (path.endsWith("/finish_video")) {
        const body = JSON.parse(String(init.body));
        assert.ok(poster && body.high_file === "copy1");
        assert.equal(copies, 1);
        assert.equal(body.low_file, null);
        assert.equal(body.lists.low, null);
        assert.ok(body.lists.high.includes("high.mp4"));
        published = true;
        return new Response(null, { status: 204 });
      }
      throw Error("Unexpected mock request " + path);
    },
  );
  await work();
  assert.ok(published);
});
