import { useEffect, useState, useRef } from "react";
import { videoSeconds } from "../lib/types";

export default function VideoPlayer({
  photo,
  url,
  poster,
  download = true,
  onPlay,
  onEnded,
  onLimitChange,
  slideshow,
}: {
  photo: { adaptive?: boolean; caption: string };
  url: string;
  poster?: string;
  download?: boolean;
  onPlay?: () => void;
  onEnded?: () => void;
  onLimitChange?: (overLimit: boolean) => void;
  slideshow?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, warn] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    const video = ref.current!;
    let active = true,
      destroy: (() => void) | undefined;
    const playlist = url + "&hls=master";
    const fallback = () => {
      if (!active) return;
      const position = video.currentTime,
        resume = !video.paused;
      destroy?.();
      destroy = undefined;
      video.onerror = () => warn(true);
      video.src = url + "&quality=low";
      if (position) video.currentTime = position;
      if (resume) void video.play().catch(() => {});
    };
    if (!photo.adaptive) {
      video.onerror = () => warn(true);
      video.src = url;
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.onerror = fallback;
      video.src = playlist;
    } else {
      void import("hls.js")
        .then(({ default: Hls }) => {
          if (!active) return;
          if (!Hls.isSupported()) {
            fallback();
            return;
          }
          const hls = new Hls({
            startLevel: 0,
            maxBufferLength: 30,
            backBufferLength: 20,
            enableWorker: false,
          });
          destroy = () => hls.destroy();
          hls.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) fallback();
          });
          hls.attachMedia(video);
          hls.loadSource(playlist);
        })
        .catch(fallback);
    }
    return () => {
      active = false;
      video.onerror = null;
      destroy?.();
      video.removeAttribute("src");
      video.load();
    };
  }, [url, photo.adaptive, attempt]);
  useEffect(() => {
    const video = ref.current!;
    if (slideshow) void video.play().catch(() => {});
    else if (slideshow === false) video.pause();
  }, [slideshow, attempt]);
  return (
    <>
      <video
        ref={ref}
        controls
        playsInline
        preload="auto"
        poster={poster}
        controlsList={download ? undefined : "nodownload"}
        aria-label={photo.caption || "Family video"}
        onPlay={onPlay}
        onEnded={onEnded}
        onDurationChange={({ currentTarget }) => {
          const seconds = currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0)
            onLimitChange?.(seconds > videoSeconds);
        }}
      />
      {failed && (
        <button
          onClick={() => {
            warn(false);
            retry(attempt + 1);
          }}
        >
          Video unavailable · Retry
        </button>
      )}
    </>
  );
}
