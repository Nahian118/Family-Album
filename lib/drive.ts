import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { service } from "./server";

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
export async function connectDrive(row: Drive | null) {
  if (!row?.secret) throw Error("Connect Drive first");
  const { access_token } = await tokens({
    grant_type: "refresh_token",
    refresh_token: unseal(row.secret, row.id),
  });
  return new Files(access_token);
}
const base = "https://www.googleapis.com/drive/v3/";
const uploadBase = "https://www.googleapis.com/upload/drive/v3/files";
const folderType = "application/vnd.google-apps.folder";
const fields = "id,name,shared,ownedByMe,trashed,mimeType,parents";
function safeId(id: string) {
  if (!/^[\w-]+$/.test(id)) throw Error("Invalid Drive ID");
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
    if (!r.ok) throw Error("Drive request failed (" + r.status + ")");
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
  async folder(name: string, parent?: string, tag?: string) {
    if (parent) await this.check(parent);
    if (parent && tag) {
      const q =
        "'" +
        safeId(parent) +
        "' in parents and trashed=false and appProperties has { key='album' and value='" +
        safeId(tag) +
        "' }";
      const list = await (
        await this.request(
          "files?" + new URLSearchParams({ q, fields: "files(id)" }),
        )
      ).json();
      if (list.files.length)
        return (await this.check(list.files[0].id)).id as string;
    }
    const result = await (
      await this.request("files?fields=id", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mimeType: folderType,
          parents: parent ? [parent] : undefined,
          appProperties: tag ? { album: tag } : undefined,
        }),
      })
    ).json();
    return result.id as string;
  }
  async move(root: string, parent: string) {
    const current = await this.check(root);
    await this.check(parent);
    const params = new URLSearchParams({
      addParents: parent,
      removeParents: current.parents.join(","),
      fields: "id",
    });
    await this.request("files/" + safeId(root) + "?" + params, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  }
  async upload(parent: string, name: string, type: string, bytes: Buffer) {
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
          body: JSON.stringify({ name, parents: [parent] }),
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
          JSON.stringify({ name, parents: [parent] }) +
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
  async read(id: string) {
    return this.request("files/" + safeId(id) + "?alt=media");
  }
  async pair(
    row: Drive,
    album: { title: string; id: string },
    id: string,
    date: string,
    bytes: Buffer,
    type: string,
    jpeg: Buffer,
  ) {
    const folder = await this.folder(album.title, row.root, album.id);
    const stem = date.slice(0, 10) + " - " + id;
    const original = await this.upload(
      folder,
      stem + " - original." + type.split("/")[1],
      type,
      bytes,
    );
    try {
      const shared_copy = await this.upload(
        folder,
        stem + ".jpg",
        "image/jpeg",
        jpeg,
      );
      return { original, shared_copy, mime: type };
    } catch (e) {
      await this.trash(original);
      throw e;
    }
  }
}
export async function drainDrive(row: Drive, files: Files) {
  const db = service();
  const { data } = await db
    .from("drive_trash")
    .select("file_id")
    .eq("drive_id", row.id)
    .limit(40);
  for (const item of data || []) {
    await files.trash(item.file_id);
    await db
      .from("drive_trash")
      .delete()
      .eq("drive_id", row.id)
      .eq("file_id", item.file_id);
  }
}
