import { memoryDay } from "./memory";
import { albumChain } from "./albums";
import { extension, type Photo } from "./types";
type ArchiveItem = { name: string; blob: Blob };
export async function* zipParts(
  items: AsyncIterable<ArchiveItem>,
  manifest?: string,
  limit = 48 * 1024 * 1024,
) {
  const JSZip = (await import("jszip")).default;
  let zip = new JSZip(),
    size = 0,
    part = 1;
  const build = async (last: boolean) => {
    if (manifest) zip.file("family.json", manifest);
    const blob = await zip.generateAsync({ type: "blob", streamFiles: true });
    return { part: part++, last, blob };
  };
  for await (const item of items) {
    if (size > 0 && size + item.blob.size > limit) {
      yield await build(false);
      zip = new JSZip();
      size = 0;
    }
    zip.file(item.name, item.blob);
    size += item.blob.size;
  }
  yield await build(true);
}
export async function* pictures(
  photos: AsyncIterable<Photo>,
  progress: (i: number) => void,
  manifest?: any,
) {
  let i = 0;
  const refs = new Map<string, string>(
    manifest?.files.map((f: any) => [f.photo_id, extension(f.mime)]),
  );
  const safe = (name: string) => name.replace(/[^\p{L}\p{N} _-]/gu, "_");
  const titles = new Map<string, string>(
    (manifest?.albums || []).map((a: any) => [
      a.id,
      albumChain(manifest.albums, a.id)
        .map((node: any) => safe(node.title))
        .join("/") || safe(a.title),
    ]),
  );
  for await (const p of photos) {
    progress(++i);
    const response = await fetch(
      "/api?photo=" + p.id + (manifest ? "&original" : ""),
    );
    if (
      !response.ok ||
      !/^(image|video)\//.test(response.headers.get("content-type") || "")
    )
      throw Error("Download interrupted. Check Drive and try again.");
    const name = manifest
      ? (titles.get(p.album_id) || "Photos") +
        "/" +
        p.id +
        "." +
        (refs.get(p.id) || "jpg")
      : memoryDay(p) + "-" + p.id + (p.is_video ? ".mp4" : ".jpg");
    yield { name, blob: await response.blob() };
  }
}
