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
import { dayLabel } from "../../lib/memory";
type Picture = {
  id: string;
  caption: string;
  date: string;
  uploaded?: boolean;
};
type Album = {
  title: string;
  photos: Picture[];
  total?: number;
  downloads?: boolean;
  session?: string;
};
function request(
  token: string,
  signal: AbortSignal,
  query = "",
  password = "",
) {
  const [key, proof] = token.split("|");
  return fetch("/api/shared" + query, {
    headers: {
      Authorization: "Bearer " + key,
      ...(proof ? { "X-Album-Session": proof } : {}),
      ...(password ? { "X-Album-Password": encodeURIComponent(password) } : {}),
    },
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
  onReady,
  download,
}: {
  photo: Picture;
  token: string;
  large?: boolean;
  onReady?: () => void;
  download?: boolean;
}) {
  const [attempt, retry] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const [thumbnail, showThumbnail] = useState("");
  const [src, setSrc] = useState(""),
    [failed, warn] = useState(false);
  useEffect(() => {
    setSrc("");
    warn(false);
    if (large)
      showThumbnail(
        (
          document.getElementById(
            "guest-" + photo.id,
          ) as HTMLImageElement | null
        )?.src || "",
      );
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
    if (large) void load();
    else observer.observe(frame.current!);
    return () => {
      abort.abort();
      observer.disconnect();
      if (href) URL.revokeObjectURL(href);
    };
  }, [photo.id, token, large, attempt]);
  return (
    <div ref={frame} className={large ? "guest-image" : "guest-thumb"}>
      {failed ? (
        <span>
          Photo unavailable{" "}
          {large && <button onClick={() => retry(attempt + 1)}>Retry</button>}
        </span>
      ) : src ? (
        <>
          <img
            id={large ? undefined : "guest-" + photo.id}
            src={src}
            alt={photo.caption || "Album photo"}
            draggable={false}
            onLoad={onReady}
            onError={() => warn(true)}
          />
          {download && (
            <a
              className="guest-save"
              download={"memory-" + photo.id + ".jpg"}
              href={src}
            >
              Save preview
            </a>
          )}
        </>
      ) : (
        <>
          {large && thumbnail && <img alt="" src={thumbnail} />}
          <small>Loading…</small>
        </>
      )}
    </div>
  );
}
export default function SharedAlbum() {
  const [token, key] = useState(""),
    [album, setAlbum] = useState<Album>(),
    [error, warn] = useState("");
  const [ready, rendered] = useState(""),
    [locked, lock] = useState(false),
    [attempt, attemptSet] = useState(0);
  const password = useRef(""),
    session = useRef(""),
    pages = useRef(1);
  const [index, setIndex] = useState(-1),
    [playing, play] = useState(false),
    [full, expand] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    touch = useRef<number | null>(null);
  const photos = album?.photos || [],
    count = photos.length,
    photo = photos[index];
  const select = (i: number) => {
    if (i !== index) rendered("");
    setIndex(i);
  };
  useEffect(() => {
    const token = location.hash.slice(1);
    if (!/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(token)) {
      warn("This link is incomplete. Ask for a new one.");
      return;
    }
    const abort = new AbortController();
    const credential = () => token + "|" + session.current;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const pass = password.current;
        password.current = "";
        const res = await request(credential(), abort.signal, "", pass);
        if (abort.signal.aborted) return;
        if (res.status === 401 || res.status === 429) {
          lock(res.status === 401);
          session.current = "";
          setAlbum(undefined);
          setIndex(-1);
          play(false);
          rendered("");
          warn(
            res.status === 429
              ? "Too many requests. Wait a minute and retry."
              : pass
                ? "Check the password."
                : "Enter the album password.",
          );
          if (res.status === 429) timer = setTimeout(refresh, 60000);
          return;
        }
        if (res.status === 404) {
          setAlbum(undefined);
          select(-1);
          play(false);
          lock(false);
          warn("This album link is no longer available.");
          return;
        }
        if (!res.ok) throw Error();
        const data: Album = await res.json();
        if (abort.signal.aborted) return;
        if (data.session) session.current = data.session;
        for (
          let i = 1;
          i < pages.current && data.photos.length < (data.total || 0);
          i++
        ) {
          const more = await request(
            credential(),
            abort.signal,
            "?offset=" + data.photos.length,
          );
          if (!more.ok) throw Error();
          const next = await more.json();
          if (!next.photos.length) break;
          data.photos.push(...next.photos);
        }
        lock(false);
        key(credential());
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
  }, [attempt]);
  const [loading, moreBusy] = useState(false);
  const more = useCallback(
    async (advance = false) => {
      if (loading) return;
      moreBusy(true);
      try {
        const res = await request(
          token,
          new AbortController().signal,
          "?offset=" + count,
        );
        if (!res.ok) throw Error();
        const next: Album = await res.json();
        pages.current++;
        setAlbum((prev) =>
          prev
            ? {
                ...prev,
                total: next.total,
                photos: [
                  ...prev.photos,
                  ...next.photos.filter(
                    (p) => !prev.photos.some((a) => a.id === p.id),
                  ),
                ],
              }
            : prev,
        );
        if (advance && next.photos.length) {
          rendered("");
          setIndex((i) => (i === count - 1 ? count : i));
        }
      } catch {
        play(false);
        warn("Could not load more photos. Refresh to retry.");
      } finally {
        moreBusy(false);
      }
    },
    [token, count, loading],
  );
  const step = useCallback(
    (n: number) => {
      if (n > 0 && index === count - 1 && count < (album?.total || 0)) {
        void more(true);
        return;
      }
      rendered("");
      setIndex((i) => (i + count + n) % count);
    },
    [count, index, album?.total, more],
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
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      el.close();
      document.removeEventListener("fullscreenchange", onFull);
    };
  }, [!!photo]);
  useEffect(() => {
    if (!photo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [!!photo, step]);
  useEffect(() => {
    if (!playing || !photo || ready !== photo.id || loading || count < 2)
      return;
    const interval = setTimeout(() => step(1), 5500);
    return () => clearTimeout(interval);
  }, [playing, photo?.id, count, step, ready, loading]);
  if (!album)
    return (
      <main className="min-h-screen grid place-content-center text-center p-6">
        <div className="mx-auto">
          <Emblem />
        </div>
        <h2>{error || "Opening album…"}</h2>
        {locked && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              password.current = String(
                new FormData(e.currentTarget).get("password"),
              );
              attemptSet((v) => v + 1);
            }}
          >
            <input
              type="password"
              name="password"
              placeholder="Album password"
              aria-label="Album password"
              maxLength={128}
              required
            />
            <button className="primary">Open album</button>
          </form>
        )}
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
            : (album.total ?? count) + " " + (count === 1 ? "photo" : "photos")}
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
            <span>{dayLabel(p.date, p.uploaded)}</span>
            <p>{p.caption || "No memory written yet"}</p>
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {count < (album.total || 0) && (
        <button
          className="outline load-more"
          disabled={loading}
          onClick={() => more()}
        >
          Load more photos
        </button>
      )}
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
              {index + 1} / {album.total ?? count}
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
            <PictureView
              key={photo.id}
              photo={photo}
              token={token}
              large
              download={album.downloads}
              onReady={() => rendered(photo.id)}
            />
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
            {error && <p role="alert">{error}</p>}
            <div className="text-lg whitespace-pre-wrap">
              {photo.caption || "No memory written yet"}
            </div>
            <time>{dayLabel(photo.date, photo.uploaded)}</time>
          </div>
        </dialog>
      )}
    </main>
  );
}
