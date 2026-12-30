import { randomBytes, timingSafeEqual, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { service } from "./server";
import { seal, unseal } from "./drive";
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const derive = promisify(scrypt);
type LinkRow = {
  album_id: string;
  token: string;
  passhash: string | null;
  created_at: string;
  expires_at: string | null;
  future: boolean;
  downloads: boolean;
};
function table() {
  return service().from("album_links");
}
// The first 12 bytes of seal() are a fresh, random IV. Use only that
// public prefix to find a preview. Album access still needs a private key.
export const previewCode = /^[A-Za-z0-9_-]{16}$/;
export async function activeLink(album: string) {
  if (!uuid.test(album)) return null;
  return lookup(album, false);
}
export async function previewLink(code: string) {
  if (!previewCode.test(code)) return null;
  return lookup(code, true);
}
async function lookup(value: string, preview: boolean) {
  const query = table().select("*,albums!inner(title,family_id,memory)");
  const { data, error } = await (
    preview
      ? query.like("token", value.replaceAll("_", "\\_") + "%")
      : query.eq("album_id", value)
  ).maybeSingle();
  if (preview && data && !data.token.startsWith(value)) return null;
  if (error) throw error;
  if (!data || (data.expires_at && !(Date.parse(data.expires_at) > Date.now())))
    return null;
  return data as LinkRow & {
    albums: { title: string; family_id: string; memory: string | null };
  };
}
function shortKey(row: LinkRow) {
  const key = unseal(row.token, "link:" + row.album_id);
  return Buffer.from(key, "hex").subarray(0, 16).toString("base64url");
}
export async function authorizeLink(header: string | null) {
  const short = header?.match(
    /^Bearer ([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/,
  );
  if (short) {
    const row = await previewLink(short[1]);
    return row &&
      timingSafeEqual(Buffer.from(shortKey(row)), Buffer.from(short[2]))
      ? row
      : null;
  }
  // Keep previously sent /shared# links valid until replaced or revoked.
  const parts = header?.match(/^Bearer ([0-9a-f-]{36})\.([0-9a-f]{64})$/);
  if (!parts) return null;
  const row = await activeLink(parts[1]);
  if (
    !row ||
    !timingSafeEqual(
      Buffer.from(unseal(row.token, "link:" + parts[1])),
      Buffer.from(parts[2]),
    )
  )
    return null;
  return row;
}
export async function unlock(
  row: LinkRow,
  password: string,
  proof: string | null,
) {
  if (!row.passhash) return true;
  if (proof) {
    try {
      if (Number(unseal(proof, "guest:" + row.token)) > Date.now()) return true;
    } catch {}
  }
  if (password.length < 8 || password.length > 128) return false;
  const [salt, digest] = row.passhash.split(".");
  const hash = (await derive(password, salt, 32)) as Buffer;
  return timingSafeEqual(hash, Buffer.from(digest, "hex"))
    ? seal(String(Date.now() + 3600000), "guest:" + row.token)
    : false;
}
export async function manageShare(
  album: string,
  action: string,
  options?: {
    expires: string;
    future: boolean;
    downloads: boolean;
    password: string;
  },
) {
  if (!uuid.test(album)) throw Error();
  if (action === "revokeShare") {
    const { error } = await table().delete().eq("album_id", album);
    if (error) throw error;
    return { url: null };
  }
  let row: LinkRow | null = await activeLink(album);
  if (action === "replaceShare" || (!row && action === "enableShare")) {
    const {
      expires = new Date(Date.now() + 7 * 86400000).toISOString(),
      future = false,
      downloads = false,
      password = "",
    } = options || {};
    if (expires !== "never" && !(Date.parse(expires) > Date.now()))
      throw Error("Invalid expiry");
    if (password && (password.length < 8 || password.length > 128))
      throw Error("Invalid password");
    const salt = randomBytes(16).toString("hex");
    const passhash = password
      ? salt +
        "." +
        ((await derive(password, salt, 32)) as Buffer).toString("hex")
      : null;
    const { data, error } = await table()
      .upsert({
        album_id: album,
        token: seal(randomBytes(32).toString("hex"), "link:" + album),
        expires_at: expires === "never" ? null : expires,
        passhash,
        future,
        downloads,
        created_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (error) throw error;
    row = data;
  }
  if (!row) return { url: null };
  const url = new URL("/album/" + row.token.slice(0, 16), process.env.APP_URL);
  url.hash = shortKey(row);
  const { default: QRCode } = await import("qrcode");
  const qr = await QRCode.toDataURL(url.href, {
    width: 320,
    margin: 3,
    errorCorrectionLevel: "M",
    color: { dark: "#2D2A26" },
  });
  return {
    url: url.href,
    cover: url.pathname + "/cover.jpg",
    qr,
    expires: row.expires_at,
    future: row.future,
    downloads: row.downloads,
    protected: !!row.passhash,
  };
}
