"use client";
import { useSwipe } from "./useSwipe";
import {
  memo,
  useCallback,
  useEffect,
  useState,
  useRef,
  ReactNode,
  FormEvent,
} from "react";
import {
  Plus,
  Users,
  LogOut,
  Download,
  Trash2,
  ChevronLeft,
  ChevronRight,
  X,
  ImagePlus,
  BookOpen,
  ArrowLeft,
  Share2,
  CloudUpload,
  Images,
  Pencil,
} from "lucide-react";
import {
  Family,
  Photo,
  Note,
  albumMemoryLimit,
  mediaTypes,
  videoTypes,
  inlineLimit,
  sizeLimit,
} from "../lib/types";
import {
  albumAncestors,
  albumChildren,
  albumDescendants,
  albumPath,
  albumStats,
  treeOrderAlbums,
} from "../lib/albums";
import { uploadVideo } from "./videoUpload";
import VideoPlayer from "./VideoPlayer";
import VideoJobs from "./VideoJobs";
import VideoTrim, { needsClip } from "./VideoTrim";
import { zipParts, pictures } from "../lib/export";
import { MemoryFields, type Draft } from "./MemoryFields";
import { dayLabel, memoryDay } from "../lib/memory";
import { infoFromForm, infoKeys } from "../lib/photoInfo";
import { CachedPhoto, PhotoCache } from "./PhotoCache";
import Storage from "./Storage";
import { AlbumAccess, duration } from "./AlbumAccess";
import ShareAlbum from "./ShareAlbum";
import Emblem from "./Emblem";
import PhotoDetails from "./PhotoDetails";
import { CardMemory } from "./PhotoInfo";
function AlbumMemoryField({ memory }: { memory?: string | null }) {
  return (
    <label>
      Album memory
      <textarea
        name="memory"
        aria-label="Album memory"
        required
        maxLength={albumMemoryLimit}
        rows={4}
        defaultValue={memory ?? ""}
        placeholder="What do you want to remember about this occasion?"
        onChange={(e) =>
          e.currentTarget.setCustomValidity(
            e.currentTarget.value.trim()
              ? ""
              : "Write a memory for this album.",
          )
        }
      />
      <small>
        Required once per album. Everyone with access, including guests, can
        read it.
      </small>
    </label>
  );
}
function date(s: string) {
  return new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

async function api(path = "", body?: FormData, signal?: AbortSignal) {
  const res = await fetch(
    "/api" + path,
    body ? { method: "POST", body } : { cache: "no-store", signal },
  );
  if (res.status === 401) location.replace("/login");
  const value = await res.json().catch(() => {
    throw Error("Could not reach the album. Please try again.");
  });
  if (!res.ok) throw Error(value.error);
  return value;
}

function Modal({
  children,
  close,
  wide = false,
}: {
  children: ReactNode;
  close?: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close?.();
      }}
    >
      {close && (
        <button className="close" aria-label="Close" onClick={close}>
          <X />
        </button>
      )}
      {children}
    </dialog>
  );
}
const PhotoCard = memo(function PhotoCard({
  photo,
  cache,
  eager,
  open,
}: {
  photo: Photo;
  cache: PhotoCache;
  eager: boolean;
  open: (id: string) => void;
}) {
  return (
    <button
      id={"memory-" + photo.id}
      className="print"
      onClick={() => open(photo.id)}
    >
      <div className="photo-frame" data-rotation={photo.rotation}>
        <CachedPhoto photo={photo} cache={cache} thumb eager={eager} />
        {photo.is_video && <span className="clip-label">▶ Video</span>}
      </div>
      <CardMemory
        photo={photo}
        date={dayLabel(memoryDay(photo), !photo.memory_date && !photo.taken_at)}
      />
    </button>
  );
});
function Clip({
  photo,
  onLimitChange,
}: {
  photo: Photo;
  onLimitChange: (overLimit: boolean) => void;
}) {
  return (
    <VideoPlayer
      photo={photo}
      onLimitChange={onLimitChange}
      url={"/api?photo=" + photo.id + "&view"}
      poster={
        document.getElementById("thumb-" + photo.id)?.getAttribute("src") ||
        undefined
      }
    />
  );
}
function MemoryImage({
  photo,
  cache,
  next,
}: {
  photo: Photo;
  cache: PhotoCache;
  next?: string;
}) {
  const [state, setState] = useState("loading");
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (state === "ready" && next) cache.warm(next);
  }, [state, next, cache]);
  useEffect(() => {
    const image = document.getElementById(
      "thumb-" + photo.id,
    ) as HTMLImageElement | null;
    const el = canvas.current;
    if (!image || !el) return;
    const draw = () => {
      if (image.naturalWidth) {
        el.width = image.naturalWidth;
        el.height = image.naturalHeight;
        el.getContext("2d")?.drawImage(image, 0, 0);
      }
    };
    draw();
    image.addEventListener("load", draw);
    return () => image.removeEventListener("load", draw);
  }, [photo.id]);
  return (
    <>
      {state !== "ready" && (
        <>
          <canvas
            aria-hidden
            ref={canvas}
            className="absolute inset-0 w-full h-full object-contain"
          />
          <span
            role="status"
            className="absolute top-3 text-white bg-black/60 rounded px-2 py-1"
          >
            {state === "error" ? "Preview unavailable" : "Loading preview…"}
          </span>
        </>
      )}
      <CachedPhoto
        photo={photo}
        cache={cache}
        ready={() => setState("ready")}
        failed={() => setState("error")}
      />
    </>
  );
}
function albumUrl(family: string, album: string) {
  const params = new URLSearchParams({ family });
  if (album) params.set("album", album);
  return "/?" + params;
}

