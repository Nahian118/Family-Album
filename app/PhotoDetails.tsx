import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  Ellipsis,
  RotateCcw,
  RotateCw,
  Download,
  FolderInput,
  Plus,
  Trash2,
  Pencil,
  Send,
  RefreshCw,
} from "lucide-react";
import type { Family, Photo, Note } from "../lib/types";
import { dayLabel, memoryDay } from "../lib/memory";
import { albumPath, treeOrderAlbums } from "../lib/albums";
import {
  InfoFields,
  InfoList,
  MemoryLocation,
  usePhotoInfo,
} from "./PhotoInfo";

type Props = {
  photo: Photo;
  data: Family;
  notes: Note[];
  busy: boolean;
  editable: boolean;
  overVideoLimit: boolean;
  submit: (
    action: string,
    id: string,
  ) => (e: FormEvent<HTMLFormElement>) => void;
  rotate: (p: Photo, degrees: number) => void;
  add: () => void;
  remove: () => void;
  children: ReactNode;
};

export default function PhotoDetails({
  photo,
  data,
  notes,
  busy,
  editable,
  overVideoLimit,
  submit,
  rotate,
  add,
  remove,
  children,
}: Props) {
  const [menu, toggle] = useState(false);
  const [action, choose] = useState<"edit" | "move" | "sync">("edit");
  const actions = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDetailsElement>(null);
  const admin = data.me.admin;
  const contributor = data.current?.role === "contributor";
  const dated = photo.memory_date || photo.taken_at;
  const lookup = usePhotoInfo(
    photo.is_video || photo.info ? undefined : photo.id,
  );
  const info = photo.info ?? lookup.info;
  const title =
    albumPath(data.albums, photo.album_id) ||
    data.albums.find((a) => a.id === photo.album_id)?.title;
  function show(form: typeof action) {
    choose(form);
    editor.current!.open = true;
    requestAnimationFrame(() =>
      editor.current
        ?.querySelector<HTMLElement>("textarea,select,button")
        ?.focus(),
    );
  }
  useEffect(() => {
    if (!menu) return;
    function dismiss(e: Event) {
      if (!actions.current?.contains(e.target as Node)) toggle(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        toggle(false);
        actions.current?.querySelector("button")?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  return (
    <aside className="photo-details">
      <div className="detail-heading">
        <h2>{title}</h2>
        <div ref={actions}>
          <button
            className="more-actions"
            aria-label={photo.is_video ? "Video options" : "Photo options"}
            aria-expanded={menu}
            onClick={() => toggle(!menu)}
          >
            <Ellipsis size={23} />
          </button>
          {menu && (
            <div
              aria-hidden="true"
              className="options-shade"
              onClick={() => toggle(false)}
            />
          )}
          {menu && (
            <div className="photo-options" onClick={() => toggle(false)}>
              {editable && (
                <button onClick={() => show("edit")}>
                  <Pencil />
                  {photo.caption ? "Edit memory" : "Write a memory"}
                </button>
              )}
              {admin && (
                <>
                  {photo.drive_sync_pending ? (
                    <button onClick={() => show("sync")}>
                      <RefreshCw />
                      Retry Drive sync
                    </button>
                  ) : (
                    <button onClick={() => show("move")}>
                      <FolderInput />
                      Move to album
                    </button>
                  )}
                  {!photo.is_video && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() => rotate(photo, -90)}
                      >
                        <RotateCcw />
                        Rotate left
                      </button>
                      <button disabled={busy} onClick={() => rotate(photo, 90)}>
                        <RotateCw />
                        Rotate right
                      </button>
                    </>
                  )}
                </>
              )}
              {!contributor && (
                <a download href={"/api?photo=" + photo.id + "&download"}>
                  <Download />
                  Download
                </a>
              )}
              {photo.is_video && data.current?.role === "owner" && (
                <a download href={"/api?photo=" + photo.id + "&original"}>
                  <Download />
                  Download original
                </a>
              )}
              <button onClick={add}>
                <Plus />
                Add Photos & Videos
              </button>
              {editable && (
                <button className="delete-option" onClick={remove}>
                  <Trash2 />
                  Delete {photo.is_video ? "video" : "photo"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="photo-date">{dayLabel(memoryDay(photo), !dated)}</div>
      {photo.caption.trim() && <p className="memory-story">{photo.caption}</p>}
      <MemoryLocation location={info?.location} caption={photo.caption} />
      <section
        className="photo-facts"
        aria-label={photo.is_video ? "Video details" : "Photo details"}
      >
        {info && <InfoList info={info} />}
        <div className="byline">
          Uploaded by <strong>{photo.profiles.display_name}</strong>
          {photo.profiles.relationship && " · " + photo.profiles.relationship}
        </div>
        {dated && (
          <small>
            Uploaded{" "}
            {new Date(photo.created_at).toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </small>
        )}
        {info === null && (
          <button type="button" onClick={lookup.retry}>
            Retry loading photo details
          </button>
        )}
      </section>
      {photo.is_video && editable && overVideoLimit && (
        <div className="trim-warning" role="status">
          <strong>This video is longer than 1 minute.</strong>
          <p>
            You can keep watching the full video. To add a shorter copy, select
            the file on your device and choose Trim. The original stays in the
            album.
          </p>
          {data.drive?.connected && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={add}
            >
              Add a shorter copy
            </button>
          )}
        </div>
      )}
      {editable && (!photo.is_video || !photo.caption.trim()) && (
        <button className="write-memory" onClick={() => show("edit")}>
          <Pencil size={15} />
          {photo.is_video ? "Write a memory" : "Edit photo details"}
        </button>
      )}
      <details className="photo-editor" ref={editor}>
        <summary hidden>Photo editor</summary>
        {action === "edit" && editable && (
          <form onSubmit={submit("caption", photo.id)}>
            <label>
              Caption <small>· optional</small>
              <textarea
                aria-label="Caption"
                name="caption"
                maxLength={500}
                defaultValue={photo.caption}
              />
            </label>
            <label>
              Memory date
              <input
                type="date"
                aria-label="Memory date"
                name="memory_date"
                max="9999-12-31"
                defaultValue={
                  photo.memory_date || photo.taken_at?.slice(0, 10) || ""
                }
              />
            </label>
            <small>
              Leave blank to use the{" "}
              {photo.taken_at ? "camera date" : "upload date"}.
            </small>
            {!photo.is_video && info && (
              <InfoFields key={JSON.stringify(info)} info={info} />
            )}
            <button className="primary" disabled={busy}>
              Save memory
            </button>
          </form>
        )}
        {admin &&
          action === "move" &&
          (data.albums.length < 2 ? (
            <p>Create another album first.</p>
          ) : (
            <form onSubmit={submit("movePhoto", photo.id)}>
              <input type="hidden" name="source" value={photo.album_id} />
              <label>
                Move to album
                <select
                  required
                  aria-label="Destination album"
                  name="destination"
                  defaultValue=""
                >
                  <option disabled value="">
                    Choose an album
                  </option>
                  {treeOrderAlbums(data.albums)
                    .filter(({ album: a }) => a.id !== photo.album_id)
                    .map(({ album: a, path }) => (
                      <option key={a.id} value={a.id}>
                        {path}
                      </option>
                    ))}
                </select>
              </label>
              <button className="primary" disabled={busy}>
                Move {photo.is_video ? "video" : "photo"}
              </button>
            </form>
          ))}
        {admin && action === "sync" && photo.drive_sync_pending && (
          <form onSubmit={submit("syncPhoto", photo.id)}>
            <button className="primary" disabled={busy}>
              Retry Drive sync
            </button>
          </form>
        )}
        <button onClick={() => (editor.current!.open = false)}>Cancel</button>
      </details>
      {admin && photo.drive_sync_pending && (
        <p>Drive sync pending. Choose Retry Drive sync in Photo options.</p>
      )}
      {children}
      {!contributor && (
        <section className="discussion">
          <h3>
            Family comments{notes.length > 0 && " (" + notes.length + ")"}
          </h3>
          {notes.map((n) => (
            <div key={n.id}>
              <strong>{n.profiles.display_name}</strong>{" "}
              <small>
                {new Date(n.created_at).toLocaleDateString("en-GB")}
              </small>
              <p>{n.body}</p>
            </div>
          ))}
          <form onSubmit={submit("comment", photo.id)}>
            <textarea
              rows={1}
              required
              placeholder="Write a comment…"
              aria-label="Comment"
              name="body"
              maxLength={1500}
            />
            <button aria-label="Post comment" disabled={busy}>
              <Send size={18} />
            </button>
          </form>
        </section>
      )}
    </aside>
  );
}
