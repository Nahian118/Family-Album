import { videoSeconds } from "../lib/types";
import { readDuration } from "./videoUpload";

export async function trimVideo(
  file: File,
  start: number,
  end: number,
  progress: (value: number) => void,
) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end - start > videoSeconds + 1e-6
  )
    throw Error("Choose a clip up to 1 minute long.");
  const {
    Input,
    BlobSource,
    ALL_FORMATS,
    Output,
    Mp4OutputFormat,
    BufferTarget,
    Conversion,
  } = await import("mediabunny");
  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });
  try {
    const output = new Output({
      format: new Mp4OutputFormat(),
      target: new BufferTarget(),
    });
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw Error("No video track");
    const audio = await input.getPrimaryAudioTrack();
    const width = await video.getDisplayWidth();
    const height = await video.getDisplayHeight();
    const scale = Math.min(
      1,
      1920 / Math.max(width, height),
      1080 / Math.min(width, height),
    );
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      // Audio encoders pad their final packet. Leave room at the hard limit.
      trim: {
        start,
        end: Math.min(end, start + videoSeconds - (audio ? 0.06 : 0)),
      },
      // Re-encode so frames outside the selection never leave this device.
      copy: false,
      tags: {},
      video: {
        width: 2 * Math.max(1, Math.round((width * scale) / 2)),
        height: 2 * Math.max(1, Math.round((height * scale) / 2)),
        fit: "contain",
        allowTransformationMetadata: false,
      },
    });
    if (
      !conversion.isValid ||
      !conversion.utilizedTracks.includes(video) ||
      (audio && !conversion.utilizedTracks.includes(audio))
    )
      throw Error("Unsupported tracks");
    conversion.onProgress = (fraction) => progress(Math.floor(fraction * 100));
    await conversion.execute();
    if (!output.target.buffer) throw Error("No clip");
    const clip = new File(
      [output.target.buffer],
      file.name.replace(/\.[^.]+$/, "") + "-clip.mp4",
      { type: "video/mp4", lastModified: file.lastModified },
    );
    const length = await readDuration(clip);
    if (
      !length ||
      length > videoSeconds ||
      Math.abs(length - (end - start)) > 0.25
    )
      throw Error("Invalid clip duration " + length);
    return clip;
  } catch {
    throw Error(
      "This browser couldn't trim the video. Try a shorter selection or trim it in your device’s video editor.",
    );
  } finally {
    input.dispose();
  }
}
