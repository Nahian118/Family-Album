import type { Files } from "./drive";
export async function startSession(
  files: Files,
  folder: string,
  name: string,
  mime: string,
  size: number,
  appProperties?: Record<string, string>,
) {
  const { ids } = await (
    await files.request("files/generateIds?count=1&space=drive")
  ).json();
  const id = ids[0];
  const response = await files.request(
    "?uploadType=resumable&fields=id,size,sha256Checksum",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Upload-Content-Length": String(size),
        "X-Upload-Content-Type": mime,
      },
      body: JSON.stringify({ id, name, parents: [folder], appProperties }),
    },
    true,
  );
  const url = response.headers.get("location");
  if (!url || new URL(url).origin !== "https://www.googleapis.com")
    throw Error("Drive session unavailable");
  return { url, id };
}
export async function sendPart(
  url: string,
  total: number,
  offset: number,
  bytes?: Uint8Array<ArrayBuffer>,
) {
  if (new URL(url).origin !== "https://www.googleapis.com")
    throw Error("Invalid session");
  const range = bytes ? offset + "-" + (offset + bytes.length - 1) : "*";
  const res = await fetch(url, {
    method: "PUT",
    cache: "no-store",
    redirect: "manual",
    headers: {
      "Content-Range": "bytes " + range + "/" + total,
      "Content-Type": "application/octet-stream",
    },
    body: bytes ?? new Uint8Array(),
  });
  if (res.status === 308) {
    const match = res.headers.get("range")?.match(/^bytes=0-(\d+)$/i);
    return { offset: match ? Number(match[1]) + 1 : 0 };
  }
  if (res.status === 404 || res.status === 410) return { offset: -1 };
  if (!res.ok) throw Error("Drive upload interrupted");
  return { offset: total, file: await res.json() };
}
