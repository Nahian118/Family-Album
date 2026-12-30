import { service } from "./server";
import { connectDrive, driveRow } from "./drive";
import { albumChain } from "./albums";
import { list } from "./archive";

// Each Drive file keeps its ID. Retrying a partial move skips files already in place.
export async function syncPhoto(space: string, id: string) {
  const db = service();
  const { data: photo, error } = await db
    .from("photos")
    .select("album_id,drive_sync_pending")
    .eq("family_id", space)
    .eq("id", id)
    .single();
  if (error) throw error;
  if (!photo.drive_sync_pending) return;
  const row = await driveRow(space);
  if (!row?.secret) throw Error("Reconnect Drive");
  const [{ data: pair, error: refError }, albums] = await Promise.all([
    db
      .from("drive_files")
      .select("original,shared_copy,low_copy")
      .eq("photo_id", id)
      .eq("drive_id", row.id)
      .single(),
    list(
      db
        .from("albums")
        .select("id,title,parent_id")
        .eq("family_id", space)
        .order("id"),
    ),
  ]);
  if (refError) throw refError;
  const chain = albumChain(albums, photo.album_id);
  if (!chain.length) throw Error("Album unavailable");
  const files = await connectDrive(row);
  const folder = await files.albumFolder(row.root, chain);
  await files.relocate(pair.original, row.root, folder);
  await files.relocate(pair.shared_copy, row.root, folder);
  if (pair.low_copy) await files.relocate(pair.low_copy, row.root, folder);
  await db
    .from("photos")
    .update({ drive_sync_pending: false })
    .eq("family_id", space)
    .eq("id", id)
    .eq("album_id", photo.album_id)
    .eq("drive_sync_pending", true)
    .throwOnError();
}
