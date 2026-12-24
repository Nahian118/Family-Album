import { connectDrive, driveRow } from "./drive";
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

export async function saveScreen(id: string, bytes: Buffer) {
  const storage = service().storage.from(bucket);
  const { error } = await storage.upload(viewPath(id), bytes, {
    contentType: "image/jpeg",
    cacheControl: "0",
    upsert: false,
  });
  if (error && String(error.statusCode) !== "409") throw error;
}

async function prepare(space: string, id: string) {
  const db = service(),
    storage = db.storage.from(bucket);
  const cached = await storage.download(viewPath(id));
  if (cached.data) return cached.data;
  const row = await driveRow(space);
  let source: Blob | null = null;
  if (row) {
    const { data: ref, error } = await db
      .from("drive_files")
      .select("shared_copy")
      .eq("drive_id", row.id)
      .eq("photo_id", id)
      .maybeSingle();
    if (error) throw error;
    if (ref)
      source = await (
        await (await connectDrive(row, true)).read(ref.shared_copy)
      ).blob();
  }
  if (!source) source = (await storage.download(id + "/full.jpg")).data;
  if (!source || source.size > 52_428_800) throw Error("Missing image");
  const bytes = await screenCopy(Buffer.from(await source.arrayBuffer()));
  // A storage quota issue must not prevent viewing. If deletion raced with
  // generation, make sure no late copy is left after the cleanup job.
  try {
    await saveScreen(id, bytes);
    const { data, error } = await db
      .from("photos")
      .select("id")
      .eq("id", id)
      .eq("family_id", space)
      .maybeSingle();
    if (!error && !data) await storage.remove([viewPath(id)]);
  } catch {
    console.warn("Could not persist screen copy");
  }
  return new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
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
