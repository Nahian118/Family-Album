import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { extension } from "./types";
import { service } from "./service";

export type Drive = {
  id: string;
  family_id: string;
  root: string;
  account: string;
  secret: string | null;
  manager: string;
  folder: string;
  active: boolean;
  backed_up: string | null;
  failed_at?: string | null;
  attempted_at?: string | null;
};
export const scope = "https://www.googleapis.com/auth/drive.file";
export const callback = () => process.env.APP_URL + "/api/drive/callback";
function key() {
  const value = Buffer.from(process.env.DRIVE_KEY || "", "base64");
  if (value.length !== 32) throw Error("Drive key missing");
  return value;
}
export function seal(text: string, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([
    iv,
    cipher.update(text, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64url");
}
export function unseal(value: string, context: string) {
  const raw = Buffer.from(value, "base64url"),
    dec = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  dec.setAAD(Buffer.from(context));
  dec.setAuthTag(raw.subarray(-16));
  return Buffer.concat([
    dec.update(raw.subarray(12, -16)),
    dec.final(),
  ]).toString();
}
export async function tokens(params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      client_id: process.env.DRIVE_CLIENT_ID!,
      client_secret: process.env.DRIVE_CLIENT_SECRET!,
    }),
    cache: "no-store",
  });
  if (!r.ok) throw Error("Reconnect Google Drive");
  return (await r.json()) as { access_token: string; refresh_token?: string };
}
export async function driveRow(space: string, active = true) {
  const { data, error } = await service()
    .from("drives")
    .select("*")
    .eq("family_id", space)
    .eq("active", active)
    .maybeSingle();
  if (error) throw Error("Drive unavailable");
  return data as Drive | null;
}
// Reuse a short-lived server credential only for reads on the same active
// connection. Every request still checks the current row and photo access.
const readers = new Map<string, { expires: number; client: Promise<Files> }>();
export async function connectDrive(row: Drive | null, reuse = false) {
  if (!row?.secret) throw Error("Connect Drive first");
  const connection = row.id + ":" + row.secret;
  const now = Date.now();
  if (reuse) {
    for (const [id, entry] of readers)
      if (entry.expires <= now) readers.delete(id);
    const hit = readers.get(connection);
    if (hit) return hit.client;
  }
  const client = tokens({
    grant_type: "refresh_token",
    refresh_token: unseal(row.secret, row.id),
  }).then(({ access_token }) => new Files(access_token));
  if (reuse && readers.size < 32) {
    readers.set(connection, { expires: now + 60000, client });
    client.catch(() => readers.delete(connection));
  }
  return client;
}
const base = "https://www.googleapis.com/drive/v3/";
const uploadBase = "https://www.googleapis.com/upload/drive/v3/files";
type AlbumFolder = { title: string; id: string };
const folderType = "application/vnd.google-apps.folder";
const fields =
  "id,name,shared,ownedByMe,trashed,mimeType,parents,appProperties";
