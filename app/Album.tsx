"use client";
import { useEffect, useState, useRef, ReactNode, FormEvent } from "react";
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
} from "lucide-react";
import {
  Family,
  Photo,
  Note,
  formats,
  inlineLimit,
  maxSize,
} from "../lib/types";
import { zipParts, pictures } from "../lib/export";
import Storage from "./Storage";
import ShareAlbum from "./ShareAlbum";
import Emblem from "./Emblem";
function date(s: string) {
  return new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
function url(p: Photo) {
  return "/api?photo=" + p.id;
}
async function api(path = "", body?: FormData) {
  const res = await fetch(
    "/api" + path,
    body ? { method: "POST", body } : { cache: "no-store" },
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
export default function Album() {
  const [data, set] = useState<Family>(),
    [album, select] = useState(""),
    [panel, show] = useState(""),
    [focus, view] = useState("");
  const [notes, comment] = useState<Note[]>([]),
    [error, warn] = useState(""),
    [busy, work] = useState(""),
    [files, choose] = useState<File[]>([]);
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
  const family = data?.current?.id || "";
  const [shared, setShared] = useState(false);
  const [resume, nextPart] = useState<(() => Promise<void>) | null>(null);
  function browse(id: string) {
    if (busy) return;
    run(async () => {
      await refresh(family, id);
      select(id);
      notice("");
      nextPart(null);
    });
  }
  const page = (offset: number) =>
    api("?family=" + family + "&album=" + album + "&page&offset=" + offset);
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
  useEffect(() => {
    let active = true;
    setShared(false);
    if (album && family && !panel)
      post("audience", album)
        .then((info) => {
          if (active) {
            setShared(info.shared);
            set((prev) =>
              prev
                ? {
                    ...prev,
                    links: [
                      ...(prev.links || []).filter((id) => id !== album),
                      ...(info.shared ? [album] : []),
                    ],
                  }
                : prev,
            );
          }
        })
        .catch(() => {
          if (active) warn("Could not verify album sharing.");
        });
    return () => {
      active = false;
    };
  }, [family, album, panel]);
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
        "&album=" +
        encodeURIComponent(target),
    );
    set(next);
    if (next.current)
      history.replaceState(null, "", "/?family=" + next.current.id);
  }
  const [message, notice] = useState("");
  function act(action: string, id = "") {
    run(async () => {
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
            migrate: "All photos copied.",
            transfer: "Ownership transferred.",
            disconnect: "Drive disconnected.",
            nominate: "Transfer offered.",
            cancelTransfer: "Transfer cancelled.",
          } as Record<string, string>
        )[action] || "Saved.",
      );
    });
  }
  function archive() {
    download(true);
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
      const stream = zipParts(
        pictures(
          source(),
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
        const part = await stream.next();
        if (part.done) return;
        const { blob, part: n, last } = part.value;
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
    refresh().catch((e) => warn(e.message));
  }, []);
  useEffect(() => {
    if (!focus) return;
    let active = true;
    comment([]);
    api("?photo=" + focus + "&comments")
      .then((v) => {
        if (active) comment(v);
      })
      .catch((e) => {
        if (active) warn(e.message);
      });
    function key(e: KeyboardEvent) {
      if ((e.target as HTMLElement).matches("input,textarea") || busy) return;
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    window.addEventListener("keydown", key);
    return () => {
      active = false;
      window.removeEventListener("keydown", key);
    };
  }, [focus, busy]);
  function open(name = "") {
    if (busy) return;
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
  function submit(action: string, id = "") {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const el = e.currentTarget,
        form = new FormData(el);
      run(async () => {
        if (action === "createSpace") {
          const space = await post(action, id, form);
          select("");
          await refresh(space);
          show("storage");
          return;
        }
        if (action === "upload") {
          if (!files.length) throw Error("Choose photos first.");
          const albumId = String(form.get("album"));
          const audience = await post("audience", albumId);
          if (
            audience.shared &&
            audience.future !== false &&
            !confirm(
              "Anyone with this album’s link can see these photos and captions. Upload them?",
            )
          )
            return;
          const failures: File[] = [];
          let message = "";
          for (const [i, f] of files.entries()) {
            work("Uploading " + (i + 1) + " of " + files.length);
            const payload = new FormData();
            payload.set("caption", String(form.get("caption") ?? ""));
            try {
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
              failures.push(f);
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
        } else await post(action, id, form);
        if (action === "caption") {
          set((prev) =>
            prev
              ? {
                  ...prev,
                  photos: prev.photos.map((p) =>
                    p.id === id
                      ? { ...p, caption: String(form.get("caption")).trim() }
                      : p,
                  ),
                }
              : prev,
          );
          return;
        }
        if (action === "comment") {
          el.reset();
          return;
        }
        if (action === "invite") {
          el.reset();
          notice("Invitation saved. Send the sign-in link below.");
        } else show("");
        await refresh();
      });
    };
  }
  function remove(action: string, id: string, label: string) {
    if (confirm(label))
      run(async () => {
        await post(action, id);
        if (action === "deleteAlbum") select("");
        view("");
        await refresh(family, action === "deleteAlbum" ? "" : album);
      });
  }
  function add(list: FileList | null) {
    const selected = Array.from(list || []);
    if (
      selected.some(
        (f) => !formats.includes(f.type) || f.size > maxSize || !f.size,
      )
    ) {
      warn("Choose JPEG, PNG, WebP or HEIC photos up to 25 MB each.");
      return;
    }
    warn("");
    choose([...files, ...selected]);
  }
  const status = (
    <>
      {message && !busy && <p role="status">{message}</p>}
      {resume && !busy && (
        <button className="primary" onClick={() => run(resume)}>
          Download next ZIP part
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
  if (!data.profile)
    return (
      <Modal>
        <Emblem />
        <h2>Welcome to the family album</h2>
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
          <label>
            Family display name
            <input
              name="name"
              required
              maxLength={60}
              placeholder="Uncle Rahim"
            />
          </label>
          <label>
            Relationship
            <input
              name="relationship"
              required
              maxLength={60}
              placeholder="Uncle"
            />
          </label>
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
      {family && (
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
  if (!data.current)
    return (
      <Modal>
        {families}
        {status}
        {logout}
      </Modal>
    );
  const upload = (
    <button className="primary" onClick={() => open("upload")}>
      <Plus size={19} />
      Add Photos
    </button>
  );
  const newAlbum = (
    <button className="outline" onClick={() => open("album")}>
      <Plus size={17} />
      New album
    </button>
  );
  const canEdit = photo && (admin || photo.uploader_id === data.me.id);
  return (
    <>
      <header>
        <div className="wrap flex items-center gap-3">
          <button className="brand mr-auto" onClick={() => browse("")}>
            <Emblem />
            Our Family Album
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
        <div className="flex flex-wrap items-center gap-2 mt-5">
          <button className="outline mr-auto" onClick={() => open("spaces")}>
            <Users size={17} />
            {data.current.name} · Switch
            {pending.length ? " (" + pending.length + ")" : ""}
          </button>
          {(owner || data.drive?.transfer) && (
            <button className="outline" onClick={() => open("storage")}>
              {owner ? "Storage & recovery" : "Accept ownership"}
            </button>
          )}
        </div>
        {pending.length > 0 && (
          <button onClick={() => open("spaces")}>
            Review family invitations ({pending.length})
          </button>
        )}
        {owner &&
          data.drive?.connected &&
          (data.drive.failed ||
            !data.drive.backed ||
            Date.parse(data.drive.backed) < Date.now() - 36 * 3600000) && (
            <div role="status" className="storage-card mt-4">
              <p>
                {data.drive.failed
                  ? "The last backup failed. Check Drive and retry."
                  : data.drive.backed
                    ? "No recent backup. Check your Drive connection."
                    : "No metadata backup yet. Open Storage & recovery to save one."}
              </p>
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
        <nav className="flex gap-2 overflow-auto py-5">
          <button className={!current ? "tab" : ""} onClick={() => browse("")}>
            All Memories
          </button>
          {data.albums.map((a) => (
            <button
              className={album === a.id ? "tab" : ""}
              key={a.id}
              onClick={() => browse(a.id)}
            >
              {a.title}
              {data.links?.includes(a.id) && (
                <Share2 size={15} aria-label="Shared album" />
              )}
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-3 my-7">
          <div className="mr-auto">
            <h1>{current?.title || "All Memories"}</h1>
            <p>
              {total} {total === 1 ? "photo" : "photos"} · Latest uploads first
            </p>
            {current && shared && (
              <p className="text-[#91452c] mt-2">
                A guest link is active for this album.
              </p>
            )}
          </div>
          {admin && newAlbum}
          {current && admin && (
            <button className="outline" onClick={() => open("share")}>
              <Share2 size={17} />
              Share album
            </button>
          )}
          {current && !!photos.length && (
            <button
              className="outline"
              disabled={!!busy}
              onClick={() => download()}
            >
              <Download size={18} />
              Download ZIP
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
                  "Remove this album and delete its comments? Drive files will move to Trash.",
                )
              }
            >
              <Trash2 size={19} />
            </button>
          )}
        </div>
        {!panel && !photo && status}
        {!photos.length ? (
          <div className="empty">
            <BookOpen size={42} />
            <h2>Your first memory goes here</h2>
            {upload}
          </div>
        ) : (
          <div className="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-6">
            {photos.map((p) => (
              <button
                key={p.id}
                className="print"
                onClick={() => {
                  warn("");
                  view(p.id);
                }}
              >
                <img
                  loading="lazy"
                  src={url(p) + "&thumb"}
                  alt={p.caption || "Family photo"}
                />
                <span>{date(p.taken_at || p.created_at)}</span>
                {p.caption && <p>{p.caption}</p>}
              </button>
            ))}
          </div>
        )}
        {photos.length < total && (
          <button disabled={!!busy} className="outline" onClick={() => more()}>
            Load more photos ({photos.length} of {total})
          </button>
        )}
      </main>
      {panel && (
        <Modal close={() => open()}>
          {panel === "share" && current && admin && (
            <ShareAlbum album={current} family={family} />
          )}
          {panel === "spaces" && families}
          {panel === "storage" && (owner || data.drive?.transfer) && (
            <Storage data={data} act={act} archive={archive} />
          )}
          {panel === "album" && (
            <form onSubmit={submit("album")}>
              <h2>New album</h2>
              <label>
                Album title
                <input
                  required
                  name="title"
                  maxLength={100}
                  placeholder="Summer reunion"
                />
              </label>
              <button className="primary">Create album</button>
            </form>
          )}
          {panel === "family" && (
            <>
              <h2>Family access</h2>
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
                    {a.title} · Manage link
                  </button>
                ))}
              <p>
                Invite a Google email for seven days. Share the sign-in link
                privately. Only the matching account can accept.
              </p>
              <form onSubmit={submit("invite")}>
                <input
                  type="email"
                  name="email"
                  aria-label="Google email"
                  placeholder="Google email"
                  required
                />
                <select name="role" aria-label="Role">
                  <option value="member">Member</option>
                  {owner && <option value="admin">Admin</option>}
                </select>
                <button className="primary">Add email</button>
              </form>
              <button
                className="outline mt-4"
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
                <div
                  key={i.email}
                  className="flex justify-between items-center py-3 border-b border-stone-200"
                >
                  <div>
                    {i.email}
                    <p>
                      {i.role}{" "}
                      {i.expires_at && " · Invite until " + date(i.expires_at)}
                    </p>
                  </div>
                  {i.role !== "owner" &&
                    (owner || i.role === "member") &&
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
              <h2>Add photos</h2>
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
                      {data.albums.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title}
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
                    Choose photos or drop them here
                    <small>JPEG, PNG, WebP, HEIC · 25 MB each</small>
                    <input
                      className="sr-only"
                      type="file"
                      multiple
                      accept={formats.join(",")}
                      onChange={(e) => {
                        add(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {files.map((f, i) => (
                    <button
                      type="button"
                      key={i}
                      disabled={!!busy}
                      onClick={() => choose(files.filter((_, n) => n !== i))}
                    >
                      <X size={15} />
                      {f.name}
                    </button>
                  ))}
                  <label>
                    Caption for these photos (optional)
                    <input name="caption" maxLength={500} />
                  </label>
                  <p>
                    Original files, including possible GPS location, go to the
                    family owner’s Drive. Relatives see copies with metadata
                    removed.
                  </p>
                  <button
                    className="primary"
                    disabled={!files.length || !!busy}
                  >
                    Upload {files.length || ""}{" "}
                    {files.length === 1 ? "photo" : "photos"}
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
          <div className="viewer">
            <button className="exit" onClick={() => open()}>
              <ArrowLeft />
              Back
            </button>
            <img src={url(photo)} alt={photo.caption || "Family photo"} />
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
          <aside key={photo.id}>
            <h2>{data.albums.find((a) => a.id === photo.album_id)?.title}</h2>
            <strong>{photo.profiles.display_name}</strong> ·{" "}
            {photo.profiles.relationship}
            <p>Uploaded {date(photo.created_at)}</p>
            {photo.taken_at && <p>Taken {date(photo.taken_at)}</p>}
            {canEdit ? (
              <details>
                <summary>{photo.caption || "Add caption"} · Edit</summary>
                <form onSubmit={submit("caption", photo.id)}>
                  <textarea
                    aria-label="Caption"
                    name="caption"
                    defaultValue={photo.caption}
                    maxLength={500}
                  />
                  <button className="outline">Save caption</button>
                </form>
              </details>
            ) : (
              <p>{photo.caption}</p>
            )}
            <div className="flex flex-wrap gap-2 py-4">
              <a className="outline" download href={url(photo) + "&download"}>
                <Download size={17} />
                Download
              </a>
              {canEdit && (
                <button
                  aria-label="Delete photo"
                  onClick={() =>
                    remove(
                      "deletePhoto",
                      photo.id,
                      "Remove this photo and delete its comments? Drive files will move to Trash.",
                    )
                  }
                >
                  <Trash2 size={18} />
                </button>
              )}
              {upload}
            </div>
            {status}
            <h3>Family comments</h3>
            {notes.map((n) => (
              <div key={n.id} className="my-4">
                <strong>{n.profiles.display_name}</strong>
                <small> · {date(n.created_at)}</small>
                <p>{n.body}</p>
              </div>
            ))}
            <form onSubmit={submit("comment", photo.id)}>
              <textarea
                required
                name="body"
                placeholder="Write a comment…"
                aria-label="Comment"
                maxLength={1500}
              />
              <button className="primary">Post comment</button>
            </form>
          </aside>
        </Modal>
      )}
    </>
  );
}
