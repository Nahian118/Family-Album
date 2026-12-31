import { useEffect, useState } from "react";
import { Family } from "../lib/types";
import { HardDrive, Archive, Download } from "lucide-react";
export default function Storage({
  data,
  act,
  archive,
}: {
  data: Family;
  act: (action: string, id?: string) => void;
  archive: () => void;
}) {
  const [quota, setQuota] = useState<{ usage: number; limit: number }>(),
    [failed, warn] = useState(false);
  const drive = data.drive!,
    space = data.current!,
    owner = space.role === "owner",
    transfer = drive.transfer;
  const connect = "/api/drive?family=" + space.id;
  useEffect(() => {
    if (!owner || !drive.connected) return;
    const controller = new AbortController();
    setQuota(undefined);
    warn(false);
    fetch("/api?family=" + space.id + "&quota", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw Error();
        setQuota(await res.json());
      })
      .catch(() => {
        if (!controller.signal.aborted) warn(true);
      });
    return () => controller.abort();
  }, [space.id, drive.connected, owner, drive.backed, drive.failed]);
  const gb = (n: number) => (n / 1e9).toFixed(2) + " GB";
  if (!owner)
    return (
      <>
        <h2>Take over storage</h2>
        <p>
          The owner has nominated you to manage {space.name}. Connecting your
          Drive creates a private folder. Starting the transfer copies all
          original files including location metadata to your account. The
          previous owner keeps their copies and becomes an admin when copying
          finishes.
        </p>
        {transfer?.ready ? (
          <button className="primary mt-4" onClick={() => act("transfer")}>
            Copy files and accept ownership
          </button>
        ) : (
          <a className="primary mt-4" href={connect}>
            Connect your Google Drive
          </a>
        )}
      </>
    );
  return (
    <div className="storage-panel">
      <h2>Storage & recovery</h2>
      <div className="storage-card">
        <strong>
          <HardDrive size={20} />{" "}
          <span>
            Google Drive ·{" "}
            {failed
              ? "Check connection"
              : drive.connected
                ? quota
                  ? "Connected"
                  : "Checking…"
                : "Disconnected"}
          </span>
        </strong>
        <p>
          {drive.account || "Only the family owner needs to connect Drive."}
        </p>
        {drive.folder && <p>{drive.folder}</p>}
        {quota && (
          <>
            <p>
              {gb(quota.usage)} used {quota.limit && "of " + gb(quota.limit)}
            </p>
            {quota.limit && <progress value={quota.usage} max={quota.limit} />}
            {quota.usage >= quota.limit * 0.85 && (
              <p role="alert">
                Your Google account is nearly full. Free up space before
                uploading more.
              </p>
            )}
          </>
        )}
        {failed && (
          <p role="alert">
            Check that the family folder is private and still in Drive.
            Reconnect the same account and run a metadata backup to verify
            recovery.
          </p>
        )}
        <p>
          Connecting allows this app to manage files it creates and folders you
          select.{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        </p>
        <a className="primary" href={connect}>
          {drive.account
            ? "Reconnect the same account"
            : "Connect Google Drive"}
        </a>
        {drive.connected && (
          <>
            <a className="outline" href={"/choose?family=" + space.id}>
              Move archive
            </a>
            <button
              onClick={() =>
                confirm(
                  "Disconnect Drive? Drive previews, videos, downloads and backups will pause. Thumbnails and any older Supabase previews may still be visible through active guest links.",
                ) && act("disconnect")
              }
            >
              Disconnect
            </button>
          </>
        )}
      </div>
      <p>
        New family spaces use one private Family Albums folder per Drive
        account. Each album gets a subfolder with its first upload. Originals
        may contain GPS coordinates. People with access, including guests, can
        see the saved location and camera details beside the photo.
      </p>
      {drive.connected && (
        <>
          <h3>Photo previews</h3>
          <p>
            New photo previews are saved in Google Drive. Small thumbnails stay
            in Supabase for fast browsing.
          </p>
          <p>
            Move older previews for this family to free Supabase storage. Keep
            this window open. You can rerun the check if interrupted.
          </p>
          {transfer ? (
            <p>Finish or cancel the transfer before moving previews.</p>
          ) : (
            <button
              className="outline"
              onClick={() => {
                if (
                  confirm(
                    "Move photo previews to Google Drive for this family? Each Supabase preview is removed only after verifying the Drive copy. Originals and thumbnails stay in place.",
                  )
                )
                  act("movePreviews");
              }}
            >
              Move previews to Drive
            </button>
          )}
          <h3>Metadata backups</h3>
          {drive.failed && (
            <p role="alert">
              Backup failed on {new Date(drive.failed).toLocaleString()}. Check
              space and permissions, then retry below.
            </p>
          )}
          <p>
            The daily task saves and checks family records on this same Drive.
            It keeps the latest snapshot for each of 7 days, 4 weeks and 12
            months. Photos and videos need a separate copy.
          </p>
          <p>
            Last metadata backup ·{" "}
            {drive.backed
              ? new Date(drive.backed).toLocaleString()
              : "None yet"}
          </p>
          <button className="outline" onClick={() => act("backup")}>
            <Archive size={17} />
            Back up metadata to Drive
          </button>
          <h3>Independent copy</h3>
          <button className="outline" onClick={archive}>
            <Download size={17} />
            Download family archive
          </button>
          <p>
            Includes private originals and family records. Videos download
            separately. Save the files somewhere secure outside this Drive. For
            large exports, keep this window open and download every ZIP part.
            Each contains family.json. Check the original files open offline.
          </p>
          <details>
            <summary>Existing Supabase photos</summary>
            <p>
              Copy earlier full-size JPEGs to Drive. Those uploads have no
              unprocessed originals.
            </p>
            <button className="outline" onClick={() => act("migrate")}>
              Copy remaining photos
            </button>
          </details>
          <h3>Transfer ownership</h3>
          {transfer ? (
            <>
              <p>
                Waiting for {transfer.manager}. Files already copied remain with
                the recipient if you cancel.
              </p>
              <button
                onClick={() =>
                  confirm("Cancel the transfer?") && act("cancelTransfer")
                }
              >
                Cancel transfer
              </button>
            </>
          ) : (
            <>
              <p>
                Choose a trusted admin. They can copy private originals into
                their own Drive and become owner. Your previous archive stays in
                your account.
              </p>
              {data.invites
                .filter((i) => i.role === "admin" && !i.expires_at)
                .map((i) => (
                  <button
                    key={i.email}
                    className="outline"
                    onClick={() =>
                      confirm(
                        "Authorize " +
                          i.email +
                          " to copy all originals and take ownership?",
                      ) && act("nominate", i.email)
                    }
                  >
                    {i.email}
                  </button>
                ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
