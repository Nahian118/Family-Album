import { useEffect, useState } from "react";
import { Copy, Link2, LockKeyhole, ExternalLink } from "lucide-react";
type Link = { url: string | null; qr?: string };
export default function ShareAlbum({
  album,
  family,
}: {
  album: { id: string; title: string };
  family: string;
}) {
  const [link, setLink] = useState<Link>(),
    [busy, setBusy] = useState(true),
    [error, warn] = useState(""),
    [message, notice] = useState("");
  async function change(action: string, signal?: AbortSignal) {
    setBusy(true);
    warn("");
    notice("");
    try {
      const body = new FormData();
      body.set("family", family);
      body.set("id", album.id);
      body.set("action", action);
      const res = await fetch("/api", { method: "POST", body, signal });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      if (!signal?.aborted) setLink(data);
    } catch {
      if (!signal?.aborted) {
        setLink(undefined);
        warn("Unable to confirm access. Please check again.");
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void change("shareStatus", controller.signal);
    return () => controller.abort();
  }, [family, album.id]);
  return (
    <section className="space-y-4">
      <h2>Share album</h2>
      <strong>{album.title}</strong>
      <p>
        Anyone with the link can view and save photos, captions and dates,
        including future additions. No sign-in is required. Comments, profiles
        and original files stay private.
      </p>
      {busy ? (
        <p role="status">Checking access…</p>
      ) : link?.url ? (
        <>
          <div className="flex items-center gap-2 text-[#8a432c]">
            <Link2 size={19} />
            Anyone with the link
          </div>
          <img
            className="mx-auto w-44"
            alt="Scan to open the shared album"
            src={link.qr}
          />
          <input
            aria-label="Album link"
            readOnly
            value={link.url}
            onFocus={(e) => e.target.select()}
          />
          <div className="flex flex-wrap gap-2">
            <button
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link.url!);
                  notice("Link copied.");
                } catch {
                  notice("Select the link above and copy it manually.");
                }
              }}
            >
              <Copy size={16} />
              Copy link
            </button>
            <a
              className="outline"
              href={link.url}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={16} />
              Preview
            </a>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() =>
                confirm("Disable the current link and generate a new one?") &&
                change("replaceShare")
              }
            >
              Replace link
            </button>
            <button
              className="text-red-800"
              onClick={() =>
                confirm(
                  "Stop sharing? Previously saved photos cannot be recalled.",
                ) && change("revokeShare")
              }
            >
              Stop sharing
            </button>
          </div>
        </>
      ) : link ? (
        <>
          <div className="flex items-center gap-2">
            <LockKeyhole size={17} />
            Private to family
          </div>
          <button className="primary" onClick={() => change("enableShare")}>
            <Link2 size={17} />
            Enable anyone with the link
          </button>
        </>
      ) : (
        <button className="outline" onClick={() => change("shareStatus")}>
          Check again
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
