import { connectDrive, driveRow } from "./drive";
import { service } from "./service";
import { parseInfo, photoInfo, type PhotoInfo } from "./photoInfo";

// Keep annotations separate from the pixels served to album viewers.
export function infoMetadata(info: PhotoInfo) {
  return { details: JSON.stringify(info) };
}

export async function loadPhotoInfo(
  family: string,
  id: string,
  taken: string | null,
) {
  const { data, error } = await service()
    .storage.from("family-photos")
    .info(id + "/thumb.webp");
  if (error) throw error;
  const saved = (data.metadata as { details?: string } | undefined)?.details;
  if (saved) {
    const parsed = parseInfo(JSON.parse(saved));
    if (!parsed) throw Error("Invalid photo details");
    return parsed;
  }
  // Older photos have no saved details. Ask Drive for just the camera fields.
  const row = await driveRow(family);
  if (!row?.secret) return photoInfo({ time: taken });
  const { data: ref } = await service()
    .from("drive_files")
    .select("original")
    .eq("drive_id", row.id)
    .eq("photo_id", id)
    .maybeSingle()
    .throwOnError();
  if (!ref) return photoInfo({ time: taken });
  const media = await connectDrive(row, true)
    .then((files) => files.imageProperties(ref.original))
    .catch(() => {
      // Keep the stored capture time and allow corrections while Drive is offline.
      console.warn("Original photo metadata unavailable");
      return null;
    });
  return photoInfo({
    time: taken ?? media?.time,
    make: media?.cameraMake,
    model: media?.cameraModel,
    latitude: media?.location?.latitude,
    longitude: media?.location?.longitude,
    width: media?.width,
    height: media?.height,
  });
}

export async function savePhotoInfo(id: string, info: PhotoInfo) {
  const bucket = service().storage.from("family-photos");
  const path = id + "/thumb.webp";
  // Storage updates replace the body too. Never upsert a missing/deleted object.
  const { data, error } = await bucket.download(path);
  if (error) throw error;
  const result = await bucket.update(
    path,
    Buffer.from(await data.arrayBuffer()),
    {
      contentType: data.type || "image/webp",
      metadata: infoMetadata(info),
    },
  );
  if (result.error) throw result.error;
}
