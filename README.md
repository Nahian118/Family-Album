# MemoryLane

A private Next.js 15 App Router album using Tailwind CSS 4, Supabase and Google Drive. The public cover uses generated artwork. Family uploads never belong in `public/`.

## Start locally

Use Node.js 22 LTS with npm. In PowerShell on the original development machine, this session also has a portable runtime. If Node is missing from PATH, run the following from the project directory.

```powershell
$env:Path = "$(Resolve-Path .runtime/node-v22.24.0-win-x64);$env:Path"
```

```powershell
npm.cmd ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm.cmd run dev
```

Open [localhost](http://localhost:3000). With empty credentials, the login page works and access stays closed. Stop the server with Ctrl+C before changing configuration. On macOS or Linux use npm and cp in place of npm.cmd and Copy-Item.

## Create the family space

1. Create a dedicated Supabase project. In SQL Editor run [001](supabase/migrations/001_family.sql), [002](supabase/migrations/002_spaces.sql), [003](supabase/migrations/003_safety.sql), [004](supabase/migrations/004_memories.sql), [005](supabase/migrations/005_album_contributors.sql), [006](supabase/migrations/006_organize.sql), [007](supabase/migrations/007_nested_albums.sql), [008](supabase/migrations/008_video.sql), [009](supabase/migrations/009_streaming.sql), [010](supabase/migrations/010_optional_memories.sql) and [011](supabase/migrations/011_album_memories.sql) once each, in order, as project owner. For an existing installation, back up first and apply only missing migrations. Migration 002 promotes the earliest admin to owner of the original space and preserves existing albums and accepted memberships. It creates a starter album called Family moments and the private bucket. Leave RLS enabled and keep the bucket private.
2. Replace the example email below with the first owner's lowercase Google email and run the statement in SQL Editor. Skip this if the original family already has an owner.

```sql
insert into public.family_whitelist (family_id,email,role,invited_by)
values ('00000000-0000-4000-8000-000000000001','your.google.address@example.com','owner',null);
```

3. In Supabase Authentication, enable Google and disable all other login methods including email, phone and anonymous sign-ins. Leave new user registrations enabled so invited relatives can sign in for the first time. Use the callback check built into the app. An uninvited attempt may create an Auth record. That record grants no album access.
4. In Google Cloud, configure the OAuth consent screen, choose an audience that includes your relatives and create a Web application client. Use the app origin as the authorized JavaScript origin. For the authorized redirect URI use the **Supabase** callback shown under the Google provider, usually `https://PROJECT_REF.supabase.co/auth/v1/callback`. Include openid, email and profile scopes. If using Google's testing mode, add the relatives as test users. Paste the Google client ID and secret into the **Supabase Google provider** settings. Keep the Google secret there. See [Google sign-in with Supabase](https://supabase.com/docs/guides/auth/social-login/auth-google).
5. Under Supabase Authentication → URL Configuration, set the Site URL to your app origin. Allow the exact app callback `http://localhost:3000/auth/callback` for development and `https://YOUR_DOMAIN/auth/callback` for deployment. These are separate from Google's redirect to Supabase.
6. Get the project URL and API keys from the Supabase dashboard. Fill in `.env.local` using the following names. APP_URL must match the browser origin exactly, without a trailing slash. The secret key is server-only and can bypass RLS. Never expose it in a browser variable or commit the file.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
SUPABASE_SECRET_KEY=sb_secret_REPLACE_ME
APP_URL=http://localhost:3000
DRIVE_CLIENT_ID=
NEXT_PUBLIC_DRIVE_CLIENT_ID=
DRIVE_CLIENT_SECRET=
DRIVE_KEY=
CRON_SECRET=
NEXT_PUBLIC_PICKER_KEY=
NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER=
```


## Configure Google Drive

1. Enable the Drive API and Google Picker API in Google Cloud. Configure a separate OAuth Web client for file access. Add both the local and production origins to Authorized JavaScript origins. Add `http://localhost:3000/api/drive/callback` and `https://YOUR_DOMAIN/api/drive/callback` to Authorized redirect URIs. This callback is distinct from Supabase sign-in. Configure the [drive.file scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) for app-created or explicitly picked files. Only storage managers authorize Drive.
2. Use this second client's ID in both DRIVE_CLIENT_ID and NEXT_PUBLIC_DRIVE_CLIENT_ID. Store its secret in DRIVE_CLIENT_SECRET. For the optional folder chooser, configure NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER with the numeric project number and NEXT_PUBLIC_PICKER_KEY with a browser API key restricted to Google Picker and your site origins. See [Picker setup](https://developers.google.com/workspace/drive/picker/guides/overview).
3. Run the command below **twice**, once for DRIVE_KEY and once for CRON_SECRET. Save the distinct outputs privately. DRIVE_KEY encrypts refresh tokens. Keep it stable across deployments. Losing it requires reconnecting accounts. Never put these values in NEXT_PUBLIC variables, commits or screenshots.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

4. Add the Drive account as a test user during development. Before relying on automatic backups, configure production OAuth publishing for your intended audience. External testing-mode grants with Drive scopes [expire after seven days](https://developers.google.com/identity/protocols/oauth2).
5. Restart the server. Sign in as owner, complete your profile and choose **Storage & recovery → Connect Google Drive**. The app creates one private **Family Albums** folder per Drive account. Each family space has a separate folder inside it. Album folders appear on the first upload. Metadata snapshots go into that family's Backups folder. The app finds its folders using private tags, so unrelated folders with the same name stay untouched.
6. **Move archive** moves the entire Family Albums folder, including all spaces inside it. Choose an unshared folder you own using the same account in Picker. Older standalone family folders retain their saved locations and move individually. Keep these folders private in Google Drive. Anyone you share them with outside the app can bypass album permissions.

## Families and permissions

- Membership is invite-only. An accepted member can start a separate space using **Switch → Create family**. Each space has one owner and its own Drive connection. Display name and relationship are shared across a person's spaces.
- The people button lets owners invite admins or members and lets admins invite members. Copy and privately send the sign-in link. Email is not sent automatically. Each invitation is tied to a verified Google address and expires in seven days. Sign in and accept it in My families. Remove expired entries before inviting the same address again.
- Owners and admins create and delete albums and moderate photos. Members can upload, comment and edit or delete their own photos. Permissions use database RLS and family-specific foreign keys. Removing membership stops future requests for that family. Previously delivered copies cannot be recalled.
- Storage manager secrets are encrypted server-side. Disconnect removes the saved credential and keeps the files, thumbnails and database records. Reconnect using the original Drive account. To revoke Google's grant, manage connected apps in that Google account. This can interrupt other spaces connected through the same client.

## Show one album to guests

Migration 011 requires one memory of up to 2,000 characters when creating or editing an album or sub-album. Owners and admins can edit it. It appears above the gallery for members, contributors and authorized guests. Existing albums and automatic starter albums can receive uploads before a story is added.

After migration 010, captions and memory dates are optional for photos and videos. Upload a batch immediately or expand the review section to add details first. Open an item later and choose **Write a memory** to add a story. Clearing a caption leaves the file in place. A written memory date takes priority over the camera timestamp, which stays in the database. When both are missing the card labels the upload date. Open a photo to edit its story or clear the date override. Only the uploader and family admins or owners can edit. Older photos without a story remain available.

Albums start private. Open a specific album as an owner or admin, choose **Share album → Enable anyone with the link**, then copy the URL or show the QR code. Preview opens the same guest view. The All Memories feed stays private. Guests can play a slideshow, use the arrow keys, or swipe on a phone.

Links default to seven days and existing photos only. A custom expiry uses the administrator's local time. You can also include future uploads, show a preview download button or set a password. Send passwords separately. Even with downloads hidden, viewers can save previews. Captions can change. No originals, comments or profiles are returned by the guest API. Use Family access to find active links and replace or revoke them. Each request checks current access. Open galleries refresh every minute.

Shared invitations use /album/<preview code>#<access key> on APP_URL. Keep the fragment when copying the link. Messaging apps can request the title and a JPEG cover for an unprotected album using only its preview code. The cover uses up to three eligible thumbnails. A password hides both the title and images. Revocation stops new requests, but third-party previews may stay cached. Previously issued /shared links remain valid until revoked, replaced or expired. No extra database migration is needed for short links.

Migration 003 adds service-only link records and counters, plus Drive health fields. Legacy QR-only links no longer open after upgrading. Generate replacements if needed. The link key is encrypted with DRIVE_KEY, and the QR image is generated on demand. Keep URL fragments and authorization, password and session headers out of logs.

Request limits include 100 upload attempts and 100 staging requests per user per hour, 20 link creations or replacements and 6 manual backups per hour. PostgreSQL limits new families to 3 per day, invitations to 20 per hour and comments to 30 per minute per user. Each active link has a shared allowance of 600 guest requests and 10 password submissions per minute.

## Preservation and recovery

New uploads preserve the original **including possible GPS metadata** in the owner's Drive. A second full-resolution JPEG is generated for relatives. It strips metadata, flattens transparency to white and uses the primary frame. Drive also stores metadata-free JPEG previews up to 1920 pixels. Supabase stores lightweight WebP thumbnails. New photo thumbnails fit inside 480 × 480 pixels. The viewer uses previews and keeps a short in-memory history in the family tab. Full-size downloads still use Drive. When a Drive preview is missing, the viewer can use an older Supabase preview or resize the stripped Drive JPEG in memory. Disconnecting Drive leaves thumbnails and any remaining Supabase previews visible to members and permitted guests. Revoke links separately. Deleting a photo queues its preview for removal. The date taken is stored separately when available. The app streams full images through authenticated routes. Keep private responses out of shared caches.

Under **Storage & recovery → Move previews to Drive**, the owner can migrate existing screen previews for Drive-backed photos in this family. The app saves a verified Drive reference in the existing low_copy column from migration 009. It reads the copy back and checks the bytes and active mapping before deleting only the old view.jpg. Keep the window open through the scan. Rerunning the action skips completed copies. No new SQL is needed for preview storage.

Existing Supabase JPEGs remain readable. Use **Existing Supabase photos → Copy remaining photos** to add them to Drive. Their earlier original metadata cannot be recovered. Old Supabase copies remain until deletion. Photos removed in the UI disappear from the database along with comments. Associated Drive files are queued for Trash, while Supabase objects are removed. Drive cleanup retries on backups and deletions. Supabase cleanup retries on deletions and during scheduled maintenance. Restoring a file in Drive does not restore its database record.

- **Back up metadata to Drive** creates a dated JSON snapshot of the family, member emails, album and photo IDs, captions, dates, comments and file mappings. Treat this as private data. Vercel runs the protected backup endpoint daily using [Cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs), checking connected families in groups of three, least recently attempted first. Each upload is read back and checked byte for byte. Failures retry with backoff. The function stops starting new groups after 41 seconds and has a 60-second budget. Monitor incomplete jobs and cleanup failures in Vercel logs. Owners see failed, missing or overdue backups in the app. New app-tagged metadata snapshots rotate to keep the latest in each of seven calendar days, four weeks and twelve months (UTC). Earlier untagged files are left alone. Backups on this Drive do not protect against loss of the account.
- **Download family archive** saves originals and family.json to a ZIP for independent offline storage. Save every ZIP part before closing the dialog. The app targets 48 MiB of photos per part, plus the manifest and browser overhead. One large image may exceed the target. The full metadata manifest must still fit in memory. Test recovery by matching photo IDs in filenames to family.json. Recovery from JSON is manual. No one-click restore is included.
- **Transfer ownership** requires a working source Drive. Nominate a trusted, accepted admin while the current owner is still available. That admin connects their own Drive and chooses to copy the archive. Keep the page open. Interrupted copies can resume. Each photo is copied with its original and processed JPEG. Ownership changes after the copies and a metadata snapshot are written. The previous owner becomes an admin and keeps the old archive. Cancelling cannot recall files already copied. Make another backup after the switch to record the new roles.

## Deploy on Vercel Hobby

1. Push the source to a private personal Git repository. Keep `.env.local`, `.runtime`, `.vercel` and all credentials out of Git. Import the repo in Vercel using the Next.js preset and Node.js 22. Keep the default install and build commands.
2. Use a stable production domain, for example `https://your-family-album.vercel.app`. If you need the assigned domain, deploy once with the credentials empty. The app stays locked.
3. In Vercel project settings, set all variables from the example above for Production. Use the exact production origin as APP_URL with no trailing slash. Leave real credentials out of preview deployments. Redeploy after saving.
4. Add that origin in Google Cloud, set the Supabase Site URL to it and allow the exact production URL ending in `/auth/callback` in Supabase. Use both OAuth callbacks as described above. Avoid wildcard preview redirects.
5. Test the deployed site with a small photo and one larger than 4 MiB before inviting relatives. Check that the temporary object disappears, the full image downloads and the member cannot open it when signed out.

[Vercel Functions](https://vercel.com/docs/functions/limitations) limit request bodies to 4.5 MB. Photos up to 4 MiB pass through the function. For larger photos the app authorizes a single random upload path under `family-photos/incoming/` using a [signed upload URL](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl). It grants write access for two hours, with no read permission. The original, including possible GPS metadata, briefly resides in private Storage. The server checks membership again, retrieves and removes the temporary file, validates the bytes and archives the original in Drive and stores processed copies for viewing. The daily maintenance task sweeps abandoned temporary uploads older than two hours in batches of 100. If a job fails, files may stay longer than a day. Check logs and rerun maintenance after resolving errors. Downloads stream through the authenticated route.

Interrupted uploads can leave originals in `incoming/`. Each subsequent large upload checks up to 100 of the oldest objects and removes those older than two hours. If uploads stop, inspect that folder and remove abandoned originals in the Supabase dashboard. Large uploads also use Supabase egress when the function retrieves them. Monitor storage and bandwidth under project usage. [Supabase Free](https://supabase.com/pricing) includes 1 GB of file storage and can pause inactive projects.


### Photo details

The upload review fills in the camera date, time, location, device and image size when available. The browser uses a regional index built from GeoNames via cities.json to show the closest listed town within 40 km. The label is approximate. Click it to open the original point in Google Maps. If no town matches, the viewer offers a map link. Entering a custom name replaces the location and changes the map search. Photo details are visible below the memory without expanding a menu. Open a photo and choose **Edit photo details** to correct or clear those values. The uploader and family admins can edit within their existing permissions. Everyone with photo access, including guests using existing links, can see the saved details.

The date still uses the memory date and camera timestamp in Supabase. The other fields are stored as private thumbnail object metadata, separate from the image bytes. They are not included in the Drive JSON backup. For photos without these saved details, the viewer asks Drive for available image metadata when opened. This requires a connected Drive. Edits leave the original file unchanged.

### Large videos

Apply migrations 008 and 009 before deploying. New videos must be 1 minute or shorter and no larger than 5 GiB each. Choose **Trim**, adjust the start and end, then select **Preview clip** and **Use clip**. The browser creates an MP4 up to 1080p on your device. Only the clip is submitted when you select **Upload**. Use **Edit clip** to adjust the selection or **Restore original** to undo it before uploading. If your browser lacks the necessary codecs, trim the file in a video editor first. The browser checks duration before uploading when possible. For formats the browser cannot read, the worker checks after upload. It rejects new clips whose length FFmpeg cannot verify. Existing uploads without the Drive duration marker keep their original eligibility. The browser hashes the file in 4 MiB blocks, then sends blocks through /api/video to the owner's private Drive. A [resumable Drive session](https://developers.google.com/workspace/drive/api/guides/manage-uploads) stays encrypted on the server. Reselect the same file in the same album to resume an interrupted upload. Sessions can expire after a week. The original stays unchanged. The uploader sees pending jobs in the album. Retrying a failed conversion with the same file reuses its uploaded original.

**Vercel Hobby**. Confirm the project is on Hobby, enable Vercel OIDC for the project, and set `VIDEO_SANDBOX=1` in Production. Use `npm run build` as the Build Command so the deployment includes the worker. Redeploy and open an album as the uploader to pick up waiting videos. Finishing an upload and the authorized daily backup also check the queue. Preview deployments and local development skip the Sandbox launcher. Keep the flag off on paid teams unless you accept usage charges. The app does not check the billing plan.

A temporary Sandbox installs FFmpeg and Sharp, then processes one video at a time. Launches are throttled to one per three minutes. The worker stops taking jobs after 34 minutes. The Sandbox can stay allocated for the full 44 minutes even when idle. Check [Sandbox usage limits](https://vercel.com/docs/sandbox/pricing) and project logs if uploads stay queued. A refused Sandbox launch leaves the uploads queued. A video that repeatedly exceeds the session limit may fail. To finish on your computer, disable the flag, redeploy, wait for any running batch to end and run `npm run video:worker` with the same Supabase and Drive settings in `.env.local`. Stop it with Ctrl+C once the queue clears.

**Self-hosted worker**. Run `npm ci` with install scripts enabled, then `npm run video:worker` under a process supervisor on a persistent Node 22 host. Alternatively build from the repository root with `docker build -f worker/Dockerfile -t album-video .` and run `docker run -d --restart unless-stopped --env-file /secure/worker.env album-video`. Provide NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET and DRIVE_KEY from this installation as private runtime settings. Keep secrets outside the image. Allow outbound Google and Supabase access, FFmpeg execution and enough writable temporary disk for the input and playback copy. Very long videos may require much more than 15 GiB. Check CPU, storage and network charges on your host. No worker means videos remain queued.

The worker claims one upload at a time, verifies it, removes source metadata from playback copies and publishes a thumbnail and H.264/AAC streams. It retries failures up to three times. A stopped job can be reclaimed after ten minutes. New jobs produce one H.264 playback copy at up to 720p and 30 fps with the superfast preset. The uploaded original remains unchanged in Drive. The player still supports older HLS videos with both 720p and 1080p copies. Smaller recordings stay at or below source resolution. Older single-copy videos still play as MP4. Family and guest playback need a connected Drive. A guest playback cookie is restricted to the shared route and lasts one hour. Access is checked for each segment. Owners can download originals from Video options. Large videos download separately from ZIP files. Very large ownership transfers may exceed the web host timeout.

Test with a portrait iPhone MOV and a Samsung MP4 after deployment. Interrupt the upload and select the same file again. Check playback on a slow network, compare the downloaded original to the source, then revoke a test guest link and verify new segment requests are denied.

Selections upload sequentially. Each image must be JPEG, PNG, WebP or HEIC, up to 25 MiB and 60 megapixels. Budget for both originals and processed images in Drive and check actual usage. Storage settings warn at 85 percent. Large uploads may time out on slow connections. Check Drive for orphan files after interrupted uploads.

## Verification

Run `npm test`, `npx tsc --noEmit`, and `npm run build`. With Chrome installed and credentials unset at build and run time, run `node tests/browser.cjs`. Run `node tests/trim.cjs` to test local trimming with synthetic video and audio in Chrome. Local tests use embedded PostgreSQL with simulated Supabase auth and storage tables, mocked Drive API responses and browser fixtures.

Use /about for the public Google OAuth homepage, /privacy for privacy and /terms for terms. Sign-in and all family data stay gated. Update the contact address in app/Info.tsx for your installation. Confirm owner sign-in with Google before disabling the unused Email provider in Supabase. Keep Google sign-ups enabled for new invitees. Test Google Picker and authentication before tightening the report-only CSP. Only directive names from reports are logged.

Before uploading irreplaceable photos, use two test families, two owner accounts and an uninvited account. Verify isolation, invitations, a phone HEIC, a file above 5 MB, metadata stripping, Google Picker, ZIP contents, backup JSON, Drive Trash and ownership transfer in your deployment. Confirm originals remain accessible from Drive after disconnecting. Keep independent backups.

## Organizing events in sub-albums

After applying [migration 007](supabase/migrations/007_nested_albums.sql), existing albums stay at the top level. Owners and admins can open **Cousins Side** and choose **New sub-album** for each event. To move an existing event, open it, choose **Edit album**, and change **Parent album**. Moving an album keeps its photos and sub-albums together.

Album cards count photos in all visible sub-albums. Guest links, contributor access, and individual album downloads cover only the selected album. Share each event separately. The full family ZIP preserves the folder structure.

Deleting a parent also deletes its sub-albums and their photos. Move any events you want to keep before deleting the parent.

## Inviting someone to selected albums

Apply migration 005 before using album invitations. Open **Manage family** or choose **Share album → Invite contributors** to start with that album selected. Enter a Google email, choose **Album contributor**, then check one or more albums. Each defaults to **Lifetime**. Uncheck it to choose the last day of access in your local time. Save and send the sign-in link privately. The recipient has seven days to accept. Expired invitations must be removed and reissued.

Owners and admins can edit selections, revoke access or limit an existing member to selected albums. Contributors see previews and uploader profiles and can upload. They can edit captions and dates or delete only photos they uploaded during the current uninterrupted grant for that album. Renewing expired access or inviting someone back leaves earlier uploads protected. They cannot see family comments, download full files through the family app or manage sharing. Previews can be saved. Separate guest links remain active until revoked or expired.

## Organizing photos

All Memories shows a stack for each accessible album, using its newest photo as the cover. Select a stack to browse the album or choose **All photos** for the chronological feed. More photos load as you scroll.

An owner or admin can open a photo, tap **⋯** beside the album title and choose **Rotate left**, **Rotate right** or **Move to album**. Rotation applies to the gallery, viewer and shared JPEG downloads. The original in Drive remains unchanged. Moving keeps the photo ID, comments, dates and uploader. The destination album determines visibility. Guest links that exclude new photos also exclude photos moved in later. Contributors cannot delete a photo after an admin moves it.

The album changes first. The app then moves both files in the connected Drive without making duplicates. If a move is interrupted, open the photo in its destination and choose **Retry Drive sync**. Moves are unavailable during ownership transfers.
