"use client";
import Script from "next/script";
import { useState } from "react";
import Emblem from "../Emblem";
export default function Choose() {
  const [auth, setAuth] = useState(false),
    [picker, setPicker] = useState(false),
    [error, warn] = useState("");
  function failed() {
    warn(
      "Could not select this folder. Use the connected Google account and an unshared folder you own.",
    );
  }
  function open() {
    const google = (window as any).google;
    const family = new URLSearchParams(location.search).get("family") || "";
    const client = google.accounts.oauth2.initTokenClient({
      client_id: process.env.NEXT_PUBLIC_DRIVE_CLIENT_ID,
      scope: "https://www.googleapis.com/auth/drive.file",
      error_callback: failed,
      callback: (result: any) => {
        if (!result.access_token) return failed();
        const p = google.picker;
        const view = new p.DocsView(p.ViewId.FOLDERS)
          .setIncludeFolders(true)
          .setSelectFolderEnabled(true)
          .setOwnedByMe(true);
        new p.PickerBuilder()
          .addView(view)
          .setDeveloperKey(process.env.NEXT_PUBLIC_PICKER_KEY)
          .setAppId(process.env.NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER)
          .setOAuthToken(result.access_token)
          .setCallback(async (message: any) => {
            if (message.action !== p.Action.PICKED) return;
            if (
              !confirm(
                "Move the entire Family Albums folder, including other family spaces on this Drive, into this private folder?",
              )
            )
              return;
            const body = new FormData();
            body.set("family", family);
            body.set("action", "move");
            body.set("id", message.docs[0].id);
            try {
              const res = await fetch("/api", { method: "POST", body });
              if (!res.ok) return failed();
              location.replace(
                "/?drive=moved&family=" + encodeURIComponent(family),
              );
            } catch {
              failed();
            }
          })
          .build()
          .setVisible(true);
      },
    });
    client.requestAccessToken({ prompt: "select_account" });
  }
  return (
    <main className="wrap max-w-xl py-20 grid gap-6">
      <Emblem />
      <h1>Move your archive</h1>
      <p>
        Choose a private folder outside the archive. This moves Family Albums
        and all family spaces inside it together. Existing files in the
        destination stay outside the album. Older standalone archives move
        individually.
      </p>
      <Script
        src="https://accounts.google.com/gsi/client"
        onReady={() => setAuth(true)}
        onError={failed}
      />
      <Script
        src="https://apis.google.com/js/api.js"
        onReady={() =>
          (window as any).gapi.load("picker", () => setPicker(true))
        }
        onError={failed}
      />
      {process.env.NEXT_PUBLIC_PICKER_KEY &&
      process.env.NEXT_PUBLIC_DRIVE_CLIENT_ID &&
      process.env.NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER ? (
        <button disabled={!auth || !picker} className="primary" onClick={open}>
          Choose folder with Google
        </button>
      ) : (
        <p role="alert">
          Configure Google Picker in the deployment settings first.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <a href="/">Back to my families</a>
    </main>
  );
}
