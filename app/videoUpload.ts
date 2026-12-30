import { inlineLimit } from "../lib/types";
export async function uploadVideo(
  file: File,
  metadata: FormData,
  family: string,
  album: string,
  progress: (text: string) => void,
) {
  const { sha256 } = await import("@noble/hashes/sha2.js");
  const digest = sha256.create();
  for (let i = 0; i < file.size; i += inlineLimit) {
    progress("Checking video " + Math.floor((i / file.size) * 100) + "%");
    digest.update(
      new Uint8Array(await file.slice(i, i + inlineLimit).arrayBuffer()),
    );
  }
  const fingerprint = Array.from(digest.digest(), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  metadata.set("type", file.type);
  metadata.set("size", String(file.size));
  metadata.set("fingerprint", fingerprint);
  metadata.set("action", "begin");
  let id = "",
    offset: number | undefined,
    failures = 0;
  while (true) {
    const body = id ? new FormData() : metadata;
    body.set("family", family);
    body.set("album", album);
    if (id) body.set("id", id);
    if (offset !== undefined) {
      progress(
        "Uploading video " + Math.floor((offset / file.size) * 100) + "%",
      );
      body.set("offset", String(offset));
      body.set("part", file.slice(offset, offset + inlineLimit));
    }
    const response = await fetch("/api/video", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(125000),
    }).catch(() => null);
    if (!response || response.status >= 500) {
      if (++failures > 5)
        throw Error(
          "Upload interrupted. Select this video again in the same album to resume.",
        );
      progress("Reconnecting to resume video…");
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** failures));
      offset = undefined;
      continue;
    }
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "Upload unavailable.");
    if (data.done) return;
    if (!id) {
      id = data.id;
      continue;
    }
    if (
      !Number.isSafeInteger(data.offset) ||
      data.offset < 0 ||
      data.offset >= file.size ||
      data.offset === offset
    )
      throw Error("Upload stalled. Retry to resume.");
    if (offset !== undefined) failures = 0;
    offset = data.offset;
  }
}
