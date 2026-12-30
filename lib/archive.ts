import { screenCopy } from "./preview";
import { copyVideo } from "./copyVideo";
import { service } from "./server";
import { Drive, connectDrive, drainDrive } from "./drive";
import { albumChain } from "./albums";
export async function list(query: any) {
  const rows: any[] = [];
  for (;;) {
    const { data, error } = await query.range(rows.length, rows.length + 499);
    if (error) throw error;
    if (!data.length) return rows;
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}
export async function manifest(row: Drive) {
  const db = service(),
    space = row.family_id;
  const family = await db
    .from("families")
    .select("id,name")
    .eq("id", space)
    .single();
  if (family.error) throw family.error;
  const [members, albums, photos, comments, files] = await Promise.all([
    list(
      db
        .from("family_whitelist")
        .select("email,role")
        .eq("family_id", space)
        .is("expires_at", null)
        .order("email"),
    ),
    list(db.from("albums").select("*").eq("family_id", space).order("id")),
    list(
      db
        .from("photos")
        .select("*,profiles(*)")
        .eq("family_id", space)
        .order("id"),
    ),
    list(
      db
        .from("comments")
        .select("*,profiles(*)")
        .eq("family_id", space)
        .order("id"),
    ),
    list(
      db
        .from("drive_files")
        .select("photo_id,original,shared_copy,mime,low_copy")
        .eq("drive_id", row.id)
        .order("photo_id"),
    ),
  ]);
  return {
    version: 1,
    created_at: new Date().toISOString(),
    family: family.data,
    members,
    ...(members.some((m) => m.role === "contributor")
      ? {
          album_grants: (
            await list(
              db
                .from("album_grants")
                .select("*")
                .eq("family_id", space)
                .order("id"),
            )
          ).filter((g) => members.some((m) => m.email === g.email)),
        }
      : {}),
    albums,
    photos,
    comments,
    files,
  };
}
export function expiredSnapshots(
  rows: { id: string; createdTime: string }[],
  now = Date.now(),
) {
  const seen = new Set<string>(),
    expired: string[] = [];
  const today = Math.floor(now / 86400000);
  const month = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  for (const row of [...rows].sort(
    (a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime),
  )) {
    const date = new Date(row.createdTime),
      day = Math.floor(+date / 86400000);
    if (!Number.isFinite(day) || day > today) continue;
    const groups: string[] = [];
    if (today - day < 7) groups.push("day" + day);
    const week = Math.floor((day + 3) / 7);
    if (Math.floor((today + 3) / 7) - week < 4) groups.push("week" + week);
    if (month(new Date(now)) - month(date) < 12)
      groups.push("month" + month(date));
    if (groups.every((g) => seen.has(g))) expired.push(row.id);
    groups.forEach((g) => seen.add(g));
  }
  return expired;
}
async function snapshot(row: Drive) {
  const files = await connectDrive(row);
  const data = await manifest(row);
  const parent = await files.folder("Backups", row.root, "backups");
  const bytes = Buffer.from(JSON.stringify(data, null, 2));
  const id = await files.upload(
    parent,
    data.created_at.replaceAll(":", "-") + ".json",
    "application/json",
    bytes,
    row.id,
  );
  const copy = Buffer.from(await (await files.read(id)).arrayBuffer());
  if (!copy.equals(bytes)) throw Error("Backup verification failed");
  const entries = await files.snapshots(parent, row.id);
  if (entries.some((item) => item.id === id)) {
    for (const old of expiredSnapshots(entries)
      .filter((key) => key !== id)
      .slice(0, 12))
      await files.trash(old);
  }
  const { error } = await service()
    .from("drives")
    .update({ backed_up: data.created_at, failed_at: null })
    .eq("id", row.id)
    .select("id")
    .single();
  if (error) throw error;
}
export async function backup(row: Drive, retries = 1) {
  const db = service();
  const now = new Date().toISOString();
  const attempt = await db
    .from("drives")
    .update({ attempted_at: now })
    .eq("id", row.id);
  if (attempt.error) throw attempt.error;
  for (let i = 0; ; i++) {
    try {
      await snapshot(row);
      break;
    } catch (e) {
      if (i >= retries) {
        await db
          .from("drives")
          .update({ failed_at: new Date().toISOString() })
          .eq("id", row.id);
        throw e;
      }
      await new Promise((r) => setTimeout(r, 600 * 2 ** i));
    }
  }
  await drainDrive(row, await connectDrive(row)).catch(() =>
    console.error("Drive trash cleanup pending"),
  );
}
export async function migrateOne(row: Drive, source: Drive | null) {
  const db = service();
  const [photos, albums, done] = await Promise.all([
    list(
      db
        .from("photos")
        .select("id,album_id,taken_at,created_at,albums(id,title)")
        .eq("family_id", row.family_id)
        .order("id"),
    ),
    list(
      db
        .from("albums")
        .select("id,title,parent_id")
        .eq("family_id", row.family_id)
        .order("id"),
    ),
    list(
      db
        .from("drive_files")
        .select("photo_id")
        .eq("drive_id", row.id)
        .order("photo_id"),
    ),
  ]);
  const ids = new Set(done.map((x) => x.photo_id));
  const queue = photos.filter((p) => !ids.has(p.id));
  if (!queue.length) return 0;
  const p = queue[0];
  let bytes: Buffer, full: Buffer, type: string;
  const refs = source
    ? await db
        .from("drive_files")
        .select("*")
        .eq("drive_id", source.id)
        .eq("photo_id", p.id)
        .maybeSingle()
    : null;
  if (refs?.error) throw refs.error;
  if (refs?.data) {
    const old = await connectDrive(source);
    if (refs.data.mime.startsWith("video/")) {
      const files = await connectDrive(row);
      const folder = await files.albumFolder(
        row.root,
        albumChain(albums, p.album_id),
      );
      const copies = await copyVideo(old, files, folder, p.id, refs.data);
      const { error } = await db
        .from("drive_files")
        .insert({ ...copies, photo_id: p.id, drive_id: row.id });
      if (error) {
        await Promise.allSettled(
          [copies.original, copies.shared_copy, copies.low_copy].map(
            (file) => file && files.trash(file),
          ),
        );
        throw error;
      }
      return queue.length - 1;
    }
    bytes = Buffer.from(
      await (await old.read(refs.data.original)).arrayBuffer(),
    );
    full = Buffer.from(
      await (await old.read(refs.data.shared_copy)).arrayBuffer(),
    );
    type = refs.data.mime;
  } else {
    const { data } = await db.storage
      .from("family-photos")
      .download(p.id + "/full.jpg");
    if (!data) throw Error("Old image unavailable");
    bytes = full = Buffer.from(await data.arrayBuffer());
    type = "image/jpeg";
  }
  const files = await connectDrive(row);
  const chain = albumChain(albums, p.album_id);
  const pair = await files.pair(
    row,
    chain.length ? chain : p.albums,
    p.id,
    p.taken_at || p.created_at,
    bytes,
    type,
    full,
    await screenCopy(full),
  );
  const { error } = await db
    .from("drive_files")
    .insert({ ...pair, photo_id: p.id, drive_id: row.id });
  if (error) {
    await Promise.allSettled(
      [pair.original, pair.shared_copy, pair.low_copy].map((id) =>
        files.trash(id),
      ),
    );
    throw error;
  }
  return queue.length - 1;
}
