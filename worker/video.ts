import { loadEnvConfig } from "@next/env";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { service } from "../lib/service";
import { connectDrive, driveRow, type Files } from "../lib/drive";
import { sendPart, startSession } from "../lib/resumable";
import { encodeVideo, VideoDurationError } from "../lib/video";
import { videoSeconds } from "../lib/types";

async function upload(files: Files, dir: string, job: any, name: string) {
  const path = join(dir, name + ".mp4"),
    total = (await stat(path)).size;
  const session = await startSession(
    files,
    job.folder,
    job.id + " - " + name + ".mp4",
    "video/mp4",
    total,
  );
  const hash = createHash("sha256");
  let offset = 0;
  try {
    for await (const chunk of createReadStream(path, {
      highWaterMark: 8 * 1024 * 1024,
    })) {
      hash.update(chunk);
      const result = await sendPart(
        session.url,
        total,
        offset,
        new Uint8Array(chunk),
      );
      offset += chunk.length;
      if (result.offset !== offset) throw Error("Incomplete copy");
      if (
        offset === total &&
        result.file?.id === session.id &&
        result.file.sha256Checksum === hash.digest("hex")
      )
        return session.id;
    }
    throw Error("Invalid copy");
  } catch (e) {
    await files.trash(session.id).catch(() => {});
    throw e;
  }
}
export async function work() {
  const db = service();
  const { data: job } = await db
    .rpc("claim_video")
    .maybeSingle<any>()
    .throwOnError();
  if (!job) return false;
  const dir = await mkdtemp(join(tmpdir(), "album-"));
  const owned = () =>
    db
      .from("video_jobs")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", job.id)
      .eq("lease", job.lease);
  const heartbeat = setInterval(() => {
    void owned().then(
      () => {},
      () => {},
    );
  }, 60000);
  const copies: string[] = [];
  try {
    if (job.attempts > 3) throw Error("Retry limit");
    const row = await driveRow(job.family_id);
    if (row?.id !== job.drive_id) throw Error("Drive changed");
    const drive = await connectDrive(row);
    // Originals queued before the duration policy have no limit marker.
    const properties = await drive.videoProperties(job.original);
    const source = await drive.read(job.original);
    if (!source.body) throw Error("Missing original");
    const hash = createHash("sha256");
    await pipeline(
      Readable.fromWeb(
        source.body as import("node:stream/web").ReadableStream<Uint8Array>,
      ),
      async function* (input: AsyncIterable<Uint8Array>) {
        let size = 0;
        for await (const part of input) {
          size += part.length;
          if (size > job.bytes) throw Error("Size changed");
          hash.update(part);
          yield part;
        }
      },
      createWriteStream(join(dir, "source")),
    );
    if (hash.digest("hex") !== job.fingerprint) throw Error("Original changed");
    const output = await encodeVideo(
      dir,
      properties?.maxVideoSeconds ? videoSeconds : undefined,
    );
    const current = await driveRow(job.family_id);
    if (current?.id !== job.drive_id) throw Error("Drive changed");
    const files = await connectDrive(current);
    await owned().select("id").single().throwOnError();
    copies.push(await upload(files, dir, job, "high"));
    if (output.playlists.low) copies.push(await upload(files, dir, job, "low"));
    const thumb = await db.storage
      .from("family-photos")
      .upload(job.id + "/thumb.webp", output.thumb, {
        contentType: "image/webp",
        upsert: true,
      });
    if (thumb.error) throw thumb.error;
    await db
      .rpc("finish_video", {
        job: job.id,
        claim: job.lease,
        high_file: copies[0],
        low_file: copies[1] ?? null,
        lists: output.playlists,
        taken_at: output.taken_at,
      })
      .throwOnError();
    console.log("Published", job.id);
  } catch (e) {
    console.warn(
      "Video processing failed",
      job.id,
      job.attempts,
      e instanceof Error
        ? e.message.split("\n")[0].slice(0, 100)
        : "Storage error",
    );
    // Lock the lease before cleanup so a lost success response cannot trash a published file.
    const { data: retry } = await db
      .from("video_jobs")
      .update({
        state:
          job.attempts >= 3 || e instanceof VideoDurationError
            ? "failed"
            : "queued",
        lease: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", job.id)
      .eq("lease", job.lease)
      .select("id")
      .maybeSingle();
    if (retry && copies.length)
      await db
        .from("drive_trash")
        .upsert(copies.map((file_id) => ({ drive_id: job.drive_id, file_id })));
  } finally {
    clearInterval(heartbeat);
    await rm(dir, { recursive: true, force: true });
  }
  return true;
}
async function main() {
  if (process.argv.includes("--batch")) {
    const deadline = Number(process.env.VIDEO_DEADLINE);
    if (!Number.isFinite(deadline)) throw Error("Missing batch deadline");
    while (Date.now() < deadline && (await work())) {
      // Check time before claiming another upload.
    }
    return;
  }
  if (process.argv.includes("--once")) {
    await work();
    return;
  }
  let nextSweep = 0;
  for (;;) {
    try {
      if (Date.now() > nextSweep) {
        await service()
          .from("video_jobs")
          .delete()
          .eq("state", "uploading")
          .lt("updated_at", new Date(Date.now() - 7 * 86400000).toISOString())
          .throwOnError();
        nextSweep = Date.now() + 3600000;
      }
      if (await work()) continue;
    } catch {
      console.warn("Queue unavailable. Check worker configuration.");
    }
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
}
if (require.main === module) {
  loadEnvConfig(process.cwd());
  void main();
}
