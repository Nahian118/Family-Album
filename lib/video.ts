import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { videoLengthError } from "./types";

export class VideoDurationError extends Error {}

const run = promisify(execFile);
// The worker keeps both input and output on disk, independent of video size.
export async function encodeVideo(dir: string, maxSeconds?: number) {
  const convert = (args: string[]) =>
    run(
      require("ffmpeg-static"),
      [
        "-nostdin",
        "-hide_banner",
        "-nostats",
        "-xerror",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,matroska,webm,avi",
        "-threads",
        "2",
        "-max_pixels",
        "36000000",
        "-i",
        "source",
        "-map",
        "0:V:0",
        ...args,
      ],
      {
        cwd: dir,
        windowsHide: true,
        killSignal: "SIGKILL",
        maxBuffer: 4194304,
      },
    );
  const { stderr } = await convert(["-frames:v", "1", "-f", "null", "-"]);
  if (maxSeconds !== undefined) {
    const duration = stderr.match(
      /^\s*Duration: (\d+):(\d+):(\d+(?:\.\d+)?),/m,
    );
    if (!duration) throw new VideoDurationError("Cannot verify video length.");
    const seconds =
      Number(duration[1]) * 3600 +
      Number(duration[2]) * 60 +
      Number(duration[3]);
    if (seconds <= 0 || seconds > maxSeconds)
      throw new VideoDurationError(videoLengthError);
  }
  const date = stderr.match(
    /creation_time\s*:\s*(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)/,
  )?.[1];
  const size = stderr.match(/Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/);
  if (!size) throw Error("Video dimensions unavailable");
  const [w, h] = [Number(size[1]), Number(size[2])].sort((a, b) => b - a);
  const hdr = /smpte2084|arib-std-b67/.test(stderr);
  const colors = hdr
    ? [
        "zscale=t=linear:npl=100",
        "format=gbrpf32le",
        "zscale=p=bt709",
        "tonemap=hable:desat=0",
        "zscale=t=bt709:m=bt709:r=tv",
      ]
    : [];
  const render = async (
    name: string,
    width: number,
    height: number,
    rate: number,
  ) => {
    const scale =
      "scale='if(gte(iw,ih),min(iw," +
      width +
      "),min(iw," +
      height +
      "))':'if(gte(iw,ih),min(ih," +
      height +
      "),min(ih," +
      width +
      "))':force_original_aspect_ratio=decrease:force_divisible_by=2";
    const filters = ["fps=30", scale, "setsar=1", ...colors, "format=yuv420p"];
    await convert([
      "-loglevel",
      "error",
      "-map",
      "0:a:0?",
      ...(maxSeconds === undefined ? [] : ["-t", String(maxSeconds)]),
      "-map_metadata",
      "-1",
      "-map_metadata:s",
      "-1",
      "-map_chapters",
      "-1",
      "-vf",
      filters.join(","),
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-profile:v",
      "high",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-maxrate",
      rate + "k",
      "-bufsize",
      rate * 2 + "k",
      "-g",
      "120",
      "-sc_threshold",
      "0",
      "-c:a",
      "aac",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-b:a",
      "128k",
      "-hls_segment_type",
      "fmp4",
      "-hls_time",
      "4",
      "-hls_flags",
      "single_file+independent_segments",
      "-hls_playlist_type",
      "vod",
      "-hls_segment_filename",
      name + ".mp4",
      name + ".m3u8",
      ...(name === "high"
        ? [
            "-map",
            "0:V:0",
            "-frames:v",
            "1",
            "-vf",
            ["scale=480:-2", ...colors, "format=yuv420p"].join(","),
            "poster.png",
          ]
        : []),
    ]);
    return readFile(join(dir, name + ".m3u8"), "utf8");
  };
  const dual = w > 1280 || h > 720;
  const high = await render("high", 1920, 1080, dual ? 4800 : 2100);
  const low = dual ? await render("low", 1280, 720, 2100) : null;
  const thumb = await sharp(join(dir, "poster.png"))
    .webp({ quality: 82 })
    .toBuffer();
  return {
    playlists: { high, low },
    thumb,
    taken_at: date && Number.isFinite(Date.parse(date + "Z")) ? date : null,
  };
}
