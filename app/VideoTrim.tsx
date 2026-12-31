import { useEffect, useRef, useState } from "react";
import { Scissors, X } from "lucide-react";
import type { Draft } from "./MemoryFields";
import { videoSeconds } from "../lib/types";
import { readDuration } from "./videoUpload";
import { trimVideo } from "./trimVideo";

const time = (s: number) => {
  const tenths = Math.round(s * 10);
  return (
    Math.floor(tenths / 600) +
    ":" +
    ((tenths % 600) / 10).toFixed(1).padStart(4, "0")
  );
};

export function needsClip(draft: Draft) {
  return (
    draft.file.type.startsWith("video/") &&
    (draft.editing ||
      draft.duration === undefined ||
      (!draft.original && (draft.duration ?? 0) > videoSeconds))
  );
}

export default function VideoTrim({
  draft,
  update,
  remove,
  busy,
  run,
  work,
}: {
  draft: Draft;
  update: (key: string, changes: Partial<Draft>) => void;
  remove: () => void;
  busy: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  work: (message: string) => void;
}) {
  const { file, original, editing, duration, key } = draft;
  const source = original ?? file;
  const player = useRef<HTMLVideoElement>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const preferredLength = useRef(videoSeconds);
  const [saved, setSaved] = useState({ start: 0, end: 0 });
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [playing, setPlaying] = useState(false);
  const limit = Math.floor((duration ?? 0) * 10) / 10;
  const required = !original && (duration ?? 0) > videoSeconds;
  useEffect(() => {
    if (duration !== undefined) return;
    let active = true;
    void readDuration(source).then((value) => {
      if (active) update(key, { duration: value });
    });
    return () => {
      active = false;
    };
  }, [source, duration, update, key]);
  useEffect(() => {
    if (!editing) return;
    const preview = URL.createObjectURL(source);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [editing, source]);
  function seek(position: number) {
    if (!player.current) return;
    player.current.pause();
    player.current.currentTime = position;
  }
  return (
    <fieldset className="video-trim" disabled={busy}>
      <div className="clip-row">
        <strong>{file.name}</strong>
        <button
          type="button"
          aria-label={"Remove video " + file.name}
          onClick={remove}
        >
          <X size={18} />
        </button>
      </div>
      {!editing ? (
        <>
          <div className="clip-row">
            <span>
              {duration === undefined
                ? "Checking length…"
                : original
                  ? "Clip ready · " + time(saved.end - saved.start)
                  : duration
                    ? time(duration)
                    : "Preview unavailable"}
            </span>
            {limit >= 0.2 && (
              <button
                type="button"
                className="outline"
                onClick={() => {
                  setStart(original ? saved.start : 0);
                  setEnd(original ? saved.end : Math.min(limit, videoSeconds));
                  preferredLength.current = original
                    ? saved.end - saved.start
                    : videoSeconds;
                  setError("");
                  setPlaying(false);
                  update(key, { editing: true });
                }}
              >
                <Scissors size={16} />
                {original ? "Edit clip" : "Trim"}
              </button>
            )}
          </div>
          {required && (
            <div className="trim-warning" role="status">
              This video is over 1 minute. Choose <strong>Trim</strong> and
              select up to 60 seconds before uploading. Your original file stays
              unchanged.
            </div>
          )}
          {original && (
            <button
              type="button"
              onClick={() => update(key, { file: source, original: undefined })}
            >
              Restore original
            </button>
          )}
          {duration === null && (
            <small>
              Trim this format on your device first. The server will check the
              1-minute limit.
            </small>
          )}
        </>
      ) : (
        <>
          <video
            ref={player}
            src={url || undefined}
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = start;
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => {
              if (!e.currentTarget.paused && e.currentTarget.currentTime >= end)
                seek(start);
            }}
          />
          <div className="clip-row">
            <button
              type="button"
              className="outline"
              onClick={async () => {
                const video = player.current;
                if (!video) return;
                if (!video.paused) return video.pause();
                video.currentTime = start;
                try {
                  await video.play();
                } catch {
                  setError("Could not preview this video.");
                }
              }}
            >
              {playing ? "Stop" : "Preview clip"}
            </button>
            <strong>{time(end - start)} selected</strong>
          </div>
          <label>
            Start <span>{time(start)}</span>
            <input
              aria-label="Clip start"
              type="range"
              min={0}
              max={Math.max(0, limit - 0.1).toFixed(1)}
              step="0.1"
              value={start}
              aria-valuetext={time(start)}
              onChange={(e) => {
                const next = e.target.valueAsNumber;
                setStart(next);
                setEnd(Math.min(limit, next + preferredLength.current));
                seek(next);
              }}
            />
          </label>
          <label>
            End <span>{time(end)}</span>
            <input
              aria-label="Clip end"
              type="range"
              min={(start + 0.1).toFixed(1)}
              max={Math.min(limit, start + videoSeconds).toFixed(1)}
              step="0.1"
              value={end}
              aria-valuetext={time(end)}
              onChange={(e) => {
                const next = e.target.valueAsNumber;
                preferredLength.current = next - start;
                setEnd(next);
                seek(Math.max(start, next - 0.05));
              }}
            />
          </label>
          <small>
            Only the clip will be uploaded. Your original stays on this device.
          </small>
          {error && <p role="alert">{error}</p>}
          {percent !== null && (
            <progress aria-label="Trimming video" value={percent} max="100" />
          )}
          <div className="clip-row">
            <button
              type="button"
              onClick={() => update(key, { editing: false })}
            >
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() =>
                run(async () => {
                  player.current?.pause();
                  setError("");
                  setPercent(0);
                  work("Preparing clip…");
                  try {
                    const clip = await trimVideo(
                      source,
                      start,
                      end,
                      setPercent,
                    );
                    setSaved({ start, end });
                    update(key, {
                      file: clip,
                      original: source,
                      editing: false,
                    });
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setPercent(null);
                  }
                })
              }
            >
              {percent === null ? "Use clip" : "Trimming " + percent + "%"}
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
}
