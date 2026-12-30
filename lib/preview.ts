import { connectDrive, driveRow, type Drive, type Files } from "./drive";
import { service } from "./server";

// Downloads are rendered from the stripped JPEG. The camera original stays untouched.
export async function rotatedCopy(file: Blob | Response, angle: number) {
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp(Buffer.from(await file.arrayBuffer()), {
    limitInputPixels: 60000000,
  })
    .rotate(angle)
    .jpeg({ quality: 95 })
    .toBuffer();
  return new Uint8Array(jpeg);
}

export const viewPath = (id: string) => id + "/view.jpg";
const bucket = "family-photos";

// Only process the family's stripped JPEG. Never read the owner's original.
export async function screenCopy(bytes: Buffer) {
  const sharp = (await import("sharp")).default;
  const image = sharp(bytes, { limitInputPixels: 60_000_000 }).autoOrient();
  const sized = (side: number, quality: number) =>
    image
      .clone()
      .resize({
        width: side,
        height: side,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality, progressive: true })
      .toBuffer();
  const normal = await sized(1920, 81);
  return normal.length > 640 * 1024 ? sized(1440, 74) : normal;
}

type PhotoRef = {
  photo_id: string;
  shared_copy: string;
  low_copy: string | null;
};

async function sharedPreview(source: Blob) {
  if (!source.size || source.size > 52_428_800) throw Error("Missing image");
  return screenCopy(Buffer.from(await source.arrayBuffer()));
}

async function prepare(space: string, id: string) {
  const db = service(),
    storage = db.storage.from(bucket);
  const row = await driveRow(space);
  let ref: PhotoRef | null = null;
  if (row?.secret) {
    const { data, error } = await db
      .from("drive_files")
      .select("photo_id,shared_copy,low_copy")
      .eq("drive_id", row.id)
      .eq("photo_id", id)
      .like("mime", "image/%")
      .maybeSingle();
    if (error) throw error;
    ref = data;
    if (ref?.low_copy) {
      try {
        const file = await (await connectDrive(row, true)).read(ref.low_copy);
        const blob = await file.blob();
        if (blob.size) return blob;
      } catch {
        // A missing Drive preview can be regenerated from the stripped JPEG.
      }
    }
  }
  const legacy = await storage.download(viewPath(id));
  if (legacy.data) return legacy.data;
  const source = ref
    ? await (await (await connectDrive(row, true)).read(ref.shared_copy)).blob()
    : (await storage.download(id + "/full.jpg")).data;
  if (!source) throw Error("Missing image");
  const bytes = await sharedPreview(source);
  return new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
}

// Both photo previews and the smaller video stream use low_copy, so moves,
// backups and deletions follow the same Drive mapping. Never replace a winner.
export async function attachPreview(
  files: Files,
  drive: string,
  id: string,
  copy: string,
) {
  const db = service();
  const { data, error } = await db
    .from("drive_files")
    .update({ low_copy: copy })
    .eq("drive_id", drive)
    .eq("photo_id", id)
    .is("low_copy", null)
    .select("low_copy")
    .maybeSingle();
  if (data?.low_copy === copy) return;
  if (error) {
    // A network failure can happen after commit. Check before discarding anything.
    const { data: current } = await db
      .from("drive_files")
      .select("low_copy")
      .eq("drive_id", drive)
      .eq("photo_id", id)
      .maybeSingle()
      .throwOnError();
    if (current?.low_copy === copy) return;
  }
  await files.trash(copy);
  throw Error("Photo changed while saving preview");
}

async function ensurePreview(
  row: Drive,
  files: Files,
  ref: PhotoRef,
  removeLegacy: boolean,
) {
  const id = ref.photo_id,
    path = viewPath(id);
  const storage = service().storage.from(bucket);
  if (ref.low_copy && !removeLegacy) return 0;
  const { data: entries, error } = await storage.list(id, {
    search: "view.jpg",
  });
  if (error) throw error;
  const exists = entries.some((item) => item.name === "view.jpg");
  if (!exists && ref.low_copy) return 0;
  let cached: Buffer | undefined;
  if (exists) {
    const { data } = await storage.download(path);
    if (!data?.size) throw Error("Preview unavailable");
    cached = Buffer.from(await data.arrayBuffer());
  }
  async function verify(copy: string, expected: Buffer) {
    const readBack = Buffer.from(await (await files.read(copy)).arrayBuffer());
    if (!readBack.equals(expected)) throw Error("Drive verification failed");
  }
  let copy = ref.low_copy;
  if (!copy) {
    const folder = await files.mediaFolder(ref.shared_copy, row.root);
    const bytes =
      cached ??
      (await sharedPreview(await (await files.read(ref.shared_copy)).blob()));
    copy = await files.upload(
      folder,
      id + " - preview.jpg",
      "image/jpeg",
      bytes,
    );
    try {
      await verify(copy, bytes);
    } catch (error) {
      await files.trash(copy);
      throw error;
    }
    await attachPreview(files, row.id, id, copy);
  }
  if (!removeLegacy || !cached) return 0;
  if (ref.low_copy) await verify(copy, cached);
  // Only remove the old view.jpg after confirming the active family still
  // points to this exact Drive copy. Never remove thumb.webp or full.jpg.
  await service()
    .from("drive_files")
    .select("photo_id,drives!inner(id)")
    .eq("photo_id", id)
    .eq("drive_id", row.id)
    .eq("low_copy", copy)
    .eq("drives.family_id", row.family_id)
    .eq("drives.active", true)
    .single()
    .throwOnError();
  const removed = await storage.remove([path]);
  if (removed.error || !removed.data?.length)
    throw Error("Preview cleanup failed");
  return cached.length;
}

export async function movePreviews(row: Drive, after: string) {
  const limit = 5;
  let query = service()
    .from("drive_files")
    .select("photo_id,shared_copy,low_copy")
    .eq("drive_id", row.id)
    .like("mime", "image/%")
    .order("photo_id")
    .limit(limit + 1);
  if (after) query = query.gt("photo_id", after);
  const { data } = await query.throwOnError();
  const batch = data.slice(0, limit);
  let freed = 0,
    failed = 0;
  if (batch.length) {
    const files = await connectDrive(row, true);
    await files.check(row.root);
    for (const ref of batch) {
      try {
        freed += await ensurePreview(row, files, ref, true);
      } catch {
        failed++;
      }
    }
  }
  return {
    checked: batch.length,
    after: data.length > limit ? batch[batch.length - 1].photo_id : "",
    freed,
    failed,
  };
}

// Scheduled backfill creates missing Drive copies without deleting legacy data.
export async function backfillPreview(space: string, id: string) {
  const row = await driveRow(space);
  if (!row?.secret) throw Error("Drive unavailable");
  const { data } = await service()
    .from("drive_files")
    .select("photo_id,shared_copy,low_copy")
    .eq("drive_id", row.id)
    .eq("photo_id", id)
    .like("mime", "image/%")
    .single()
    .throwOnError();
  await ensurePreview(row, await connectDrive(row, true), data, false);
}

// Call only after membership or guest-link authorization for this exact ID.
const pending = new Map<string, Promise<Blob>>();
export function preview(space: string, id: string) {
  const key = space + "/" + id;
  const existing = pending.get(key);
  if (existing) return existing;
  const task = prepare(space, id).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}
