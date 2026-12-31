import { access } from "../../../lib/access";
import { service, session } from "../../../lib/server";
import { connectDrive, driveRow, seal, unseal } from "../../../lib/drive";
import { startSession, sendPart } from "../../../lib/resumable";
import { albumChain } from "../../../lib/albums";
import { list } from "../../../lib/archive";
import { uuid } from "../../../lib/share";
import { validDay } from "../../../lib/memory";
import {
  videoTypes,
  videoLimit,
  videoSeconds,
  videoLengthError,
  inlineLimit,
  extension,
} from "../../../lib/types";
import { budget } from "../../../lib/budget";
import { scheduleVideos } from "../../../lib/videoSandbox";

export const maxDuration = 120;
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const fail = (error: string, status = 400) => json({ error }, status);
export async function POST(req: Request) {
  try {
    if (req.headers.get("origin") !== process.env.APP_URL)
      return fail("Invalid origin", 403);
    const db = await session(),
      me = await access(db);
    if (!me) return fail("Sign in again.", 401);
    if (Number(req.headers.get("content-length")) > inlineLimit + 100000)
      return fail("Chunk too large");
    const form = await req.formData();
    const field = (key: string) => String(form.get(key) || "").trim();
    const album = field("album"),
      space = field("family"),
      action = field("action");
    if (!uuid.test(album) || !uuid.test(space)) return fail("Choose an album.");
    const { data: allowed } = await db
      .from("albums")
      .select("id")
      .eq("family_id", space)
      .eq("id", album)
      .maybeSingle();
    if (!allowed) return fail("Album access required.", 403);
    const admin = service();
    const jobs = () =>
      admin
        .from("video_jobs")
        .select("*")
        .eq("person", me.id)
        .eq("album_id", album)
        .eq("family_id", space);
    if (action === "status") {
      const { data } = await admin
        .from("video_jobs")
        .select("id,state,caption")
        .eq("person", me.id)
        .eq("family_id", space)
        .eq("album_id", album)
        .neq("state", "uploading")
        .throwOnError();
      if (data.length && data.some((job) => job.state !== "failed"))
        scheduleVideos();
      return json(data);
    }
    const row = await driveRow(space);
    if (!row?.secret) return fail("Reconnect Drive.", 403);
    if (action === "begin") {
      const duration = field("duration");
      if (
        duration !== "unknown" &&
        !(Number(duration) > 0 && Number(duration) <= videoSeconds)
      )
        return fail(videoLengthError);
      const bytes = Number(field("size")),
        fingerprint = field("fingerprint"),
        mime = field("type"),
        caption = field("caption"),
        memory_date = field("memory_date") || null;
      if (
        !Number.isSafeInteger(bytes) ||
        bytes <= 0 ||
        bytes > videoLimit ||
        !Object.hasOwn(videoTypes, mime) ||
        caption.length > 500 ||
        (memory_date && !validDay(memory_date)) ||
        !/^[0-9a-f]{64}$/.test(fingerprint)
      )
        return fail("Invalid video details.");
      if (!(await budget("video:" + me.id, 100)))
        return fail("Too many uploads.", 429);
      const { data: prior } = await jobs()
        .eq("drive_id", row.id)
        .eq("fingerprint", fingerprint)
        .maybeSingle()
        .throwOnError();
      if (prior) {
        if (prior.state === "failed" || prior.state === "uploading") {
          await admin
            .from("video_jobs")
            .update({
              caption,
              memory_date,
              ...(prior.state === "failed"
                ? { state: "queued", attempts: 0 }
                : {}),
              updated_at: new Date().toISOString(),
            })
            .eq("id", prior.id)
            .eq("state", prior.state)
            .throwOnError();
        }
        if (prior.state !== "uploading") scheduleVideos();
        return json({ id: prior.id, done: prior.state !== "uploading" });
      }
      const files = await connectDrive(row, true);
      const albums = await list(
        admin
          .from("albums")
          .select("id,title,parent_id")
          .eq("family_id", space)
          .order("id"),
      );
      const folder = await files.albumFolder(
          row.root,
          albumChain(albums, album),
        ),
        id = crypto.randomUUID();
      const upload = await startSession(
        files,
        folder,
        id + " - original." + extension(mime),
        mime,
        bytes,
        { maxVideoSeconds: String(videoSeconds) },
      );
      await admin
        .from("video_jobs")
        .insert({
          id,
          folder,
          original: upload.id,
          drive_id: row.id,
          person: me.id,
          album_id: album,
          family_id: space,
          caption,
          memory_date,
          bytes,
          mime,
          fingerprint,
          session_token: seal(upload.url, "upload:" + id),
        })
        .throwOnError();
      return json({ id });
    }
    const id = field("id");
    if (!uuid.test(id)) return fail("Invalid upload.");
    const { data: job } = await jobs()
      .eq("drive_id", row.id)
      .eq("id", id)
      .maybeSingle()
      .throwOnError();
    if (!job) {
      const { data: done } = await db
        .from("photos")
        .select("id")
        .eq("id", id)
        .eq("uploader_id", me.id)
        .eq("album_id", album)
        .maybeSingle();
      return done
        ? json({ done: true })
        : fail("Upload unavailable. Select the video again.");
    }
    if (job.state !== "uploading") return json({ done: true });
    const part = form.get("part"),
      offset = Number(field("offset"));
    if (
      part !== null &&
      (!(part instanceof File) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        part.size !== Math.min(inlineLimit, job.bytes - offset) ||
        !part.size)
    )
      return fail("Invalid chunk.");
    const result = await sendPart(
      unseal(job.session_token, "upload:" + id),
      job.bytes,
      offset,
      part instanceof File
        ? new Uint8Array(await part.arrayBuffer())
        : undefined,
    );
    if (result.offset >= 0 && result.offset < job.bytes)
      return json({ offset: result.offset });
    let file = result.file;
    if (!file?.sha256Checksum) {
      const files = await connectDrive(row, true);
      try {
        file = await (
          await files.request(
            "files/" + job.original + "?fields=id,size,sha256Checksum",
          )
        ).json();
      } catch (e) {
        if (!(e instanceof Error && e.message.endsWith("(404)"))) throw e;
        await admin
          .from("video_jobs")
          .delete()
          .eq("id", id)
          .eq("state", "uploading")
          .throwOnError();
        return fail("Upload expired. Retry to start a new session.", 410);
      }
    }
    if (!file.sha256Checksum) throw Error("Verification pending");
    if (
      file.id !== job.original ||
      Number(file.size) !== job.bytes ||
      file.sha256Checksum !== job.fingerprint
    ) {
      await admin
        .from("video_jobs")
        .delete()
        .eq("id", id)
        .eq("state", "uploading")
        .throwOnError();
      return fail("Could not verify the original. Upload again.");
    }
    await admin
      .from("video_jobs")
      .update({
        state: "queued",
        session_token: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("state", "uploading")
      .throwOnError();
    scheduleVideos();
    return json({ done: true });
  } catch {
    return fail("Upload interrupted. Retry to resume.", 503);
  }
}
