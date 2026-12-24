"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  X,
  Maximize,
  Minimize,
} from "lucide-react";
import Emblem from "../Emblem";
type Picture = { id: string; caption: string; date: string };
type Album = { title: string; photos: Picture[] };
function date(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
function request(token: string, signal: AbortSignal, query = "") {
  return fetch("/api/shared" + query, {
    headers: { Authorization: "Bearer " + token },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal,
  });
}
function PictureView({
  photo,
  token,
  large = false,
}: {
  photo: Picture;
  token: string;
  large?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState(""),
    [failed, warn] = useState(false);
  useEffect(() => {
    let href = "";
    const abort = new AbortController();
    async function load() {
      try {
        const res = await request(
          token,
          abort.signal,
          "?photo=" + photo.id + (large ? "" : "&thumb"),
        );
        if (!res.ok) throw Error();
        const blob = await res.blob();
        if (!abort.signal.aborted) {
          href = URL.createObjectURL(blob);
          setSrc(href);
        }
      } catch {
        if (!abort.signal.aborted) warn(true);
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          void load();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(frame.current!);
    return () => {
      abort.abort();
      observer.disconnect();
      if (href) URL.revokeObjectURL(href);
    };
  }, [photo.id, token, large]);
  return (
    <div ref={frame} className={large ? "guest-image" : "guest-thumb"}>
      {src ? (
        <img src={src} alt={photo.caption || "Album photo"} draggable={false} />
      ) : (
        <small>{failed ? "Photo unavailable" : "Loading…"}</small>
      )}
    </div>
  );
}
export default function SharedAlbum() {
  const [token, key] = useState(""),
    [album, setAlbum] = useState<Album>(),
    [error, warn] = useState("");
  const [index, select] = useState(-1),
    [playing, play] = useState(false),
    [full, expand] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    touch = useRef<number | null>(null);
  const photos = album?.photos || [],
    count = photos.length,
    photo = photos[index];
  useEffect(() => {
    const token = location.hash.slice(1);
    if (!/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(token)) {
      warn("This link is incomplete. Ask for a new one.");
      return;
    }
    const abort = new AbortController();
    key(token);
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const res = await request(token, abort.signal);
        if (abort.signal.aborted) return;
        if (res.status === 404) {
          setAlbum(undefined);
          select(-1);
          play(false);
          warn("This album link is no longer available.");
          return;
        }
        if (!res.ok) throw Error();
        const data = await res.json();
        if (abort.signal.aborted) return;
        setAlbum(data);
        warn("");
      } catch {
        if (!abort.signal.aborted)
          warn("Could not open the album. Refresh to try again.");
      }
      if (!abort.signal.aborted) timer = setTimeout(refresh, 60000);
    }
    const reset = () => location.reload();
    window.addEventListener("hashchange", reset);
    void refresh();
    return () => {
      window.removeEventListener("hashchange", reset);
      abort.abort();
      clearTimeout(timer);
    };
  }, []);
  const step = useCallback(
    (n: number) => select((i) => (i + count + n) % count),
    [count],
  );
  const close = () => {
    play(false);
    select(-1);
  };
  useEffect(() => {
    if (!photo) {
      play(false);
      select(-1);
      return;
    }
    const el = dialog.current!;
    el.showModal();
    const onFull = () => expand(document.fullscreenElement === el);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    document.addEventListener("fullscreenchange", onFull);
    window.addEventListener("keydown", onKey);
    return () => {
      el.close();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFull);
    };
  }, [!!photo, step]);
  useEffect(() => {
    if (!playing || !photo || count < 2) return;
    const interval = setTimeout(() => step(1), 5500);
    return () => clearTimeout(interval);
  }, [playing, photo?.id, count, step]);
  if (!album)
    return (
      <main className="min-h-screen grid place-content-center text-center p-6">
        <div className="mx-auto">
          <Emblem />
        </div>
        <h2>{error || "Opening album…"}</h2>
      </main>
    );
  return (
    <main className="wrap py-12">
      <section className="text-center grid justify-items-center gap-3 mb-10">
        <Emblem />
        <h1>{album.title}</h1>
        <p>
          {count === 0
            ? "No photos yet"
            : count + " " + (count === 1 ? "photo" : "photos")}
        </p>
        {count > 0 && (
          <button
            className="primary"
            onClick={() => {
              select(0);
              play(count > 1);
            }}
          >
            <Play size={18} />
            {count > 1 ? "Play slideshow" : "View photo"}
          </button>
        )}
      </section>
      <div className="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-6">
        {photos.map((p, i) => (
          <button key={p.id} className="print" onClick={() => select(i)}>
            <PictureView photo={p} token={token} />
            <span>{date(p.date)}</span>
            {p.caption && <p>{p.caption}</p>}
          </button>
        ))}
      </div>
      {photo && (
        <dialog
          className="showcase"
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          aria-label={album.title}
        >
          <div className="flex gap-2 items-center px-3 py-2">
            <button aria-label="Close viewer" onClick={close}>
              <X />
            </button>
            <span className="mr-auto">
              {index + 1} / {count}
            </span>
            {count > 1 && (
              <button onClick={() => play(!playing)}>
                {playing ? <Pause /> : <Play />}
                {playing ? "Pause" : "Play"}
              </button>
            )}
            {typeof document !== "undefined" && document.fullscreenEnabled && (
              <button
                aria-label="Toggle full screen"
                onClick={() => {
                  if (document.fullscreenElement)
                    void document.exitFullscreen();
                  else
                    void dialog.current
                      ?.requestFullscreen()
                      .catch(() => expand(false));
                }}
              >
                {full ? <Minimize /> : <Maximize />}
              </button>
            )}
          </div>
          <div
            className="viewer"
            onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
            onTouchEnd={(e) => {
              if (touch.current === null) return;
              const delta = e.changedTouches[0].clientX - touch.current;
              if (Math.abs(delta) > 55) step(delta < 0 ? 1 : -1);
              touch.current = null;
            }}
          >
            <PictureView key={photo.id} photo={photo} token={token} large />
            {count > 1 && (
              <>
                <button aria-label="Previous photo" onClick={() => step(-1)}>
                  <ChevronLeft />
                </button>
                <button aria-label="Next photo" onClick={() => step(1)}>
                  <ChevronRight />
                </button>
              </>
            )}
          </div>
          <div className="text-center py-4 px-6 max-h-[22dvh] overflow-auto">
            <div className="text-lg">{photo.caption}</div>
            <time>{date(photo.date)}</time>
          </div>
        </dialog>
      )}
    </main>
  );
}
