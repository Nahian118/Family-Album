import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { encodeVideo } from "../lib/video";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
async function processVideo(input: Buffer, _mime: string) {
  const dir = await mkdtemp(join(tmpdir(), "video-test-"));
  try {
    await writeFile(join(dir, "source"), input);
    const result = await encodeVideo(dir);
    assert.match(result.playlists.high, /#EXT-X-BYTERANGE/);
    const manifest = fragments(
      result.playlists.high,
      "high",
      "/api?photo=test",
    );
    assert.match(manifest, /piece=0-\d+/);
    assert.ok(
      !manifest.includes("BYTERANGE") && !manifest.includes("high.mp4"),
    );
    return { ...result, full: await readFile(join(dir, "high.mp4")) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
import { extension } from "../lib/types";
import sharp from "sharp";
import { Files } from "../lib/drive";
import { fragments, streamCopy } from "../lib/stream";

test("Mobile player byte probes and seeks preserve partial response headers", async (t) => {
  const files = new Files("private-token");
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.ok(url.endsWith("/copy?alt=media"));
    const range = new Headers(init.headers).get("range");
    assert.equal(range, "bytes=0-1");
    return new Response("ab", {
      status: 206,
      headers: {
        "Content-Length": "2",
        "Content-Range": "bytes 0-1/123",
        "X-Private": "secret",
      },
    });
  });
  const response = await streamCopy(
    files,
    "copy",
    "id",
    new Request("https://example.org/api?photo=id&view", {
      headers: { Range: "bytes=0-1" },
    }),
  );
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 0-1/123");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("x-private"), null);
  assert.equal(await response.text(), "ab");
});

const ffmpeg = require("ffmpeg-static");
for (const hdr of [false, true]) {
  test(
    hdr ? "10-bit HDR HEVC MP4 with audio" : "Portrait HEVC MOV with audio",
    async () => {
      const sample = execFileSync(ffmpeg, [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=180x320:rate=60",
        "-f",
        "lavfi",
        "-i",
        "anullsrc",
        "-t",
        "1",
        "-metadata",
        "creation_time=2025-05-01T12:00:00Z",
        "-metadata",
        "location=+12.3400+045.6700/",
        "-c:v",
        "libx265",
        "-x265-params",
        "log-level=error",
        "-tag:v",
        "hvc1",
        ...(hdr
          ? [
              "-pix_fmt",
              "yuv420p10le",
              "-color_primaries",
              "bt2020",
              "-color_trc",
              "smpte2084",
              "-colorspace",
              "bt2020nc",
            ]
          : []),
        "-c:a",
        "aac",
        "-movflags",
        "frag_keyframe+empty_moov",
        "-f",
        hdr ? "mp4" : "mov",
        "pipe:1",
      ]);
      const { full, thumb, taken_at } = await processVideo(
        sample,
        hdr ? "video/mp4" : "video/quicktime",
      );
      assert.equal(taken_at, "2025-05-01T12:00:00");
      assert.equal((await sharp(thumb).metadata()).format, "webp");
      assert.ok(full.includes("avc1") && full.includes("mp4a"));
      assert.ok(
        full.indexOf("moov") > 0 && full.indexOf("moov") < full.indexOf("mdat"),
      );
      assert.ok(!full.includes("+12.34"));
      execFileSync(
        ffmpeg,
        ["-v", "error", "-xerror", "-i", "pipe:0", "-f", "null", "-"],
        { input: full },
      );
    },
  );
}
test("UHD originals produce aligned 1080p and 720p playback copies", async () => {
  const dir = await mkdtemp(join(tmpdir(), "video-dual-"));
  try {
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=3840x2160:rate=24",
      "-t",
      "0.5",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-f",
      "mp4",
      join(dir, "source"),
    ]);
    const { playlists } = await encodeVideo(dir);
    assert.ok(playlists.low);
    assert.deepEqual(
      playlists.high.match(/#EXTINF:.+/g),
      playlists.low.match(/#EXTINF:.+/g),
    );
    for (const [level, dimensions] of [
      ["high", "1920x1080"],
      ["low", "1280x720"],
    ]) {
      const check = require("node:child_process").spawnSync(ffmpeg, [
        "-hide_banner",
        "-i",
        join(dir, level + ".mp4"),
        "-f",
        "null",
        "-",
      ]);
      assert.equal(check.status, 0);
      assert.ok(check.stderr.toString().includes(dimensions));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("New uploads accept one minute, reject longer clips and preserve legacy uploads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "video-limit-"));
  try {
    const generate = (duration: string) =>
      execFileSync(ffmpeg, [
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=blue:size=48x32:rate=10",
        "-t",
        duration,
        "-c:v",
        "libx264",
        "-f",
        "mp4",
        join(dir, "source"),
      ]);
    generate("60.1");
    await assert.rejects(encodeVideo(dir, 60), /1 minute/);
    const legacy = await encodeVideo(dir);
    assert.ok(legacy.playlists.high.includes("#EXTINF:0.100"));
    generate("60");
    const limited = join(dir, "limited");
    const { mkdir, rename } = await import("node:fs/promises");
    await mkdir(limited);
    await rename(join(dir, "source"), join(limited, "source"));
    assert.ok((await encodeVideo(limited, 60)).playlists.high);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("Invalid video and original extensions", async () => {
  assert.equal(extension("video/quicktime"), "mov");
  await assert.rejects(processVideo(Buffer.from("not a movie"), "video/mp4"));
});
