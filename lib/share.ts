import { randomBytes, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { service } from "./server";

export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const keyPattern = /^[a-f0-9]{64}$/;
const filePattern = /^[a-f0-9]{64}\.png$/;
function store() {
  return service().storage.from("family-photos");
}
function directory(album: string) {
  if (!uuid.test(album)) throw Error("Invalid album");
  return "shares/" + album;
}

// The private QR image is the revocable record. List the directory on every
// request instead of caching object bytes or trusting a previously signed URL.
async function records(album: string) {
  const { data, error } = await store().list(directory(album), {
    limit: 100,
    sortBy: { column: "name", order: "asc" },
  });
  if (error) throw error;
  return data
    .filter((item) => item.id && filePattern.test(item.name))
    .map((item) => item.name.slice(0, -4));
}
export async function isShared(album: string) {
  return (await records(album)).length > 0;
}
export async function authorizeLink(header: string | null) {
  if (!header?.startsWith("Bearer ")) return null;
  const parts = header.slice(7).split(".");
  const [album, key] = parts;
  if (parts.length !== 2 || !uuid.test(album) || !keyPattern.test(key))
    return null;
  const [current] = await records(album);
  return current && timingSafeEqual(Buffer.from(current), Buffer.from(key))
    ? album
    : null;
}
export async function revokeLinks(album: string) {
  const keys = await records(album);
  if (!keys.length) return;
  const { error } = await store().remove(
    keys.map((key) => directory(album) + "/" + key + ".png"),
  );
  if (error || (await records(album)).length) throw Error("Link still active");
}
export async function manageShare(
  album: string,
  action: string,
): Promise<{ url: string | null; qr?: string }> {
  if (action === "revokeShare") {
    await revokeLinks(album);
    return { url: null };
  }
  if (action === "replaceShare") await revokeLinks(album);
  let [key] = await records(album);
  if (!key && action === "shareStatus") return { url: null };
  const create = !key;
  if (create) key = randomBytes(32).toString("hex");
  const url = new URL("/shared", process.env.APP_URL);
  url.hash = album + "." + key;
  const qr = await QRCode.toBuffer(url.href, {
    width: 320,
    margin: 3,
    errorCorrectionLevel: "M",
    color: { dark: "#2D2A26" },
  });
  if (create) {
    const { error } = await store().upload(
      directory(album) + "/" + key + ".png",
      qr,
      { contentType: "image/png", cacheControl: "0", upsert: false },
    );
    if (error) throw error;
    // Concurrent enables converge on one link and revocation removes every record.
    if ((await records(album))[0] !== key)
      return manageShare(album, "shareStatus");
  }
  return {
    url: url.href,
    qr: "data:image/png;base64," + qr.toString("base64"),
  };
}
