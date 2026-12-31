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
import { limitedConnection } from "../PhotoCache";
import { useSwipe } from "../useSwipe";
import Emblem from "../Emblem";
import { dayLabel } from "../../lib/memory";
import VideoPlayer from "../VideoPlayer";
import { GuestInfo, CardMemory } from "../PhotoInfo";
type Picture = {
  adaptive?: boolean;
  is_video?: boolean;
  rotation?: number;
  id: string;
  caption: string;
  date: string;
  uploaded?: boolean;
};
type Album = {
  title: string;
  memory?: string | null;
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
    credentials: query.endsWith("&play") ? "same-origin" : "omit",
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
  slideshow,
  onPlayVideo,
  download,
}: {
  photo: Picture;
  token: string;
  large?: boolean;
  slideshow?: boolean;
  onPlayVideo?: () => void;
  onReady?: () => void;
  download?: boolean;
}) {
  const [attempt, retry] = useState(0);
  const [src, setSrc] = useState(""),
    [failed, warn] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const [thumbnail, showThumbnail] = useState("");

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
          "?photo=" +
            photo.id +
            (large ? (photo.is_video ? "&play" : "") : "&thumb"),
        );
        if (!res.ok) throw Error();
        if (large && photo.is_video) {
          if (!abort.signal.aborted)
            setSrc(
              "/api/shared?photo=" +
                photo.id +
                "&view&guest=" +
                token.split(".")[0],
            );
          return;
        }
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
      { rootMargin: limitedConnection() ? "60px" : "300px" },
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
    <div
      ref={frame}
      data-rotation={large && src ? 0 : photo.rotation}
      className={large ? "guest-image" : "photo-frame"}
    >
      {!large && photo.is_video && <span className="clip-label">▶ Video</span>}
      {failed ? (
        <span>
          Preview unavailable{" "}
          {large && <button onClick={() => retry(attempt + 1)}>Retry</button>}
        </span>
      ) : src ? (
        <>
          {large && photo.is_video ? (
            <VideoPlayer
              photo={photo}
              url={src}
              poster={thumbnail || undefined}
              download={!!download}
              slideshow={slideshow}
              onPlay={onPlayVideo}
              onEnded={onReady}
            />
          ) : (
            <img
              id={large ? undefined : "guest-" + photo.id}
              src={src}
              alt={photo.caption || "Album photo"}
              decoding="async"
              draggable={false}
              onLoad={onReady}
              onError={() => warn(true)}
            />
          )}
          {download && (
            <a
              className="guest-save"
              download={
                "memory-" + photo.id + (photo.is_video ? ".mp4" : ".jpg")
              }
              href={photo.is_video ? src + "&download" : src}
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
  const dialog = useRef<HTMLDialogElement>(null);
  const photos = album?.photos || [],
    count = photos.length,
    photo = photos[index];
  const select = (i: number) => {
    if (i !== index) rendered("");
    setIndex(i);
  };
  useEffect(() => {
    const code = location.pathname.match(
      /^\/album\/([A-Za-z0-9_-]{16})\/?$/,
    )?.[1];
    const keyPart = location.hash.slice(1);
    const token = code ? code + "." + keyPart : keyPart;
    if (
      code
        ? !/^[A-Za-z0-9_-]{22}$/.test(keyPart)
        : !/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(token)
    ) {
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
  const swipe = useSwipe(step);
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
      if (e.target instanceof HTMLVideoElement) return;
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
        {album.memory && <p className="album-memory">{album.memory}</p>}
        <p>
          {count === 0
            ? "No memories yet"
            : (album.total ?? count) + " " + (count === 1 ? "item" : "items")}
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
            {count > 1 ? "Play slideshow" : "View memory"}
          </button>
        )}
      </section>
      <div className="photo-grid">
        {photos.map((p, i) => (
          <button key={p.id} className="print" onClick={() => select(i)}>
            <PictureView photo={p} token={token} />
            <CardMemory
              photo={p}
              date={dayLabel(p.date, p.uploaded)}
              token={token}
            />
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
          Load more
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
          <div className="viewer" {...(photo.is_video ? {} : swipe)}>
            <PictureView
              key={photo.id + "-" + photo.rotation}
              photo={photo}
              token={token}
              large
              download={album.downloads}
              slideshow={playing}
              onPlayVideo={() => rendered("")}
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
            <time>{dayLabel(photo.date, photo.uploaded)}</time>
            {photo.caption.trim() && (
              <div className="text-lg whitespace-pre-wrap">{photo.caption}</div>
            )}
            {!photo.is_video && (
              <GuestInfo
                key={photo.id}
                id={photo.id}
                token={token}
                caption={photo.caption}
              />
            )}
          </div>
        </dialog>
      )}
    </main>
  );
}
