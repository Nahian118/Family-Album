import { connectDrive, driveRow, type Files } from "./drive";
import { service } from "./server";

// Some native HLS players ignore EXT-X-BYTERANGE on large single files.
// Give each fragment a distinct URL and fetch only its interval from Drive.
export function fragments(list: string, level: string, base: string) {
  const url = (size: string, start: string) =>
    base +
    "&quality=" +
    level +
    "&piece=" +
    start +
    "-" +
    (Number(start) + Number(size) - 1);
  return list
    .replace(
      /#EXT-X-MAP:URI="\w+\.mp4",BYTERANGE="(\d+)@(\d+)"/g,
      (_, size, start) => '#EXT-X-MAP:URI="' + url(size, start) + '"',
    )
    .replace(/#EXT-X-BYTERANGE:(\d+)@(\d+)\r?\n\w+\.mp4/g, (_, size, start) =>
      url(size, start),
    );
}
// The caller has already checked membership or guest access for this item.
export async function videoResponse(
  space: string,
  id: string,
  request: Request,
  extra?: HeadersInit,
) {
  const row = await driveRow(space);
  if (!row) throw Error("Drive unavailable");
  const { data } = await service()
    .from("drive_files")
    .select("shared_copy,mime,low_copy")
    .eq("drive_id", row.id)
    .eq("photo_id", id)
    .single();
  if (!data?.mime.startsWith("video/")) throw Error("Video unavailable");
  const url = new URL(request.url),
    hls = url.searchParams.get("hls");
  if (hls) {
    const base =
      url.pathname +
      "?photo=" +
      id +
      "&view" +
      (url.searchParams.has("guest")
        ? "&guest=" + encodeURIComponent(url.searchParams.get("guest")!)
        : "");
    let playlist = "";
    if (hls === "master") {
      playlist = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n";
      if (data.low_copy)
        playlist +=
          "#EXT-X-STREAM-INF:BANDWIDTH=2600000\n" + base + "&hls=low\n";
      playlist +=
        "#EXT-X-STREAM-INF:BANDWIDTH=" +
        (data.low_copy ? 5800000 : 2600000) +
        "\n" +
        base +
        "&hls=high\n";
    } else if (hls === "low" || hls === "high") {
      const { data: ref } = await service()
        .from("drive_files")
        .select("playlists")
        .eq("drive_id", row.id)
        .eq("photo_id", id)
        .single();
      if (ref?.playlists?.[hls])
        playlist = fragments(ref.playlists[hls], hls, base);
    }
    if (!playlist) return new Response(null, { status: 404 });
    const headers = new Headers(extra);
    headers.set("Content-Type", "application/vnd.apple.mpegurl");
    headers.set("Cache-Control", "private, no-store");
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
    return new Response(playlist, { headers });
  }
  const files = await connectDrive(row, true);
  const copy =
    url.searchParams.get("quality") === "low" && data.low_copy
      ? data.low_copy
      : data.shared_copy;
  return streamCopy(files, copy, id, request, extra);
}
export async function streamCopy(
  files: Files,
  copy: string,
  id: string,
  request: Request,
  extra?: HeadersInit,
) {
  const piece = new URL(request.url).searchParams.get("piece");
  if (piece && !/^\d{1,14}-\d{1,14}$/.test(piece))
    return new Response(null, { status: 416 });
  const range = piece ? "bytes=" + piece : request.headers.get("range");
  const source = await files.read(copy, {
    signal: request.signal,
    headers:
      range && /^bytes=(?:\d+-\d*|-\d+)$/.test(range) ? { Range: range } : {},
  });
  if (piece && source.status !== 206) {
    await source.body?.cancel();
    throw Error("Fragment unavailable");
  }
  const headers = new Headers(extra);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Content-Type", "video/mp4");
  if (!piece) headers.set("Accept-Ranges", "bytes");
  for (const key of ["content-range", "content-length"]) {
    const value = source.headers.get(key);
    if (value && !(piece && key === "content-range")) headers.set(key, value);
  }
  if (new URL(request.url).searchParams.has("download"))
    headers.set("Content-Disposition", 'attachment; filename="' + id + '.mp4"');
  return new Response(source.body, {
    status: piece ? 200 : source.status,
    headers,
  });
}