const containerTag = "family-albums-v1";
function safeId(id: string) {
  if (typeof id !== "string" || !/^[\w-]+$/.test(id))
    throw Error("Invalid Drive ID");
  return id;
}
export class Files {
  constructor(private token: string) {}
  async request(path: string, init: RequestInit = {}, upload = false) {
    const r = await fetch((upload ? uploadBase : base) + path, {
      ...init,
      cache: "no-store",
      headers: { ...init.headers, Authorization: "Bearer " + this.token },
    });
    if (
      !r.ok &&
      !(
        r.status === 416 &&
        init.headers &&
        new Headers(init.headers).has("range")
      )
    )
      throw Error("Drive request failed (" + r.status + ")");
    return r;
  }
  async about() {
    return (
      await this.request("about?fields=user(emailAddress),storageQuota")
    ).json();
  }
  async check(id: string) {
    const info = await (
      await this.request("files/" + safeId(id) + "?fields=" + fields)
    ).json();
    if (
      info.shared ||
      !info.ownedByMe ||
      info.trashed ||
      info.mimeType !== folderType
    )
      throw Error("Choose an unshared folder in My Drive");
    return info;
  }
  private async findFolder(
    property: "collection" | "archive" | "album",
    value: string,
    parent?: string,
  ) {
    const q = [
      "mimeType = '" + folderType + "'",
      "'me' in owners",
      "trashed = false",
      "appProperties has { key='" +
        property +
        "' and value='" +
        safeId(value) +
        "' }",
      ...(parent ? ["'" + safeId(parent) + "' in parents"] : []),
    ].join(" and ");
    const params = new URLSearchParams({
      q,
      spaces: "drive",
      fields: "nextPageToken,files(id)",
      orderBy: "createdTime",
      pageSize: "2",
    });
    do {
      const list = await (await this.request("files?" + params)).json();
      if (list.files.length) {
        const folder = await this.check(list.files[0].id);
        if (parent && !folder.parents?.includes(parent))
          throw Error("Drive folder moved");
        return safeId(folder.id);
      }
      if (!list.nextPageToken) return null;
      params.set("pageToken", list.nextPageToken);
    } while (true);
  }
  private async createFolder(
    name: string,
    parent: string,
    appProperties: Record<string, string>,
  ) {
    const result = await (
      await this.request("files?fields=id", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mimeType: folderType,
          parents: [safeId(parent)],
          appProperties,
        }),
      })
    ).json();
    return safeId(result.id);
  }
  // Only the app container can be created directly in My Drive. Look it up by
  // private tag so renaming or moving it does not split the archive.
  async archive(name: string, connection: string) {
    safeId(connection);
    const parent =
      (await this.findFolder("collection", containerTag)) ??
      (await this.createFolder("Family Albums", "root", {
        collection: containerTag,
      }));
    await this.check(parent);
    return (
      (await this.findFolder("archive", connection, parent)) ??
      this.createFolder(name, parent, { archive: connection })
    );
  }
  async folder(name: string, parent: string, tag: string) {
    if (!parent || parent === "root")
      throw Error("A family folder is required");
    const family = await this.check(parent);
    if (family.appProperties?.archive) {
      const container = await this.check(family.parents?.[0]);
      if (container.appProperties?.collection !== containerTag)
        throw Error("Restore the family folder inside Family Albums");
    }
    return (
      (await this.findFolder("album", tag, parent)) ??
      this.createFolder(name, parent, { album: tag })
    );
  }
  async albumFolder(root: string, chain: AlbumFolder[]) {
    if (!chain.length) throw Error("An album is required");
    let parent = root;
    for (const album of chain)
      parent = await this.folder(album.title, parent, album.id);
    return parent;
  }
  private async checkAlbumPath(id: string, root: string) {
    const seen = new Set<string>();
    let first;
    while (id !== root && !seen.has(id)) {
      seen.add(id);
      const folder = await this.check(id);
      if (!folder.appProperties?.album || folder.parents?.length !== 1) break;
      first ??= folder;
      id = folder.parents[0];
    }
    if (!first || id !== root)
      throw Error("Folder is outside this family archive");
    return first;
  }
  async moveAlbumFolder(
    root: string,
    tag: string,
    title: string,
    parents: AlbumFolder[],
  ) {
    await this.check(root);
    const id = await this.findFolder("album", tag);
    // Empty albums have no Drive folder until the first upload.
    if (!id) return;
    const source = await this.checkAlbumPath(id, root);
    const destination = parents.length
      ? await this.albumFolder(root, parents)
      : root;
    if (source.name !== title)
      await this.request("files/" + id + "?fields=id", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: title }),
      });
    if (source.parents[0] !== destination)
      await this.reparent(id, source.parents[0], destination);
  }
  async move(root: string, parent: string) {
    const family = await this.check(root);
    // Older installations stored one family folder without a container.
    // Never move an unmarked parent that might hold unrelated user files.
    const current = family.appProperties?.archive
      ? await this.check(family.parents?.[0])
      : family;
    if (
      family.appProperties?.archive &&
      current.appProperties?.collection !== containerTag
    )
      throw Error("Archive parent changed");
    const destination = await this.check(parent);
    if (
      current.id === parent ||
      destination.appProperties?.album ||
      destination.appProperties?.archive ||
      destination.appProperties?.collection
    )
      throw Error("Choose a folder outside the archive");
    if (current.parents?.includes(parent)) return;
    await this.reparent(current.id, current.parents.join(","), parent);
  }
  private async reparent(id: string, from: string, parent: string) {
    const params = new URLSearchParams({
      addParents: parent,
      removeParents: from,
      fields: "id",
    });
    await this.request("files/" + safeId(id) + "?" + params, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  }
  async mediaFolder(id: string, root: string) {
    const file = await (
      await this.request("files/" + safeId(id) + "?fields=" + fields)
    ).json();
    if (
      file.trashed ||
      file.shared ||
      !file.ownedByMe ||
      file.parents?.length !== 1 ||
      file.mimeType === folderType
    )
      throw Error("Check photo permissions in Drive");
    const [from] = file.parents;
    await this.checkAlbumPath(from, root).catch(() => {
      throw Error("Photo is outside this family archive or inaccessible");
    });
    return from as string;
  }
  async relocate(id: string, root: string, destination: string) {
    const from = await this.mediaFolder(id, root);
    if (from !== destination) await this.reparent(id, from, destination);
  }
  async snapshots(parent: string, drive: string) {
    const query = new URLSearchParams({
      q:
        "'" +
        safeId(parent) +
        "' in parents and trashed=false and mimeType='application/json' and appProperties has { key='snapshot' and value='" +
        safeId(drive) +
        "' }",
      fields: "nextPageToken,files(id,createdTime)",
      pageSize: "100",
    });
    const rows: { id: string; createdTime: string }[] = [];
    for (;;) {
      const page = await (await this.request("files?" + query)).json();
      rows.push(...page.files);
      if (!page.nextPageToken) return rows;
      query.set("pageToken", page.nextPageToken);
    }
  }
  async upload(
    parent: string,
    name: string,
    type: string,
    bytes: Buffer,
    snapshot?: string,
  ) {
    const metadata = {
      name,
      parents: [parent],
      ...(snapshot ? { appProperties: { snapshot } } : {}),
    };
    if (safeId(parent) === "root") throw Error("A photo folder is required");
    if (bytes.length > 5_000_000) {
      const session = await this.request(
        "?uploadType=resumable&fields=id,md5Checksum",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Upload-Content-Type": type,
            "X-Upload-Content-Length": String(bytes.length),
          },
          body: JSON.stringify(metadata),
        },
        true,
      );
      const location = session.headers.get("location");
      if (
        !location ||
        new URL(location).origin !== "https://www.googleapis.com"
      )
        throw Error("Upload session unavailable");
      const result = await fetch(location, {
        method: "PUT",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": type },
        body: new Uint8Array(bytes),
      });
      if (!result.ok) throw Error("Drive upload failed");
      return this.verify(result, bytes);
    }
    const boundary = randomBytes(20).toString("hex");
    const body = Buffer.concat([
      Buffer.from(
        "--" +
          boundary +
          "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
          JSON.stringify(metadata) +
          "\r\n--" +
          boundary +
          "\r\nContent-Type: " +
          type +
          "\r\n\r\n",
      ),
      bytes,
      Buffer.from("\r\n--" + boundary + "--\r\n"),
    ]);
    const r = await this.request(
      "?uploadType=multipart&fields=id,md5Checksum",
      {
        method: "POST",
        body: new Uint8Array(body),
        headers: { "Content-Type": "multipart/related; boundary=" + boundary },
      },
      true,
    );
    return this.verify(r, bytes);
  }
  private async verify(r: Response, bytes: Buffer) {
    const result = await r.json();
    if (createHash("md5").update(bytes).digest("hex") !== result.md5Checksum) {
      await this.trash(result.id);
      throw Error("Incomplete copy");
    }
    return result.id as string;
  }
  async trash(id: string) {
    try {
      await this.request("files/" + safeId(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: '{"trashed":true}',
      });
    } catch (e) {
      if (!(e instanceof Error && e.message.endsWith("(404)"))) throw e;
    }
  }
  async imageProperties(id: string) {
    const response = await this.request(
      "files/" +
        safeId(id) +
        "?fields=imageMediaMetadata(width,height,time,cameraMake,cameraModel,location)",
    );
    return (await response.json()).imageMediaMetadata;
  }
  async videoProperties(id: string) {
    const response = await this.request(
      "files/" + safeId(id) + "?fields=appProperties",
    );
    return (await response.json()).appProperties as
      Record<string, string> | undefined;
  }
  async read(id: string, init: RequestInit = {}) {
    return this.request("files/" + safeId(id) + "?alt=media", init);
  }
  async pair(
    row: Drive,
    album: AlbumFolder | AlbumFolder[],
    id: string,
    date: string,
    bytes: Buffer,
    type: string,
    copy: Buffer,
    preview: Buffer,
  ) {
    const folder = await this.albumFolder(
      row.root,
      Array.isArray(album) ? album : [album],
    );
    const stem = date.slice(0, 10) + " - " + id;
    const original = await this.upload(
      folder,
      stem + " - original." + extension(type),
      type,
      bytes,
    );
    let shared_copy: string | undefined;
    try {
      shared_copy = await this.upload(
        folder,
        stem + ".jpg",
        "image/jpeg",
        copy,
      );
      const low_copy = await this.upload(
        folder,
        stem + " - preview.jpg",
        "image/jpeg",
        preview,
      );
      return { original, shared_copy, low_copy, mime: type };
    } catch (e) {
      await Promise.allSettled([
        this.trash(original),
        shared_copy && this.trash(shared_copy),
      ]);
      throw e;
    }
  }
}
export async function drainDrive(row: Drive, files: Files) {
  const db = service();
  const { data, error } = await db
    .from("drive_trash")
    .select("file_id")
    .eq("drive_id", row.id)
    .limit(40);
  if (error) throw error;
  for (const item of data || []) {
    await files.trash(item.file_id);
    const removed = await db
      .from("drive_trash")
      .delete()
      .eq("drive_id", row.id)
      .eq("file_id", item.file_id);
    if (removed.error) throw removed.error;
  }
}
