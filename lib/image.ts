import sharp from "sharp";
import exifr from "exifr";
import { formats, maxSize } from "./types";
const pixels = 60_000_000;
export async function processPhoto(bytes: Buffer, type: string) {
  if (!formats.includes(type) || !bytes.length || bytes.length > maxSize)
    throw Error("Invalid file");
  let source = sharp(bytes, { limitInputPixels: pixels });
  if (type === "image/heic") {
    // The bundled Sharp binary may lack HEVC support. Inspect the file
    // type box and decode with libheif instead.
    if (
      bytes.length < 16 ||
      bytes.toString("ascii", 4, 8) !== "ftyp" ||
      !/(heic|heix|hevc|hevx)/.test(
        bytes.toString("ascii", 8, Math.min(bytes.readUInt32BE(0), 256)),
      )
    )
      throw Error("Expected HEIC");
    const decoder = require("heic-decode");
    const frames = await decoder.all({ buffer: new Uint8Array(bytes) });
    try {
      if (frames[0].width * frames[0].height > pixels) throw Error("Too large");
      const { data, width, height } = await frames[0].decode();
      source = sharp(Buffer.from(data), {
        raw: { width, height, channels: 4 },
      });
    } finally {
      frames.dispose();
    }
  } else {
    const info = await source.metadata();
    if (type !== "image/" + info.format) throw Error("Wrong type");
    source.autoOrient();
  }
  const meta = await exifr
    .parse(bytes, { pick: ["DateTimeOriginal"], reviveValues: false })
    .catch(() => null);
  const stamp = String(meta?.DateTimeOriginal ?? "").match(
    /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/,
  );
  const taken = stamp
    ? stamp[1] + "-" + stamp[2] + "-" + stamp[3] + "T" + stamp[4]
    : null;
  const taken_at =
    taken &&
    Number.isFinite(Date.parse(taken + "Z")) &&
    new Date(taken + "Z").toISOString().startsWith(taken)
      ? taken
      : null;
  source.flatten({ background: "#fff" });
  const full = await source
    .clone()
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
    .toBuffer();
  const thumb = await source
    .resize({
      width: 480,
      height: 480,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 76 })
    .toBuffer();
  return { full, thumb, taken_at };
}
