import { useEffect, useState } from "react";
import { Copy, Link2, LockKeyhole, ExternalLink, Share2 } from "lucide-react";
type Link = {
  url: string | null;
  qr?: string;
  cover?: string;
  expires?: string;
  future?: boolean;
  downloads?: boolean;
  protected?: boolean;
};
export default function ShareAlbum({
  album,
  family,
  invite,
  onChange,
}: {
  album: { id: string; title: string };
  family: string;
  invite?: () => void;
  onChange: (shared: boolean) => void;
}) {
  const [link, setLink] = useState<Link>(),
    [busy, setBusy] = useState(true),
    [error, warn] = useState(""),
    [message, notice] = useState("");
  const [duration, durationSet] = useState("7"),
    [until, setUntil] = useState(""),
    [password, setPassword] = useState(""),
    [future, setFuture] = useState(false),
    [downloads, setDownloads] = useState(false);
  async function change(action: string, signal?: AbortSignal) {
    setBusy(true);
    warn("");
    notice("");
    try {
      const body = new FormData();
      body.set("family", family);
      body.set("id", album.id);
      body.set("action", action);
      if (action === "enableShare" || action === "replaceShare") {
        const expires =
          duration === "custom"
            ? Date.parse(until)
            : Date.now() + Number(duration) * 86400000;
        if (duration !== "never" && !(expires > Date.now())) {
          warn("Choose a future time.");
          return;
        }
        if (password && password.length < 8) {
          warn("Use at least eight characters.");
          return;
        }
        body.set(
          "expires",
          duration === "never" ? "never" : new Date(expires).toISOString(),
        );
        body.set("password", password);
        body.set("future", String(future));
        body.set("downloads", String(downloads));
      }
      const res = await fetch("/api", { method: "POST", body, signal });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      if (!signal?.aborted) {
        setLink(data);
        onChange(!!data.url);
        setPassword("");
        setFuture(false);
        setDownloads(false);
        durationSet("7");
      }
    } catch (e) {
      if (!signal?.aborted) {
        setLink(undefined);
        warn(
          e instanceof Error && e.message.includes("Too many")
            ? e.message
            : "Unable to confirm access. Please check again.",
        );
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
  const title = link?.protected ? "Shared family album" : album.title;
  const intro = link?.protected
    ? "I’m sharing a password-protected album on MemoryLane. I’ll send the password separately."
    : "Here’s our family album “" +
      album.title +
      "” on MemoryLane. No sign-in needed.";
  const invitation = intro + "\n" + (link?.url || "");
  async function shareInvite() {
    if (!link?.url) return;
    try {
      if (navigator.share) {
        await navigator.share({ title, text: intro, url: link.url });
        return;
      }
      await navigator.clipboard.writeText(invitation);
      notice("Invitation and link copied.");
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        notice("Use Copy link to share manually.");
    }
  }
  const settings = (
    <div className="share-settings">
      <label>
        Link expires
        <select value={duration} onChange={(e) => durationSet(e.target.value)}>
          <option value="1">In 24 hours</option>
          <option value="7">In 7 days</option>
          <option value="30">In 30 days</option>
          <option value="custom">Choose date and time</option>
          <option value="never">Never</option>
        </select>
      </label>
      {duration === "custom" && (
        <input
          aria-label="Expiration date"
          type="datetime-local"
          value={until}
          onChange={(e) => setUntil(e.target.value)}
        />
      )}
      <label>
        Optional password
        <input
          type="password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <p className="text-sm">
        {password
          ? "The link preview hides the title and photos."
          : "Messaging apps can display and keep the album title and up to three thumbnails. Set a password to hide them."}
      </p>
      <label>
        <input
          type="checkbox"
          checked={future}
          onChange={(e) => setFuture(e.target.checked)}
        />{" "}
        Include future uploads
      </label>
      <label>
        <input
          type="checkbox"
          checked={downloads}
          onChange={(e) => setDownloads(e.target.checked)}
        />{" "}
        Show preview download button
      </label>
    </div>
  );
  return (
    <section className="share-panel">
      <h2>Share album</h2>
      {!link?.url && <strong>{album.title}</strong>}
      {invite && (
        <>
          <button className="outline" onClick={invite}>
            Invite contributors
          </button>
          <h3>View-only guest link</h3>
        </>
      )}
      {!link?.url && (
        <p>
          Guests can read the album memory, see photo details including GPS
          locations, and save photos and videos, even with
          downloads hidden. Comments, profiles and originals stay private.
        </p>
      )}
      {busy ? (
        <p role="status">Checking access…</p>
      ) : link?.url ? (
        <>
          <div className="flex items-center gap-2 text-[#8a432c]">
            <Link2 size={19} />
            {link.protected
              ? "Password-protected link"
              : "Anyone with the link"}
          </div>
          <p>
            {link.expires
              ? "Expires " + new Date(link.expires).toLocaleString()
              : "No expiry"}{" "}
            · {link.protected ? "Password required" : "No password"} ·{" "}
            {link.future ? "Includes future uploads" : "Existing items only"} ·
            Downloads {link.downloads ? "on" : "off"}
          </p>
          <div className="share-card">
            {link.cover && (
              <img
                src={link.cover}
                alt={
                  link.protected ? "MemoryLane" : "Preview of " + album.title
                }
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
              />
            )}
            <div>
              <small>MemoryLane · {new URL(link.url).hostname}</small>
              <h3>{title}</h3>
              <p>
                {link.protected
                  ? "Password required"
                  : "Family album · No sign-in needed"}
              </p>
            </div>
          </div>
          <p className="text-sm">{intro}</p>
          <button className="primary" onClick={shareInvite}>
            <Share2 size={17} />
            Share invitation
          </button>
          <input
            aria-label="Album link"
            readOnly
            value={link.url}
            onFocus={(e) => e.target.select()}
          />
          <div className="share-actions">
            <button
              className="outline"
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
          <details>
            <summary>Show QR code</summary>
            <img
              className="mx-auto w-44"
              alt="Scan to open the shared album"
              src={link.qr}
            />
          </details>
          <details>
            <summary>Replace link and choose new settings</summary>
            {settings}
            <button
              onClick={() =>
                confirm("Disable the current link and generate a new one?") &&
                change("replaceShare")
              }
            >
              Replace link
            </button>
          </details>
          <div>
            <button
              className="text-red-800"
              onClick={() =>
                confirm(
                  "Stop sharing? Previously saved items cannot be recalled.",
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
          {settings}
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
