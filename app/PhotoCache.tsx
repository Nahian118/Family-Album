import { useEffect, useRef, useState } from "react";
import { thumbBatchSize, type Photo } from "../lib/types";

export function limitedConnection() {
  const net = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    net?.saveData || ["slow-2g", "2g", "3g"].includes(net?.effectiveType ?? "")
  );
}

// Keep only a short, bounded history in this mounted family album.
// No persistent cache, signed links or Drive credentials in the browser.
export class PhotoCache {
  private entries = new Map<string, { expires: number; blob: Promise<Blob> }>();
  private queue: string[] = [];
  private batch?: Promise<FormData>;

  private async thumbnail(id: string) {
    if (!this.queue.length || this.queue.length === thumbBatchSize) {
      const ids: string[] = (this.queue = []);
      this.batch = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(
        async () => {
          if (this.queue === ids) {
            this.queue = [];
            this.batch = undefined;
          }
          const response = await fetch("/api?thumbs=" + ids.join(","), {
            cache: "no-store",
            redirect: "error",
          });
          if (!response.ok) throw Error("Thumbnail batch unavailable");
          return response.formData();
        },
      );
    }
    this.queue.push(id);
    const form = await this.batch;
    const image = form?.get(id);
    if (!(image instanceof Blob)) throw Error("Photo unavailable");
    return image;
  }
  clear() {
    this.queue = [];
    this.batch = undefined;
    this.entries.clear();
  }
  read(id: string, thumb: boolean, preload = false) {
    const url = "/api?photo=" + id + (thumb ? "&thumb" : "&view");
    const now = Date.now(),
      hit = this.entries.get(url);
    if (hit && hit.expires > now) return hit.blob;
    const single = () =>
      fetch(url, {
        cache: "no-store",
        redirect: "error",
        priority: preload ? "low" : thumb ? "auto" : "high",
      }).then(async (response) => {
        if (
          !response.ok ||
          !response.headers.get("content-type")?.startsWith("image/")
        )
          throw Error("Photo unavailable");
        return response.blob();
      });
    const blob = thumb ? this.thumbnail(id).catch(single) : single();
    blob.catch(() => {
      if (this.entries.get(url)?.blob === blob) this.entries.delete(url);
    });
    for (const [key, item] of this.entries)
      if (item.expires <= now) this.entries.delete(key);
    this.entries.set(url, { expires: now + 60000, blob });
    const keys = [...this.entries.keys()].filter((k) =>
      k.endsWith(thumb ? "&thumb" : "&view"),
    );
    if (keys.length > (thumb ? 60 : 5)) this.entries.delete(keys[0]);
    return blob;
  }
  warm(id: string) {
    if (document.hidden || limitedConnection()) return;
    void this.read(id, false, true).catch(() => {});
  }
}
export function CachedPhoto({
  photo,
  cache,
  thumb = false,
  eager = false,
  ready,
  failed,
}: {
  photo: Pick<Photo, "id"> & Partial<Pick<Photo, "caption">>;
  cache: PhotoCache;
  thumb?: boolean;
  eager?: boolean;
  ready?: () => void;
  failed?: () => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [src, show] = useState("");
  const [error, warn] = useState(false);
  useEffect(() => {
    let active = true,
      href = "";
    async function load() {
      try {
        const blob = await cache.read(photo.id, thumb);
        if (active) {
          href = URL.createObjectURL(blob);
          show(href);
        }
      } catch {
        if (active) warn(true);
      }
    }
    let observer: IntersectionObserver | undefined;
    const limited = limitedConnection();
    if (!thumb || (eager && !limited)) void load();
    else {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect();
            void load();
          }
        },
        { rootMargin: limited ? "60px" : "300px" },
      );
      observer.observe(ref.current!);
    }
    return () => {
      active = false;
      observer?.disconnect();
      if (href) URL.revokeObjectURL(href);
    };
  }, [cache, photo.id, thumb, eager]);
  useEffect(() => {
    if (error) failed?.();
  }, [error, failed]);
  if (error && thumb) return <small>Photo unavailable</small>;
  return (
    <img
      ref={ref}
      id={thumb ? "thumb-" + photo.id : undefined}
      className={src ? "" : "invisible"}
      decoding="async"
      alt={photo.caption || "Family photo"}
      src={src || undefined}
      onLoad={ready}
      onError={() => warn(true)}
    />
  );
}
