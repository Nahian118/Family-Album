import Info from "../Info";
export const metadata = { title: "Privacy policy · MemoryLane" };
export default function Privacy() {
  return (
    <Info>
      <h1>Privacy policy</h1>
      <p>MemoryLane · 30 December 2026</p>
      <h2>Signing in and joining a family</h2>
      <p>
        Supabase uses your Google account identity and verified email to check
        invitations. Session cookies keep you signed in. A sign-in can create an
        authentication record even if you cannot enter a family. We store
        invitations, membership, your display name and relationship, and the
        captions, dates and comments you add. Family members see your profile
        and contributions. Owners and admins see membership emails. Invitations
        expire after seven days. Expired invitations can remain in the admin
        list until removed.
      </p>
      <p>
        Album contributors see selected albums, including previews, captions,
        dates and uploader profiles. They can add photos and videos and edit or
        delete their own uploads made during their current access. We store the
        album selection and any end date. Lifetime access continues until
        revoked. Removing access leaves shared items in the album.
      </p>
      <h2>Photos, videos and Google Drive</h2>
      <p>
        The owner authorizes access to files the app creates or that they select
        through Google. We use the connected account email, storage usage,
        folder and file identifiers and an encrypted refresh token to organize
        files, display photos and videos and run backups. The app saves original
        photos and videos, including any GPS data, and processed copies on the
        owner’s Drive. The app removes embedded metadata from playback and
        viewing copies. It separately displays photo details such as capture
        time, camera, dimensions and GPS location to people with access,
        including guests. Uploaders and admins can edit these details.
        A nominated admin who accepts a transfer can copy originals to their
        Drive. The former owner keeps their files.
      </p>
      <h2>Processing and storage</h2>
      <p>
        Vercel runs the app. A separate worker temporarily stores videos on disk
        while preparing playback versions. Large video uploads go to Google
        Drive in chunks. Guest video playback uses a one-hour cookie to check
        access. Supabase stores records, private thumbnails and older photos or
        previews that remain there. New screen-sized previews and video playback
        copies are stored in Drive. Thumbnails and older Supabase previews can
        still be viewed after Drive is disconnected, including through active
        guest links. Stop sharing to revoke those links. Larger photo uploads
        pass through private temporary storage. The app removes the temporary
        file after retrieval. A daily task checks for abandoned uploads older
        than two hours. These can remain for about 26 hours or longer if a job
        is delayed or fails. Technical logs and short-lived request counters
        help us diagnose failures and limit abuse. We do not sell Google data or
        use it for advertising. Our use of Google API data follows the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including Limited Use requirements.
      </p>
      <h2>Sharing outside the family</h2>
      <p>
        Anyone with an active guest link and any required password can see the
        album title, album memory, previews, captions and dates. Admins can
        include future uploads. For links without passwords, messaging services
        can display and cache the album title and up to three thumbnails. Links
        can be forwarded and photos and videos saved, even with downloads
        switched off. Revocation or expiry stops new requests. It cannot recall
        saved copies.
      </p>
      <h2>Retention and deletion</h2>
      <p>
        We keep album records until deleted. You can delete your uploads or ask
        an admin to remove content or access. Deletion queues files for cleanup,
        including moving connected Drive copies to Trash. Disconnected storage
        can delay cleanup. Daily metadata snapshots include membership emails,
        profiles associated with contributions, captions, comments and file
        references. New snapshots rotate across seven days, four weeks and
        twelve months when backups succeed. Earlier backups, copies on other
        drives and downloaded archives may remain until their holders remove
        them.
      </p>
      <p className="mt-4">
        Disconnect in Storage &amp; recovery to clear the stored Drive token.
        You can also{" "}
        <a href="https://myaccount.google.com/connections">
          revoke Google access
        </a>
        . Neither action deletes existing Drive files. For account deletion,
        access to your data or corrections, contact us below using your sign-in
        email.
      </p>
    </Info>
  );
}
