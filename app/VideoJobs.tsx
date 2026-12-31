import { useEffect, useRef, useState } from "react";
type Job = { id: string; caption: string; state: string };
export default function VideoJobs({
  album,
  family,
  onReady,
}: {
  album: string;
  family: string;
  onReady: () => void;
}) {
  const [jobs, set] = useState<Job[]>([]);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/.test(album)) return;
    let active = true,
      timer: ReturnType<typeof setTimeout>,
      previous: Job[] = [];
    const check = async () => {
      const body = new FormData();
      body.set("action", "status");
      body.set("album", album);
      body.set("family", family);
      try {
        const res = await fetch("/api/video", { method: "POST", body });
        if (!res.ok) return;
        const next: Job[] = await res.json();
        if (!active) return;
        set(next);
        if (previous.some((j) => !next.some((n) => n.id === j.id)))
          ready.current();
        previous = next;
        if (!next.some((j) => j.state !== "failed")) return;
      } catch {
        if (!previous.length) return;
      }
      if (active) timer = setTimeout(check, 15000);
    };
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [album, family]);
  return (
    <div aria-live="polite">
      {jobs.map((j) => (
        <p className="my-3 text-sm break-words" key={j.id}>
          {j.caption ? j.caption + " · " : ""}
          {j.state === "failed"
            ? "Could not prepare video. Check that it plays and is 1 minute or shorter, then try again."
            : j.state === "queued"
              ? "Video queued for processing"
              : "Preparing video for playback…"}
        </p>
      ))}
    </div>
  );
}
