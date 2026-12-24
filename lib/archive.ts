import { service } from "./server";
import { Drive, connectDrive, drainDrive } from "./drive";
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
        .select("photo_id,original,shared_copy,mime")
        .eq("drive_id", row.id)
        .order("photo_id"),
    ),
  ]);
  return {
    version: 1,
    created_at: new Date().toISOString(),
    family: family.data,
    members,
    albums,
    photos,
    comments,
    files,
  };
}
export async function backup(row: Drive) {
  const files = await connectDrive(row);
  await drainDrive(row, files);
  const data = await manifest(row);
  const parent = await files.folder("Backups", row.root, "backups");
  await files.upload(
    parent,
    data.created_at.replaceAll(":", "-") + ".json",
    "application/json",
    Buffer.from(JSON.stringify(data, null, 2)),
  );
  await service()
    .from("drives")
    .update({ backed_up: data.created_at })
    .eq("id", row.id);
}
export async function migrateOne(row: Drive, source: Drive | null) {
  const db = service();
  const [photos, done] = await Promise.all([
    list(
      db
        .from("photos")
        .select("id,taken_at,created_at,albums(id,title)")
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
  const pair = await files.pair(
    row,
    p.albums,
    p.id,
    p.taken_at || p.created_at,
    bytes,
    type,
    full,
  );
  const { error } = await db
    .from("drive_files")
    .insert({ ...pair, photo_id: p.id, drive_id: row.id });
  if (error) {
    await files.trash(pair.original);
    await files.trash(pair.shared_copy);
    throw error;
  }
  return queue.length - 1;
}