export default function Album() {
  const [data, set] = useState<Family>(),
    [album, select] = useState(""),
    [panel, show] = useState(""),
    [focus, view] = useState("");
  const [noteVersion, refreshNotes] = useState(0);
  const [longVideoId, setLongVideoId] = useState("");
  const [notes, comment] = useState<Note[]>([]),
    [error, warn] = useState(""),
    [busy, work] = useState(""),
    [files, choose] = useState<Draft[]>([]);
  const [media, filterMedia] = useState("");
  const shelf = album === "";
  const current = data?.albums?.find((a) => a.id === album);
  const photos = (data?.photos || []).filter(
    (p) => !current || p.album_id === album,
  );
  const index = photos.findIndex((p) => p.id === focus),
    photo = photos[index];
  const total = data?.total ?? photos.length;
  const step = (by: number) => {
    if (index === photos.length - 1 && by === 1 && photos.length < total) {
      more(true);
      return;
    }
    view(photos[(index + by + photos.length) % photos.length].id);
  };
  const swipe = useSwipe((direction) => {
    if (!busy && photos.length > 1) step(direction);
  });
  const openPhoto = useCallback((id: string) => {
    warn("");
    notice("");
    history.pushState({ viewer: id }, "", location.href);
    view(id);
  }, []);
  const [navigating, loadingAlbum] = useState(false);
  const returnToCard = useRef("");
  useEffect(() => {
    // Swiping updates the same entry, so Back always closes the viewer.
    if (focus && history.state?.viewer && history.state.viewer !== focus)
      history.replaceState({ viewer: focus }, "", location.href);
  }, [focus]);
  useEffect(() => {
    if (!returnToCard.current) return;
    if (focus) {
      returnToCard.current = focus;
      return;
    }
    const id = returnToCard.current;
    returnToCard.current = "";
    if (panel || navigating) return;
    // Wait for the dialog to close and browser history to restore the grid.
    const frame = requestAnimationFrame(() => {
      const card = document.getElementById("memory-" + id);
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, panel, navigating]);
  const [accessVersion, savedAccess] = useState(0);
  const contributor = data?.current?.role === "contributor";
  const family = data?.current?.id || "";
  const [cache] = useState(() => new PhotoCache());
  useEffect(() => () => cache.clear(), [family, cache]);
  function updateLink(id: string, shared: boolean) {
    set((prev) =>
      prev
        ? {
            ...prev,
            links: [
              ...(prev.links || []).filter((a) => a !== id),
              ...(shared ? [id] : []),
            ],
          }
        : prev,
    );
  }
  const [resume, nextPart] = useState<(() => Promise<void>) | null>(null);
  const navigation = useRef<AbortController | null>(null);
  const loadedAlbum = useRef("");
  async function browse(id: string, restoring = false, filter = "") {
    if (busy) return;
    navigation.current?.abort();
    const previous = navigating ? loadedAlbum.current : album;
    function recordAlbum() {
      if (!restoring && id !== previous)
        history.pushState({}, "", albumUrl(family, id));
    }
    if (!id) {
      recordAlbum();
      select("");
      loadingAlbum(false);
      warn("");
      notice("");
      nextPart(null);
      window.scrollTo(0, 0);
      return;
    }
    const controller = new AbortController();
    navigation.current = controller;
    if (!navigating) loadedAlbum.current = album;
    select(id);
    loadingAlbum(true);
    warn("");
    notice("");
    nextPart(null);
    try {
      const result = await api(
        "?family=" +
          family +
          "&album=" +
          (id === "all" ? "" : id) +
          "&page&media=" +
          filter,
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      recordAlbum();
      filterMedia(filter);
      if (id !== "all") updateLink(id, result.shared);
      window.scrollTo(0, 0);
      set((prev) =>
        prev ? { ...prev, photos: result.photos, total: result.total } : prev,
      );
    } catch (e) {
      if (!controller.signal.aborted) {
        if (restoring)
          history.replaceState({}, "", albumUrl(family, loadedAlbum.current));
        select(loadedAlbum.current);
        warn((e as Error).message);
      }
    } finally {
      if (!controller.signal.aborted) loadingAlbum(false);
    }
  }
  const page = (offset: number) =>
    api(
      "?family=" +
        family +
        "&album=" +
        (current?.id || "") +
        "&page&media=" +
        media +
        "&offset=" +
        offset,
    );
  function more(advance = false) {
    run(async () => {
      const result = await page(photos.length);
      const added: Photo[] = result.photos.filter(
        (p: Photo) => !photos.some((x) => x.id === p.id),
      );
      if (!added.length) {
        await refresh();
        view("");
        notice("The album changed. We refreshed it.");
        return;
      }
      set({ ...data!, photos: [...photos, ...added], total: result.total });
      if (advance) view(added[0].id);
    });
  }
  const nextPage = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = nextPage.current;
    if (!button || busy || error || panel || focus || navigating || shelf)
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          observer.disconnect();
          button.click();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [photos.length, total, busy, error, panel, focus, navigating, shelf]);

  function post(action: string, id = "", body = new FormData()) {
    body.set("family", family);
    body.set("action", action);
    body.set("id", id);
    return api("", body);
  }
  async function refresh(
    space = family || new URLSearchParams(location.search).get("family") || "",
    target = space === family ? album : "",
  ) {
    const next = await api(
      "?family=" +
        encodeURIComponent(space) +
        (!target
          ? "&shelf"
          : target === "all"
            ? ""
            : "&album=" + encodeURIComponent(target)),
    );
    filterMedia("");
    set(next);
    if (next.current) {
      const valid =
        target === "all" ||
        next.albums.some((a: { id: string }) => a.id === target);
      const destination = valid ? target : "";
      select(destination);
      const url = albumUrl(next.current.id, destination);
      if (location.pathname + location.search !== url || !focus)
        history.replaceState({}, "", url);
    }
  }
  const [message, notice] = useState("");
  function act(action: string, id = "") {
    run(async () => {
      if (action === "movePreviews") {
        let cursor = "",
          checked = 0,
          failed = 0,
          freed = 0;
        do {
          work("Checking photo previews · " + checked + " checked");
          const result = await post(action, cursor);
          cursor = result.after;
          checked += result.checked;
          failed += result.failed;
          freed += result.freed;
        } while (cursor);
        await refresh();
        notice(
          "Checked " +
            checked +
            " Drive photos. Freed " +
            (freed / 1e6).toFixed(2) +
            " MB in Supabase." +
            (failed
              ? " " +
                failed +
                " could not be verified or moved. Check Drive and retry."
              : ""),
        );
        return;
      }
      if (action === "transfer" || action === "migrate") {
        let left;
        do {
          const res = await post(action);
          left = res.left;
          work("Copying archive · " + left + " remaining");
        } while (left);
      } else await post(action, id);
      if (action === "accept") {
        select("");
        await refresh(id);
        show("");
        return;
      }
      if (action === "decline") {
        location.replace("/");
        return;
      }
      await refresh();
      notice(
        (
          {
            backup: "Metadata backup saved.",
            migrate: "All photos and videos copied.",
            transfer: "Ownership transferred.",
            disconnect: "Drive disconnected.",
            nominate: "Transfer offered.",
            cancelTransfer: "Transfer cancelled.",
          } as Record<string, string>
        )[action] || "Saved.",
      );
    });
  }
  function download(originals = false) {
    nextPart(null);
    run(async () => {
      const manifest = originals
        ? await api("?family=" + family + "&manifest")
        : undefined;
      async function* source() {
        if (manifest) {
          yield* manifest.photos;
          return;
        }
        let offset = 0;
        const seen = new Set<string>();
        while (offset < total) {
          const result = await page(offset);
          if (
            !result.photos.length ||
            (result.total !== undefined && result.total !== total)
          )
            throw Error("Album changed. Refresh and try again.");
          for (const p of result.photos) {
            if (seen.has(p.id) || p.album_id !== album)
              throw Error("Album changed. Refresh and try again.");
            seen.add(p.id);
            yield p;
          }
          offset += result.photos.length;
        }
      }
      const videos: string[] = [];
      let photoCount = 0;
      async function* photosOnly() {
        for await (const item of source()) {
          if (item.is_video)
            videos.push(
              "/api?photo=" + item.id + (manifest ? "&original" : "&download"),
            );
          else {
            photoCount++;
            yield item;
          }
        }
      }
      let zipDone = false;
      const stream = zipParts(
        pictures(
          photosOnly(),
          (i) =>
            work(
              "Downloading " + i + " of " + (manifest?.photos.length ?? total),
            ),
          manifest,
        ),
        manifest ? JSON.stringify(manifest, null, 2) : undefined,
      );
      async function save() {
        nextPart(null);
        function saveVideo() {
          const a = document.createElement("a");
          a.href = videos.shift()!;
          a.download = "";
          a.click();
          notice(
            videos.length
              ? "Video download requested. " + videos.length + " more to save."
              : "Last video requested. Check your browser downloads.",
          );
          if (videos.length) nextPart(() => save);
        }
        if (zipDone) {
          saveVideo();
          return;
        }
        const part = await stream.next();
        if (part.done) return;
        const { blob, part: n, last } = part.value;
        zipDone = last;
        if (!manifest && !photoCount && videos.length) {
          saveVideo();
          return;
        }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download =
          (originals ? "family-archive" : current!.title) +
          (last && n === 1 ? "" : "-part-" + n) +
          ".zip";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        if (!last) {
          notice(
            "Part " + n + " ready. Save all parts to complete the archive.",
          );
          nextPart(() => save);
        } else {
          await stream.next();
          if (videos.length) {
            notice(
              "Photos and records prepared. Save " +
                videos.length +
                " video file(s) separately.",
            );
            nextPart(() => save);
            return;
          }
          notice(
            "All " + n + " ZIP " + (n === 1 ? "file" : "files") + " prepared.",
          );
        }
      }
      await save();
    });
  }
  useEffect(() => {
    const result = new URLSearchParams(location.search).get("drive");
    if (result) {
      show("storage");
      if (result === "setup" || result === "failed")
        warn(
          result === "setup"
            ? "Configure Drive credentials and encryption key first."
            : "Could not connect. Check consent and select the original Drive account.",
        );
      else notice(result === "moved" ? "Archive moved." : "Drive connected.");
    }
    const params = new URLSearchParams(location.search);
    const target = params.get("album") || "";
    refresh(
      params.get("family") || "",
      target === "all" || /^[\da-f-]{36}$/i.test(target) ? target : "",
    ).catch((e) => warn(e.message));
  }, []);
  const pendingBack = useRef<{ url: string; viewer?: string } | null>(null);
  const afterViewer = useRef("");
  useEffect(() => {
    function restore() {
      if (location.pathname !== "/" || !family) return;
      if (busy) {
        pendingBack.current = {
          url: location.href,
          viewer: history.state?.viewer,
        };
        return;
      }
      const params = new URLSearchParams(location.search);
      if (params.get("family") !== family) {
        location.reload();
        return;
      }
      const target = params.get("album") || "";
      const valid =
        target === "all" || data?.albums.some((a) => a.id === target);
      const id = valid ? target : "";
      if (target !== id) history.replaceState({}, "", albumUrl(family, id));
      show(afterViewer.current);
      afterViewer.current = "";
      choose([]);
      warn("");
      notice("");
      const viewer = history.state?.viewer;
      view(id === album && photos.some((p) => p.id === viewer) ? viewer : "");
      if (id !== album || navigating) void browse(id, true);
    }
    if (!busy && pendingBack.current) {
      const { url, viewer } = pendingBack.current;
      history.replaceState({ viewer }, "", url);
      pendingBack.current = null;
      restore();
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [family, album, data, navigating, busy]);
  useEffect(() => {
    if (!focus || contributor) return;
    const controller = new AbortController();
    let active = true;
    comment([]);
    api("?photo=" + focus + "&comments", undefined, controller.signal)
      .then((v) => {
        if (active) comment(v);
      })
      .catch((e) => {
        if (active) warn(e.message);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [focus, noteVersion, contributor]);
  useEffect(() => {
    if (!focus) return;
    function key(e: KeyboardEvent) {
      if ((e.target as HTMLElement).matches("input,textarea,video") || busy)
        return;
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
    };
  }, [focus, busy]);
  function open(name = "") {
    if (busy) return;
    if (focus && history.state?.viewer) {
      afterViewer.current = name;
      history.back();
      return;
    }
    if (navigating) {
      navigation.current?.abort();
      select(loadedAlbum.current);
      loadingAlbum(false);
    }
    view("");
    nextPart(null);
    show(name);
    notice("");
    warn("");
    choose([]);
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    warn("");
    work("Saving…");
    try {
      await task();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Please try again.");
    } finally {
      work("");
    }
  }
  function rotate(p: Photo, degrees: number) {
    run(async () => {
      const body = new FormData();
      body.set("degrees", String(degrees));
      const { rotation } = await post("rotatePhoto", p.id, body);
      set((prev) =>
        prev
          ? {
              ...prev,
              photos: prev.photos.map((item) =>
                item.id === p.id ? { ...item, rotation } : item,
              ),
            }
          : prev,
      );
      notice("Rotation saved.");
    });
  }
  function submit(action: string, id = "") {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const el = e.currentTarget,
        form = new FormData(el);
      run(async () => {
        if (action === "movePhoto" || action === "syncPhoto") {
          el.closest("details")?.removeAttribute("open");
          const move = action === "movePhoto";
          const destination = String(form.get("destination"));
          const title = data ? albumPath(data.albums, destination) : "";
          if (move) {
            const link = await post("audience", destination);
            const guest = link.shared && link.future;
            if (
              !confirm(
                "Move this photo to " +
                  title +
                  "? People with access to that album will see it." +
                  (guest
                    ? " Anyone with its guest link will also see it."
                    : ""),
              )
            )
              return;
            if (guest) form.set("guests", "yes");
          }
          work(move ? "Moving photo…" : "Syncing Drive…");
          const result = await post(action, id, form);
          if (move) view("");
          await refresh();
          notice(
            result.pending
              ? "Photo is in the new album. Open it there and retry Drive sync."
              : move
                ? "Moved to " + title + "."
                : "Drive synced.",
          );
          return;
        }
        if (action === "createSpace") {
          const space = await post(action, id, form);
          select("");
          await refresh(space);
          show("storage");
          return;
        }
        if (action === "upload") {
          if (!files.length) throw Error("Choose photos or videos first.");
          if (files.some(needsClip))
            throw Error("Finish checking or trimming your videos first.");
          const albumId = String(form.get("album"));
          const audience = await post("audience", albumId);
          if (
            audience.shared &&
            audience.future !== false &&
            !confirm(
              "Anyone with this album’s link can see these uploads, captions and photo details, including GPS locations. Upload them?",
            )
          )
            return;
          const failures: Draft[] = [];
          let message = "";
          for (const [i, draft] of files.entries()) {
            const f = draft.file;
            work("Uploading " + (i + 1) + " of " + files.length);
            const payload = new FormData();
            payload.set(
              "caption",
              String(form.get("caption-" + draft.key) ?? "").trim(),
            );
            payload.set(
              "memory_date",
              form.get("date-" + draft.key) ===
                form.get("auto-date-" + draft.key)
                ? ""
                : String(form.get("date-" + draft.key) || ""),
            );
            try {
              if (f.type.startsWith("video/")) {
                await uploadVideo(f, payload, family, albumId, work);
                continue;
              }
              const edits = form.get("edit_info-" + draft.key);
              if (edits) {
                payload.set("edit_info", String(edits));
                for (const key of infoKeys)
                  payload.set(
                    "info-" + key,
                    String(form.get("info-" + key + "-" + draft.key) ?? ""),
                  );
              }
              if (f.size > inlineLimit) {
                payload.set("type", f.type);
                payload.set("size", String(f.size));
                const { ticket, signedUrl } = await post(
                  "stage",
                  albumId,
                  payload,
                );
                const result = await fetch(signedUrl, {
                  method: "PUT",
                  headers: { "Content-Type": f.type, "x-upsert": "false" },
                  body: f,
                  credentials: "omit",
                });
                if (!result.ok)
                  throw Error("Temporary upload failed. Try again.");
                payload.set("ticket", ticket);
              } else payload.set("file", f);
              await post(action, albumId, payload);
            } catch (e) {
              failures.push(draft);
              message = (e as Error).message;
            }
          }
          choose(failures);
          select(String(form.get("album")));
          if (failures.length) {
            await refresh(family, albumId);
            throw Error(failures.length + " failed. " + message);
          }
          await refresh(family, albumId);
          show("");
          return;
        } else {
          if (
            action === "caption" &&
            form.get("memory_date") === photo?.taken_at?.slice(0, 10)
          )
            form.set("memory_date", "");
          await post(action, id, form);
        }
        if (action === "editProfile") {
          const profile = {
            display_name: String(form.get("name")).trim(),
            relationship: String(form.get("relationship")).trim(),
          };
          set(
            (prev) =>
              prev && {
                ...prev,
                profile,
                photos: prev.photos.map((p) =>
                  p.uploader_id === prev.me.id
                    ? { ...p, profiles: profile }
                    : p,
                ),
              },
          );
          show("");
          notice("Profile updated.");
          return;
        }
        if (action === "caption") {
          el.closest("details")?.removeAttribute("open");
          notice("Memory saved.");
          set((prev) =>
            prev
              ? {
                  ...prev,
                  photos: prev.photos.map((p) =>
                    p.id === id
                      ? {
                          ...p,
                          caption: String(form.get("caption")).trim(),
                          ...(form.has("edit_info")
                            ? { info: infoFromForm(form) ?? undefined }
                            : {}),
                          memory_date:
                            String(form.get("memory_date") || "") || null,
                        }
                      : p,
                  ),
                }
              : prev,
          );
          return;
        }
        if (action === "comment") {
          refreshNotes((v) => v + 1);
          el.reset();
          return;
        }
        if (action === "editAlbum") {
          show("");
          await refresh(family, id);
          notice("Album updated.");
          return;
        }
        if (action === "invite" || action === "setAlbums") {
          savedAccess((n) => n + 1);
          notice(
            action === "invite"
              ? "Invitation saved. Send the sign-in link below."
              : "Album access updated.",
          );
        } else show("");
        await refresh();
      });
    };
  }
  async function continueAfterDelete(deleted: Photo) {
    const remaining = photos.filter((item) => item.id !== deleted.id);
    let count = Math.max(remaining.length, total - 1);
    // The next page shifts back one position once the server confirms deletion.
    if (index === remaining.length && remaining.length < count) {
      try {
        const result = await page(remaining.length);
        const seen = new Set(photos.map((item) => item.id));
        for (const item of result.photos)
          if (!seen.has(item.id)) remaining.push(item);
        count = Math.max(remaining.length, result.total);
      } catch {
        warn(
          "Deleted. Could not load the next page. Try Load more in the album.",
        );
      }
    }
    const next = remaining[index] ?? remaining.at(-1);
    set(
      (prev) =>
        prev && {
          ...prev,
          photos: remaining,
          total: count,
          albums: prev.albums.map((a) => {
            if (a.id !== deleted.album_id) return a;
            const replacement = remaining.find(
              (item) => item.album_id === a.id,
            );
            return {
              ...a,
              stats: [{ count: Math.max(0, (a.stats?.[0]?.count ?? 1) - 1) }],
              cover:
                a.cover?.[0]?.id !== deleted.id
                  ? a.cover
                  : replacement
                    ? [
                        {
                          id: replacement.id,
                          rotation: replacement.rotation ?? 0,
                        },
                      ]
                    : [],
            };
          }),
        },
    );
    comment([]);
    notice("");
    returnToCard.current = next?.id ?? "";
    view(next?.id ?? "");
    if (!next && history.state?.viewer && !pendingBack.current) history.back();
  }
  function remove(action: string, id: string, label: string) {
    if (confirm(label))
      run(async () => {
        await post(action, id);
        if (action === "deletePhoto" && photo?.id === id) {
          await continueAfterDelete(photo);
          return;
        }
        const nextAlbum =
          action === "deleteAlbum"
            ? current?.parent_id &&
              data?.albums.some((a) => a.id === current.parent_id)
              ? current.parent_id
              : ""
            : album;
        if (action === "deleteAlbum") select(nextAlbum);
        view("");
        await refresh(family, nextAlbum);
      });
  }
  const updateVideo = useCallback((key: string, changes: Partial<Draft>) => {
    choose((prev) =>
      prev.map((d) => (d.key === key ? { ...d, ...changes } : d)),
    );
  }, []);
  function add(list: FileList | null) {
    const selected = Array.from(list || []).map((file) => {
      if (mediaTypes.includes(file.type)) return file;
      const ext = file.name.split(".").pop()?.toLowerCase();
      const type = Object.keys(videoTypes).find(
        (key) => videoTypes[key] === ext,
      );
      return type
        ? new File([file], file.name, { type, lastModified: file.lastModified })
        : file;
    });
    if (
      selected.some(
        (f) =>
          !mediaTypes.includes(f.type) || f.size > sizeLimit(f.type) || !f.size,
      )
    ) {
      warn("Choose a photo up to 25 MiB or a video up to 1 minute and 5 GiB.");
      return;
    }
    warn("");
    if (!busy)
      choose((prev) => [
        ...prev,
        ...selected.map((file) => ({ file, key: crypto.randomUUID() })),
      ]);
  }
  const status = (
    <>
      {message && !busy && <p role="status">{message}</p>}
      {resume && !busy && (
        <button className="primary" onClick={() => run(resume)}>
          Download next file
        </button>
      )}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
  if (!data)
    return (
      <main className="grid place-content-center min-h-screen">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => location.reload()}>Retry</button>
          </>
        ) : (
          "Opening your album…"
        )}
      </main>
    );
  const logout = (
    <button
      aria-label="Sign out"
      type="button"
      title="Sign out"
      onClick={() =>
        run(async () => {
          await post("logout");
          location.replace("/login");
        })
      }
    >
      <LogOut size={20} />
    </button>
  );
  const profileFields = (
    <>
      <label>
        Family display name
        <input
          name="name"
          required
          maxLength={60}
          defaultValue={data.profile?.display_name}
          placeholder="Uncle Rahim"
        />
      </label>
      <label>
        Relationship
        <input
          name="relationship"
          required
          maxLength={60}
          defaultValue={data.profile?.relationship}
          placeholder="Uncle"
        />
      </label>
    </>
  );
  if (!data.profile)
    return (
      <Modal>
        <Emblem />
        <h2>Welcome to MemoryLane</h2>
        <p>
          Your name and relationship are visible to family members. Before
          joining, read our{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">
            privacy policy
          </a>{" "}
          and{" "}
          <a href="/terms" target="_blank" rel="noreferrer">
            terms
          </a>
          .
        </p>
        <form onSubmit={submit("profile")}>
          {profileFields}
          <button className="primary">Open album</button>
          {logout}
          {status}
        </form>
      </Modal>
    );
  const admin = data.me.admin,
    owner = data.current?.role === "owner";
  const pending = data.spaces.filter((s) => s.expires_at);
  const families = (
    <>
      <h2>My families</h2>
      {data.spaces.map((space) => (
        <div key={space.id} className="family-row">
          <div>
            <strong>{space.name}</strong>
            <p>
              {space.role}{" "}
              {space.expires_at &&
                " · Invitation expires " + date(space.expires_at)}
            </p>
            {data.accessList
              ?.filter((g) => g.family_id === space.id)
              .map((g) => (
                <p key={g.id}>
                  {g.title} · {duration(g.valid_until)}
                </p>
              ))}
          </div>
          {space.expires_at ? (
            <div>
              <button
                className="primary"
                onClick={() => act("accept", space.id)}
              >
                Accept
              </button>
              <button onClick={() => act("decline", space.id)}>Decline</button>
            </div>
          ) : (
            <button
              className="outline"
              onClick={() =>
                run(async () => {
                  await refresh(space.id, "");
                  select("");
                  show("");
                  notice("");
                })
              }
            >
              {space.id === family ? "Current" : "Open"}
            </button>
          )}
        </div>
      ))}
      {family && !contributor && (
        <form onSubmit={submit("createSpace")}>
          <label>
            Start a family space
            <input
              name="title"
              placeholder="Family name"
              required
              maxLength={80}
            />
          </label>
          <button className="primary">Create family</button>
        </form>
      )}
    </>
  );
  const profileButton = (
    <button className="outline" onClick={() => open("editProfile")}>
      <Pencil size={16} />
      Edit profile
    </button>
  );
  const profileEditor = (
    <form onSubmit={submit("editProfile")}>
      <h2>Edit profile</h2>
      <p>
        Your name and relationship appear on past and future uploads and
        comments across all your families.
      </p>
      {profileFields}
      <button className="primary" disabled={!!busy}>
        Save profile
      </button>
      <button type="button" onClick={() => open()}>
        Cancel
      </button>
    </form>
  );
  if (!data.current)
    return (
      <Modal>
        {panel === "editProfile" ? (
          profileEditor
        ) : (
          <>
            {families}
            {profileButton}
          </>
        )}
        {status}
        {logout}
      </Modal>
    );
  const upload = (
    <button className="primary" onClick={() => open("upload")}>
      <Plus size={19} />
      Add Photos & Videos
    </button>
  );
  const newAlbum = (
    <button className="outline" onClick={() => open("album")}>
      <Plus size={17} />
      {current ? "New sub-album" : "New album"}
    </button>
  );
  const grants = data.accessList?.filter((g) => g.family_id === family) ?? [];
  function editable(p: Photo) {
    return (
      admin ||
      (p.uploader_id === data!.me.id &&
        (!contributor ||
          grants.some(
            (g) =>
              g.id === p.contribution_id &&
              g.album_id === p.album_id &&
              (!g.valid_until || Date.parse(g.valid_until) > Date.now()),
          )))
    );
  }
  const collection = contributor ? "Shared with me" : "All Memories";
  const allAlbums = data.albums;
  const orderedAlbums = treeOrderAlbums(allAlbums);
  const shelfAlbums = albumChildren(allAlbums, "");
  const childAlbums = current ? albumChildren(allAlbums, current.id) : [];
  const ancestors = current ? albumAncestors(allAlbums, current.id) : [];
  const subAlbumCount = allAlbums.length - shelfAlbums.length;
  const visibleAlbums = shelf ? shelfAlbums : childAlbums;
  const excludedParents = current
    ? new Set([current.id, ...albumDescendants(allAlbums, current.id)])
    : new Set<string>();
  const renderAlbumCard = (a: Family["albums"][number], i: number) => {
    const stats = albumStats(allAlbums, a.id);
    const cover = stats.cover;
    const grant = grants.find((g) => g.album_id === a.id);
    return (
      <button
        key={a.id}
        className="album-stack"
        aria-label={a.title}
        onClick={() => browse(a.id)}
      >
        <div className="stack-paper">
          <div className="photo-frame" data-rotation={cover?.rotation}>
            {cover ? (
              <CachedPhoto
                key={cover.id}
                photo={cover}
                cache={cache}
                thumb
                eager={i < 4}
              />
            ) : (
              <BookOpen size={32} strokeWidth={1.25} />
            )}
          </div>
        </div>
        <span>{a.title}</span>
        <small>
          {stats.childCount > 0 ? (
            <>
              {stats.childCount +
                (stats.childCount === 1 ? " sub-album" : " sub-albums")}
              {stats.totalPhotos > 0 &&
                " · " +
                  stats.totalPhotos +
                  (stats.totalPhotos === 1 ? " item" : " items")}
            </>
          ) : stats.directPhotos === 0 ? (
            "Empty album"
          ) : (
            stats.directPhotos + (stats.directPhotos === 1 ? " item" : " items")
          )}
          {data.links?.includes(a.id) && (
            <Share2 size={13} aria-label="Shared album" />
          )}
        </small>
        {grant && <small>{duration(grant.valid_until)}</small>}
      </button>
    );
  };
  return (
    <>
      <header>
        <div className="wrap flex items-center gap-3">
          <button className="brand mr-auto" onClick={() => browse("")}>
            <Emblem />
            MemoryLane
          </button>
          {admin && (
            <button
              aria-label="Manage family"
              title="Manage family"
              onClick={() => open("family")}
            >
              <Users size={21} />
            </button>
          )}
          {logout}
          {upload}
        </div>
      </header>
      <main className="wrap pb-16">
        <div className="family-tools">
          <button className="outline" onClick={() => open("spaces")}>
            <Users size={17} />
            <span>
              {data.current.name} · Switch
              {pending.length ? " (" + pending.length + ")" : ""}
            </span>
          </button>
          {profileButton}
          {(owner || data.drive?.transfer) && (
            <button className="outline" onClick={() => open("storage")}>
              {owner ? "Storage & recovery" : "Accept ownership"}
            </button>
          )}
        </div>
        {pending.length > 0 && (
          <button className="invitation-review" onClick={() => open("spaces")}>
            Review family invitations ({pending.length})
          </button>
        )}
        {owner &&
          data.drive?.connected &&
          (data.drive.failed ||
            !data.drive.backed ||
            Date.parse(data.drive.backed) < Date.now() - 36 * 3600000) && (
            <div role="status" className="backup-notice">
              <CloudUpload size={21} aria-hidden />
              <p>
                {data.drive.failed
                  ? "The last backup failed. Check Drive and retry."
                  : data.drive.backed
                    ? "No recent backup. Check your Drive connection."
                    : "No metadata backup yet."}
              </p>
              <button onClick={() => open("storage")}>
                {data.drive.failed || data.drive.backed
                  ? "Check storage"
                  : "Set up backup"}
              </button>
            </div>
          )}
        {!data.drive?.connected && (
          <div className="storage-card mt-4">
            <p>
              {owner
                ? "Connect Google Drive to start saving original photos."
                : "Ask the family owner to connect Google Drive before uploading."}
            </p>
            {owner && (
              <button className="primary" onClick={() => open("storage")}>
                Set up storage
              </button>
            )}
          </div>
        )}
        {!shelf && (
          <nav className="album-breadcrumbs" aria-label="Album navigation">
            <button className="back-albums" onClick={() => browse("")}>
              <ArrowLeft size={17} />
              {collection}
            </button>
            {ancestors.map((anc) => (
              <span key={anc.id} className="breadcrumb-item">
                <span aria-hidden="true">/</span>
                <button
                  className="breadcrumb-link"
                  onClick={() => browse(anc.id)}
                >
                  {anc.title}
                </button>
              </span>
            ))}
          </nav>
        )}
        <div className="album-heading">
          <div>
            <h1>
              {current?.title || (shelf ? collection : "All photos and videos")}
            </h1>
            <p>
              {shelf
                ? shelfAlbums.length +
                  (shelfAlbums.length === 1 ? " album" : " albums") +
                  (subAlbumCount > 0
                    ? " · " +
                      subAlbumCount +
                      (subAlbumCount === 1 ? " sub-album" : " sub-albums")
                    : "")
                : navigating
                  ? "Loading memories…"
                  : childAlbums.length > 0
                    ? childAlbums.length +
                      (childAlbums.length === 1
                        ? " sub-album"
                        : " sub-albums") +
                      (total > 0
                        ? " · " + total + (total === 1 ? " item" : " items")
                        : "")
                    : total +
                      (total === 1 ? " item" : " items") +
                      " · Latest uploads first"}
            </p>
            {contributor && !shelf && (
              <div className="mt-2">
                <p>
                  You can add photos and videos and edit or delete only your own
                  uploads made during this access.
                </p>
                {grants
                  .filter((g) => !current || g.album_id === current.id)
                  .map((g) => (
                    <p key={g.id}>
                      {g.title} · {duration(g.valid_until)}
                    </p>
                  ))}
              </div>
            )}
            {current && data.links?.includes(current.id) && (
              <p className="text-[#91452c] mt-2">
                A guest link is active for this album.
              </p>
            )}
          </div>
          {((shelf && data.albums.length > 0) ||
            admin ||
            (!contributor && current && photos.length > 0)) && (
            <div className="album-tools">
              {shelf && data.albums.length > 0 && (
                <button className="outline" onClick={() => browse("all")}>
                  <Images size={17} />
                  All photos and videos
                </button>
              )}
              {admin && newAlbum}
              {current && admin && (
                <button className="outline" onClick={() => open("editAlbum")}>
                  <Pencil size={17} />
                  Edit album
                </button>
              )}
              {current && admin && (
                <button className="outline" onClick={() => open("share")}>
                  <Share2 size={17} />
                  Share album
                </button>
              )}
              {current && !navigating && !!photos.length && (
                <button
                  className="outline"
                  disabled={!!busy}
                  onClick={() => download()}
                >
                  <Download size={18} />
                  {media
                    ? "Download filtered ZIP"
                    : childAlbums.length
                      ? "Download direct items"
                      : "Download ZIP"}
                </button>
              )}
              {current && admin && (
                <button
                  aria-label="Delete album"
                  title="Delete album"
                  onClick={() =>
                    remove(
                      "deleteAlbum",
                      album,
                      childAlbums.length > 0
                        ? "Remove this album, its sub-albums, and delete their comments? Drive files will move to Trash."
                        : "Remove this album and delete its comments? Drive files will move to Trash.",
                    )
                  }
                >
                  <Trash2 size={19} />
                  <span>Delete album</span>
                </button>
              )}
            </div>
          )}
        </div>
        {current?.memory ? (
          <p className="album-memory">{current.memory}</p>
        ) : current && admin ? (
          <button className="write-memory" onClick={() => open("editAlbum")}>
            <Pencil size={15} />
            Add album memory
          </button>
        ) : null}
        {!panel && !photo && status}
        {current && !navigating && !panel && !photo && (
          <VideoJobs
            key={current.id}
            album={current.id}
            family={family}
            onReady={() => {
              if (!busy) void browse(album, false, media);
            }}
          />
        )}
        {visibleAlbums.length > 0 && (
          <section
            className="album-shelf"
            aria-label={shelf ? "Albums" : "Sub-albums"}
          >
            {visibleAlbums.map(renderAlbumCard)}
          </section>
        )}
        {!shelf && !navigating && (total > 0 || media) && (
          <div className="media-filter" role="group" aria-label="Filter album">
            {["", "photo", "video"].map((kind, i) => (
              <button
                key={kind}
                disabled={!!busy}
                aria-pressed={media === kind}
                onClick={() => {
                  if (media !== kind) void browse(album, false, kind);
                }}
              >
                {["All", "Photos", "Videos"][i]}
              </button>
            ))}
          </div>
        )}
        {!shelf && !navigating && media && !photos.length && (
          <p>No {media}s in this view.</p>
        )}
        {!shelf && navigating ? (
          <div className="photo-grid" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="aspect-square motion-safe:animate-pulse bg-[#ede7de] rounded"
              />
            ))}
          </div>
        ) : (shelf && shelfAlbums.length === 0) ||
          (!shelf && !media && childAlbums.length === 0 && !photos.length) ? (
          <div className="empty">
            <BookOpen size={42} />
            <h2>Your first memory goes here</h2>
            {upload}
          </div>
        ) : (
          !shelf &&
          photos.length > 0 && (
            <>
              {childAlbums.length > 0 && (
                <h2 className="photos-subheading">
                  Memories in {current?.title}
                </h2>
              )}
              <div className="photo-grid">
                {photos.map((p, i) => (
                  <PhotoCard
                    key={p.id}
                    photo={p}
                    cache={cache}
                    eager={i < 4}
                    open={openPhoto}
                  />
                ))}
              </div>
            </>
          )
        )}
        {!shelf && !navigating && photos.length < total && (
          <button
            disabled={!!busy}
            ref={nextPage}
            className="outline load-more"
            onClick={() => more()}
          >
            Load more ({photos.length} of {total})
          </button>
        )}
      </main>
      {panel && (
        <Modal close={() => open()}>
          {panel === "share" && current && admin && (
            <ShareAlbum
              album={current}
              family={family}
              onChange={(shared) => updateLink(current.id, shared)}
              invite={data.albumGrants ? () => open("family") : undefined}
            />
          )}
          {panel === "spaces" && families}
          {panel === "editProfile" && profileEditor}
          {panel === "storage" && (owner || data.drive?.transfer) && (
            <Storage data={data} act={act} archive={() => download(true)} />
          )}
          {panel === "album" && (
            <form onSubmit={submit("album")}>
              <h2>{current ? "New sub-album" : "New album"}</h2>
              <label>
                Album title
                <input
                  required
                  name="title"
                  maxLength={100}
                  placeholder={current ? "Eid 2026" : "Summer reunion"}
                />
              </label>
              <AlbumMemoryField />
              {allAlbums.length > 0 && (
                <label>
                  Parent album
                  <select name="parent_id" defaultValue={current?.id || ""}>
                    <option value="">None (top-level album)</option>
                    {orderedAlbums.map(({ album: item, path }) => (
                      <option key={item.id} value={item.id}>
                        {path}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button className="primary">Create album</button>
            </form>
          )}
          {panel === "editAlbum" && current && admin && (
            <form onSubmit={submit("editAlbum", current.id)}>
              <h2>Edit album</h2>
              <label>
                Album title
                <input
                  required
                  name="title"
                  maxLength={100}
                  defaultValue={current.title}
                />
              </label>
              <AlbumMemoryField memory={current.memory} />
              <label>
                Parent album
                <select name="parent_id" defaultValue={current.parent_id || ""}>
                  <option value="">None (top-level album)</option>
                  {orderedAlbums
                    .filter(({ album: item }) => !excludedParents.has(item.id))
                    .map(({ album: item, path }) => (
                      <option key={item.id} value={item.id}>
                        {path}
                      </option>
                    ))}
                </select>
              </label>
              <button className="primary">Save album</button>
            </form>
          )}
          {panel === "family" && admin && (
            <>
              <h2>Family access</h2>
              <section className="link-list">
                <h3>Active guest links</h3>
                {!data.links?.length && <p>No shared albums</p>}
                {data.albums
                  .filter((a) => data.links?.includes(a.id))
                  .map((a) => (
                    <button
                      key={a.id}
                      className="outline"
                      onClick={() =>
                        run(async () => {
                          await refresh(family, a.id);
                          select(a.id);
                          show("share");
                        })
                      }
                    >
                      <span>{albumPath(allAlbums, a.id)}</span>
                      <span>Manage link</span>
                    </button>
                  ))}
              </section>
              <p>
                Send the sign-in link privately. The invited Google account has
                seven days to accept. This deadline is separate from album
                access.
              </p>
              <AlbumAccess
                key={accessVersion}
                family={data}
                selected={current?.id}
                submit={submit}
              />
              <button
                className="outline mt-4 w-full"
                onClick={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(
                      location.origin + "/login",
                    );
                    notice("Sign-in link copied.");
                  })
                }
              >
                Copy sign-in link
              </button>
              {data.invites.map((i) => (
                <div key={i.email} className="member-row">
                  <div>
                    {i.email}
                    <p>
                      {i.role}{" "}
                      {i.expires_at && " · Invite until " + date(i.expires_at)}
                    </p>
                    {data.albumGrants &&
                      ["member", "contributor"].includes(i.role) && (
                        <AlbumAccess
                          key={accessVersion}
                          family={data}
                          person={i}
                          submit={submit}
                        />
                      )}
                  </div>
                  {i.role !== "owner" &&
                    (owner ||
                      i.role === "member" ||
                      i.role === "contributor") &&
                    i.email !== data.me.email.toLowerCase() && (
                      <button
                        aria-label={"Remove " + i.email}
                        onClick={() =>
                          remove(
                            "remove",
                            i.email,
                            "Remove access for " + i.email + "?",
                          )
                        }
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                </div>
              ))}
            </>
          )}
          {panel === "upload" && (
            <>
              <h2>Add photos and videos</h2>
              {!data.drive?.connected ? (
                <p>The family owner needs to connect Google Drive first.</p>
              ) : !data.albums.length ? (
                <>
                  {admin ? newAlbum : "Ask an admin to create an album first."}
                </>
              ) : (
                <form onSubmit={submit("upload")}>
                  <label>
                    Album
                    <select name="album" defaultValue={current?.id}>
                      {orderedAlbums.map(({ album: item, path }) => (
                        <option key={item.id} value={item.id}>
                          {path}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label
                    className="drop"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      add(e.dataTransfer.files);
                    }}
                  >
                    <ImagePlus />
                    Choose photos or videos, or drop them here
                    <small>JPEG, PNG, WebP, HEIC · 25 MiB each</small>
                    <small>
                      MP4, MOV, WebM, MKV, AVI, M4V, 3GP · Up to 1 minute and 5
                      GiB each
                    </small>
                    <input
                      className="sr-only"
                      type="file"
                      multiple
                      accept={[
                        ...mediaTypes,
                        ...Object.values(videoTypes).map((ext) => "." + ext),
                      ].join(",")}
                      onChange={(e) => {
                        add(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {files
                    .filter((d) => d.file.type.startsWith("video/"))
                    .map((d) => (
                      <VideoTrim
                        key={d.key}
                        draft={d}
                        update={updateVideo}
                        busy={!!busy}
                        run={run}
                        work={work}
                        remove={() =>
                          choose((prev) =>
                            prev.filter((item) => item.key !== d.key),
                          )
                        }
                      />
                    ))}
                  {files.length > 0 && (
                    <details className="upload-review">
                      <summary>
                        Review {files.length}{" "}
                        {files.length === 1 ? "file" : "files"} or edit details
                      </summary>
                      <p>
                        Photo details fill in automatically when available.
                        Leave dates blank to use the camera date or, if missing,
                        the upload date.
                      </p>
                      {files.map((draft) => (
                        <MemoryFields
                          key={draft.key}
                          draft={draft}
                          busy={!!busy}
                          remove={() =>
                            choose(files.filter((d) => d !== draft))
                          }
                        />
                      ))}
                    </details>
                  )}
                  {files.some((d) => d.file.type.startsWith("video/")) && (
                    <p>
                      Videos appear after processing. If an upload stops, retry
                      it here to keep your trim settings.
                    </p>
                  )}
                  <p>
                    Originals go to the family owner’s Drive. Photo details,
                    including GPS location when available, are visible to
                    everyone with photo access. You can edit them before
                    uploading.
                  </p>
                  <button
                    className="primary"
                    disabled={!files.length || !!busy || files.some(needsClip)}
                  >
                    Upload {files.length || ""}{" "}
                    {files.some((d) => d.file.type.startsWith("video/"))
                      ? files.length === 1
                        ? "video"
                        : "items"
                      : files.length === 1
                        ? "photo"
                        : "photos"}
                  </button>
                </form>
              )}
            </>
          )}
          {status}
        </Modal>
      )}
      {photo && (
        <Modal wide close={() => open()}>
          <div className="viewer" {...(photo.is_video ? {} : swipe)}>
            <button className="exit" onClick={() => open()}>
              <ArrowLeft />
              Back
            </button>
            {photo.is_video ? (
              <Clip
                key={photo.id}
                photo={photo}
                onLimitChange={(over) => setLongVideoId(over ? photo.id : "")}
              />
            ) : (
              <div className="photo-orientation" data-rotation={photo.rotation}>
                <MemoryImage
                  key={photo.id}
                  photo={photo}
                  cache={cache}
                  next={
                    photos[index + 1]?.is_video
                      ? undefined
                      : photos[index + 1]?.id
                  }
                />
              </div>
            )}
            {photos.length > 1 && (
              <>
                <button
                  disabled={!!busy}
                  aria-label="Previous photo"
                  onClick={() => step(-1)}
                >
                  <ChevronLeft />
                </button>
                <button
                  disabled={!!busy}
                  aria-label="Next photo"
                  onClick={() => step(1)}
                >
                  <ChevronRight />
                </button>
              </>
            )}
            <small>
              {index + 1} / {total}
            </small>
          </div>
          <PhotoDetails
            key={photo.id}
            overVideoLimit={photo.id === longVideoId}
            photo={photo}
            data={data}
            notes={notes}
            busy={!!busy}
            editable={editable(photo)}
            submit={submit}
            rotate={rotate}
            add={() => open("upload")}
            remove={() =>
              remove(
                "deletePhoto",
                photo.id,
                "Remove this item and delete its comments? Drive files will move to Trash.",
              )
            }
          >
            {status}
          </PhotoDetails>
        </Modal>
      )}
    </>
  );
}
