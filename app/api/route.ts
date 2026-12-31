import { backup, list, manifest, migrateOne } from "../../lib/archive";
import { driveRow, connectDrive, drainDrive } from "../../lib/drive";
import { albumChain, albumDescendants } from "../../lib/albums";
import { session, service } from "../../lib/server";
import { syncPhoto } from "../../lib/organize";
import {
  rotatedCopy,
  preview,
  screenCopy,
  attachPreview,
  movePreviews,
} from "../../lib/preview";
import { validDay } from "../../lib/memory";
import { infoFromForm, infoKeys } from "../../lib/photoInfo";
import {
  infoMetadata,
  loadPhotoInfo,
  savePhotoInfo,
} from "../../lib/photoInfoStore";
import { access } from "../../lib/access";
import { clean } from "../../lib/maintenance";
import { budget } from "../../lib/budget";
import { thumbnails } from "../../lib/thumbnails";
import { activeLink, manageShare, uuid } from "../../lib/share";

import { videoResponse } from "../../lib/stream";
import {
  albumMemoryLimit,
  formats,
  inlineLimit,
  sizeLimit,
  extension as suffix,
} from "../../lib/types";
export const maxDuration = 180;
const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const fail = (error: string, status = 400) => json({ error }, status);
const bucket = "family-photos";
const paths = (id: string) => [id + "/full.jpg", id + "/thumb.webp"];

function image(body: BodyInit | null, mime = "image/jpeg", filename?: string) {
  const headers = new Headers({
    "Content-Type": mime,
    "Cache-Control": "private, no-store",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (filename)
    headers.set(
      "Content-Disposition",
      'attachment; filename="' + filename + '"',
    );
  return new Response(body, { headers });
}

export async function GET(req: Request) {
  try {
    return await read(req);
  } catch {
    return fail(
      "Storage unavailable. Ask the owner to check the Drive connection.",
      503,
    );
  }
}
async function read(req: Request) {
  const db = await session();
  const params = new URL(req.url).searchParams;
  const batch = params.get("thumbs");
  if (batch !== null) return thumbnails(db, batch.split(","));
  const id = params.get("photo");
  if (id) {
    if (!uuid.test(id)) return fail("Photo unavailable.", 404);
    // The authenticated photos_read policy checks the verified Google
    // identity and current membership in the photo's family in one query.
    const { data } = await db
      .from("photos")
      .select("id,family_id,rotation,is_video,taken_at")
      .eq("id", id)
      .maybeSingle();
    if (!data) return fail("Photo unavailable.", 404);
    if (params.has("info") && !data.is_video)
      return json(await loadPhotoInfo(data.family_id, id, data.taken_at));
    const original = params.has("original"),
      download = params.has("download");
    if (!original && !download && !params.has("comments")) {
      if (params.has("thumb")) {
        const { data: thumb } = await service()
          .storage.from(bucket)
          .download(paths(id)[1]);
        return thumb
          ? image(thumb, "image/webp")
          : fail("Photo unavailable.", 404);
      }
      if (params.has("view") && data.is_video)
        return videoResponse(data.family_id, id, req);
      if (params.has("view")) return image(await preview(data.family_id, id));
    }
    const { data: role } = await db.rpc("space_role", {
      space: data.family_id,
    });
    if (original && role !== "owner") return fail("Owner only", 403);
    if (!["owner", "admin", "member"].includes(role))
      return fail("Full family access required.", 403);
    if (params.has("comments"))
      return json(
        await list(
          db
            .from("comments")
            .select("id,body,created_at,profiles(display_name,relationship)")
            .eq("photo_id", id)
            .order("created_at")
            .order("id"),
        ),
      );
    if (data.is_video && !original)
      return videoResponse(data.family_id, id, req);
    const row = await driveRow(data.family_id);
    if (row) {
      const { data: ref, error } = await service()
        .from("drive_files")
        .select("mime,original,shared_copy")
        .eq("photo_id", id)
        .eq("drive_id", row.id)
        .maybeSingle();
      if (error) throw error;
      if (ref) {
        const files = await connectDrive(row, true);
        const response = await files.read(
          original ? ref.original : ref.shared_copy,
        );
        const extension = original ? suffix(ref.mime) : "jpg";
        return image(
          !original && data.rotation
            ? await rotatedCopy(response, data.rotation)
            : response.body,
          original ? ref.mime : "image/jpeg",
          original || download ? id + "." + extension : undefined,
        );
      }
    }
    const { data: signed } = await service()
      .storage.from(bucket)
      .createSignedUrl(paths(data.id)[0], 60);
    if (!signed) return fail("Photo unavailable.", 404);
    const file = await fetch(signed.signedUrl, { cache: "no-store" });
    if (!file.ok) return fail("Photo unavailable.", 404);
    return image(
      !original && data.rotation
        ? await rotatedCopy(file, data.rotation)
        : file.body,
      "image/jpeg",
      download ? "memory-" + id + ".jpg" : undefined,
    );
  }

  const offset = Number(params.get("offset") || 0),
    album = params.get("album");
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (album && !uuid.test(album))
  )
    return fail("Invalid page");
  function feed(space: string) {
    let query = db
      .from("photos")
      .select(
        "id,adaptive,is_video,album_id,uploader_id,contribution_id,rotation,drive_sync_pending,caption,memory_date,taken_at,created_at,profiles(display_name,relationship)",
        { count: "exact" },
      )
      .eq("family_id", space);
    if (params.get("media") === "video" || params.get("media") === "photo")
      query = query.eq("is_video", params.get("media") === "video");
    if (album) query = query.eq("album_id", album);
    return query
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + 29);
  }
  if (params.has("page")) {
    const space = params.get("family") || "";
    if (!uuid.test(space)) return fail("Family unavailable.", 403);
    const [permission, { data, error, count }, link] = await Promise.all([
      album
        ? db
            .from("albums")
            .select("id")
            .eq("id", album)
            .eq("family_id", space)
            .maybeSingle()
        : db.rpc("space_role", { space }),
      feed(space),
      album && !offset
        ? service()
            .from("album_links")
            .select("expires_at")
            .eq("album_id", album)
            .maybeSingle()
        : null,
    ]);
    if (!permission.data) return fail("Family or album unavailable.", 403);
    if (error || link?.error) throw error || link?.error;
    return json({
      photos: data,
      total: count,
      shared:
        !!link?.data &&
        (!link.data.expires_at ||
          Date.parse(link.data.expires_at) > Date.now()),
    });
  }
  const [
    {
      data: { user },
    },
    { data: spaces, error: spaceError },
  ] = await Promise.all([db.auth.getUser(), db.rpc("my_spaces")]);
  if (spaceError) throw spaceError;
  if (!user || !spaces.length) return fail("Please sign in again.", 401);
  const me = { id: user.id, email: user.email!, admin: false };
  const current =
    spaces.find((s: any) => !s.expires_at && s.id === params.get("family")) ||
    spaces.find((s: any) => !s.expires_at);
  const profileQuery = db
    .from("profiles")
    .select("display_name,relationship")
    .eq("id", user.id)
    .maybeSingle()
    .throwOnError();
  const grants = () =>
    spaces.some((s: any) => s.role === "contributor")
      ? list(db.rpc("my_album_access").order("id"))
      : [];
  if (!current) {
    const [profile, accessList] = await Promise.all([profileQuery, grants()]);
    return json({
      me,
      profile: profile.data,
      spaces,
      accessList,
      albums: [],
      photos: [],
      invites: [],
    });
  }
  const space = current.id;
  me.admin = ["admin", "owner"].includes(current.role);
  const owner = current.role === "owner";
  if (params.has("manifest") || params.has("quota")) {
    if (!owner || params.get("family") !== space)
      return fail("Owner only", 403);
    const row = await driveRow(space);
    if (!row) return fail("Drive unavailable.", 404);
    if (params.has("manifest")) return json(await manifest(row));
    const files = await connectDrive(row);
    const [, about] = await Promise.all([files.check(row.root), files.about()]);
    return json(about.storageQuota);
  }
  const [
    { data: profile },
    accessList,
    activeLinks,
    drives,
    albums,
    result,
    invites,
    albumGrants,
  ] = await Promise.all([
    profileQuery,
    grants(),
    me.admin
      ? list(
          service()
            .from("album_links")
            .select("album_id,expires_at,albums!inner(family_id)")
            .eq("albums.family_id", space)
            .order("album_id"),
        )
      : [],
    service()
      .from("drives")
      .select("active,manager,secret,account,folder,backed_up,failed_at")
      .eq("family_id", space)
      .throwOnError(),
    list(
      db
        .from("albums")
        .select(
          "id,title,memory,parent_id,cover:photos(id,rotation),stats:photos(count)",
        )
        .order("created_at", { referencedTable: "cover", ascending: false })
        .order("id", { referencedTable: "cover" })
        .limit(1, { referencedTable: "cover" })
        .eq("family_id", space)
        .order("created_at", { ascending: false })
        .order("id"),
    ),
    params.has("shelf") ? { data: [], count: 0, error: null } : feed(space),
    me.admin
      ? list(
          db
            .from("family_whitelist")
            .select("email,role,expires_at")
            .eq("family_id", space)
            .order("email"),
        )
      : [],
    me.admin
      ? list(
          db
            .from("album_grants")
            .select("id,album_id,email,valid_until,family_id")
            .eq("family_id", space)
            .order("id"),
        ).catch(() => null)
      : null,
  ]);
  if (result.error) throw result.error;
  if (!profile) return json({ me, profile });
  const photos = result.data,
    total = result.count;
  const links = activeLinks
    .filter((l) => !l.expires_at || Date.parse(l.expires_at) > Date.now())
    .map((l) => l.album_id);
  const row = drives.data.find((d) => d.active);
  const pending = me.admin && drives.data.find((d) => !d.active);
  const drive = {
    failed: owner ? row?.failed_at : undefined,
    connected: !!row?.secret,
    account: owner ? row?.account : undefined,
    folder: owner ? row?.folder : undefined,
    backed: owner ? row?.backed_up : undefined,
    transfer:
      pending && (owner || pending.manager === me.email.toLowerCase())
        ? { manager: pending.manager, ready: !!pending.secret }
        : null,
  };
  return json({
    me,
    profile,
    spaces,
    current,
    drive,
    albums,
    photos,
    invites,
    accessList,
    albumGrants,
    total,
    links,
  });
}
export async function POST(req: Request) {
  try {
    return await write(req);
  } catch {
    return fail(
      "Could not finish. Check Drive permissions, storage space and your connection.",
      503,
    );
  }
}
async function write(req: Request) {
  if (req.headers.get("origin") !== process.env.APP_URL)
    return fail("Unexpected origin.", 403);
  const db = await session(),
    me = await access(db);
  if (!me) return fail("Please sign in again.", 401);
  if (Number(req.headers.get("content-length")) > inlineLimit + 100000)
    return fail("Use a temporary upload for larger files.");
  const form = await req.formData();
  const field = (key: string) => String(form.get(key) ?? "").trim();
  const action = field("action"),
    id = field("id");
  if (action === "logout") {
    await db.auth.signOut({ scope: "local" });
    return json(true);
  }
  const written = field("memory_date");
  const details = form.has("edit_info") ? infoFromForm(form) : null;
  if (form.has("edit_info") && !details)
    return fail("Check the photo details.");
  if (["caption", "upload", "stage"].includes(action)) {
    if (field("caption").length > 500)
      return fail("Keep each memory to 500 characters or fewer.");
    if (written && !validDay(written))
      return fail("Choose a valid memory date.");
  }
  const limited = () => fail("Too many requests. Please try again later.", 429);
  if (
    ["stage", "upload", "enableShare", "replaceShare", "backup"].includes(
      action,
    )
  ) {
    const kind = action.endsWith("Share") ? "link" : action;
    if (
      !(await budget(
        kind + ":" + me.id,
        kind === "link" ? 20 : kind === "backup" ? 6 : 100,
      ))
    )
      return limited();
  }
  const done = async (query: any) => {
    const { data, error } = await query.select();
    if (error?.code === "PT429") return limited();
    if (error?.code === "23505") return fail("That entry already exists.");
    if (error || !data?.length)
      return fail(
        "Could not save this change. Check your access and try again.",
      );
    return json(true);
  };
  if (action === "profile" || action === "editProfile") {
    const details = {
      display_name: field("name"),
      relationship: field("relationship"),
    };
    if (Object.values(details).some((value) => !value || value.length > 60))
      return fail("Enter a name and relationship of 1 to 60 characters each.");
    return done(
      action === "profile"
        ? db.from("profiles").insert(details)
        : service().from("profiles").update(details).eq("id", me.id),
    );
  }
  const { data: profile } = await db
    .from("profiles")
    .select("id")
    .eq("id", me.id)
    .maybeSingle();
  if (!profile) return fail("Complete your profile first.");

  const space = field("family"),
    email = me.email.toLowerCase();
  if (action === "createSpace") {
    const { data, error } = await db.rpc("create_space", {
      title: field("title"),
    });
    if (error?.code === "PT429") return limited();
    return error ? fail("Could not create the family.") : json(data);
  }
  if (action === "accept" || action === "decline") {
    const { data } = await db.rpc("answer_invite", {
      space: id,
      accepted: action === "accept",
    });
    return data ? json(true) : fail("Invitation expired or unavailable.");
  }
  const { data: role } = await db.rpc("space_role", { space });
  if (!role) return fail("No access to this family.", 403);
  if (
    role === "contributor" &&
    !["audience", "upload", "stage", "caption", "deletePhoto"].includes(action)
  )
    return fail("Album contributor access only.", 403);
  const owner = role === "owner",
    adminDb = service();
  if (["rotatePhoto", "movePhoto", "syncPhoto"].includes(action)) {
    if (!owner && role !== "admin") return fail("Admin access required.", 403);
    if (!uuid.test(id)) return fail("Choose a photo.");
    if (action === "rotatePhoto") {
      const degrees = Number(field("degrees"));
      if (![90, -90].includes(degrees)) return fail("Choose a quarter turn.");
      const { data, error } = await db.rpc("rotate_photo", {
        space,
        photo: id,
        degrees,
      });
      return error
        ? fail("Could not rotate this photo. Refresh and try again.")
        : json({ rotation: data });
    }
    if (action === "movePhoto") {
      const source = field("source"),
        destination = field("destination");
      if (
        !uuid.test(source) ||
        !uuid.test(destination) ||
        source === destination
      )
        return fail("Choose a different album.");
      const { data, error } = await db.rpc("move_photo", {
        space,
        photo: id,
        source,
        destination,
        allow_guests: field("guests") === "yes",
      });
      if (error)
        return fail(
          error.message === "Confirm guest access"
            ? "The destination now has a guest link. Review and confirm the move again."
            : error.message.includes("ownership transfer")
              ? "Finish or cancel the ownership transfer first."
              : "Could not move this photo. Refresh and check the destination.",
        );
      if (!data) return json({ pending: false });
    }
    try {
      await syncPhoto(space, id);
      return json({ pending: false });
    } catch {
      return json({ pending: true });
    }
  }
  if (
    [
      "audience",
      "shareStatus",
      "enableShare",
      "replaceShare",
      "revokeShare",
    ].includes(action)
  ) {
    if (action !== "audience" && !owner && role !== "admin")
      return fail("Only owners and admins can share albums.", 403);
    if (!uuid.test(id)) return fail("Choose an album.");
    const { data: album } = await db
      .from("albums")
      .select("id")
      .eq("id", id)
      .eq("family_id", space)
      .maybeSingle();
    if (!album) return fail("Album unavailable.", 404);
    try {
      if (action === "audience") {
        const link = await activeLink(album.id);
        return json({ shared: !!link, future: !!link?.future });
      }
      return json(
        await manageShare(album.id, action, {
          expires:
            field("expires") || new Date(Date.now() + 604800000).toISOString(),
          future: field("future") === "true",
          downloads: field("downloads") === "true",
          password: String(form.get("password") || ""),
        }),
      );
    } catch {
      return fail(
        "Could not verify link access. Reopen sharing to check its current status.",
        503,
      );
    }
  }
  const memory = field("memory");
  if (action === "album" || action === "editAlbum") {
    if (!owner && role !== "admin") return fail("Admin access required.", 403);
    if (!memory || memory.length > albumMemoryLimit)
      return fail("Write an album memory of 1 to 2,000 characters.");
    if (!field("title") || field("title").length > 100)
      return fail("Enter an album title of 1 to 100 characters.");
  }
  if (action === "album") {
    const parent = field("parent_id");
    if (parent && !uuid.test(parent))
      return fail("Choose a valid parent album.");
    return done(
      db.from("albums").insert({
        family_id: space,
        title: field("title"),
        memory,
        ...(parent ? { parent_id: parent } : {}),
      }),
    );
  }
  if (action === "editAlbum") {
    const title = field("title"),
      parent = field("parent_id");
    if (!uuid.test(id)) return fail("Choose an album.");
    if (parent && (!uuid.test(parent) || parent === id))
      return fail("Choose a valid parent album.");
    const [{ data: pendingTransfer }, albums] = await Promise.all([
      adminDb
        .from("drives")
        .select("id")
        .eq("family_id", space)
        .eq("active", false)
        .maybeSingle()
        .throwOnError(),
      list(
        adminDb
          .from("albums")
          .select("id,title,parent_id")
          .eq("family_id", space)
          .order("id"),
      ),
    ]);
    if (pendingTransfer)
      return fail("Finish or cancel the ownership transfer first.");
    const currentAlbum = albums.find((a) => a.id === id);
    if (!currentAlbum) return fail("Album unavailable.", 404);
    if (parent) {
      const descendants = albumDescendants(albums, id);
      if (!albums.some((a) => a.id === parent) || descendants.has(parent))
        return fail("Choose a valid parent album.");
      const depth = albumChain(albums, parent).length;
      const original = albumChain(albums, id).length;
      if (
        depth > 20 ||
        [...descendants].some(
          (child) => depth + albumChain(albums, child).length - original > 20,
        )
      )
        return fail("Choose a parent closer to the top level.");
    }
    const targetParent = parent || null;
    if (
      albums.some(
        (a) =>
          a.id !== id &&
          (a.parent_id || null) === targetParent &&
          a.title === title,
      )
    )
      return fail("That entry already exists.");
    if (
      (currentAlbum.parent_id || null) === targetParent &&
      currentAlbum.title === title
    )
      return done(
        db
          .from("albums")
          .update({ memory })
          .eq("family_id", space)
          .eq("id", id),
      );
    const row = await driveRow(space);
    if (row && !row.secret)
      return fail("Reconnect Drive before editing albums.");
    if (row?.secret) {
      const files = await connectDrive(row);
      await files.moveAlbumFolder(
        row.root,
        id,
        title,
        parent ? albumChain(albums, parent) : [],
      );
    }
    return done(
      db
        .from("albums")
        .update({ title, memory, parent_id: targetParent })
        .eq("family_id", space)
        .eq("id", id),
    );
  }
  if (
    action === "setAlbums" ||
    (action === "invite" && field("role") === "contributor")
  ) {
    if (!owner && role !== "admin") return fail("Admin required.", 403);
    const selected = form.getAll("albums").map(String);
    const prior = action === "invite" ? "new" : field("prior");
    if (
      !selected.length ||
      selected.some((a) => !uuid.test(a)) ||
      new Set(selected).size !== selected.length ||
      (action === "setAlbums" && !["member", "contributor"].includes(prior))
    )
      return fail("Select one or more albums.");
    const deadlines = selected.map((a) => field("until-" + a));
    if (
      deadlines.some((d) => d !== "lifetime" && !(Date.parse(d) > Date.now()))
    )
      return fail("Choose Lifetime or a future end date for each album.");
    const { error } = await db.rpc("set_album_access", {
      space,
      recipient: field("email").toLowerCase(),
      selected,
      prior,
      deadlines: deadlines.map((d) =>
        d === "lifetime" ? null : new Date(d).toISOString(),
      ),
    });
    if (error?.code === "PT429") return limited();
    if (error)
      return fail(
        "Could not save album access. Check the email, existing invitations and album selection.",
      );
    return json(true);
  }
  if (action === "invite" && !["member", "admin"].includes(field("role")))
    return fail("Choose an access level.");
  if (action === "invite")
    return done(
      db.from("family_whitelist").insert({
        family_id: space,
        email: field("email").toLowerCase(),
        role: field("role"),
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      }),
    );
  if (action === "remove")
    return done(
      db
        .from("family_whitelist")
        .delete()
        .eq("family_id", space)
        .eq("email", id),
    );
  if (action === "comment")
    return done(
      db
        .from("comments")
        .insert({ family_id: space, photo_id: id, body: field("body") }),
    );
  if (action === "caption") {
    const saved = await done(
      db
        .from("photos")
        .update({
          caption: field("caption"),
          ...(form.has("memory_date") ? { memory_date: written || null } : {}),
        })
        .eq("family_id", space)
        .eq("id", id)
        .match(details ? { is_video: false } : {}),
    );
    // A successful update under the user's RLS policy authorizes this edit.
    if (saved.ok && details) {
      try {
        await savePhotoInfo(id, details);
      } catch {
        return fail(
          "Memory saved, but photo details could not be saved. Please retry.",
          503,
        );
      }
    }
    return saved;
  }
  const row = await driveRow(space);
  if (action === "nominate" && owner) {
    const { data } = await db
      .from("family_whitelist")
      .select("email")
      .eq("family_id", space)
      .eq("role", "admin")
      .eq("email", id)
      .is("expires_at", null)
      .maybeSingle();
    if (!data) return fail("Choose an active admin.");
    return done(
      adminDb.from("drives").insert({
        family_id: space,
        manager: id,
        account: "",
        root: "",
        folder: "",
      }),
    );
  }
  if (action === "cancelTransfer" && owner) {
    return done(
      adminDb
        .from("drives")
        .delete()
        .eq("family_id", space)
        .eq("active", false),
    );
  }
  if (action === "transfer" && role === "admin") {
    const dest = await driveRow(space, false);
    if (!dest?.secret || dest.manager !== email)
      return fail("Connect the new Drive first.");
    const left = await migrateOne(dest, row);
    if (!left) {
      await backup(dest);
      const { error } = await adminDb.rpc("finish_transfer", {
        space,
        destination: dest.id,
        actor: email,
      });
      if (error)
        return fail("More photos may have arrived. Resume the transfer.");
    }
    return json({ left });
  }
  if (owner && row) {
    if (action === "disconnect")
      return done(
        adminDb.from("drives").update({ secret: null }).eq("id", row.id),
      );
    if (action === "move") {
      const files = await connectDrive(row);
      await files.move(row.root, id);
      return json(true);
    }
    if (action === "backup") {
      await backup(row);
      return json(true);
    }
    if (action === "movePreviews") {
      if (!row.secret) return fail("Reconnect Drive first.");
      if (id && !uuid.test(id)) return fail("Invalid preview batch.");
      if (await driveRow(space, false))
        return fail("Finish or cancel the ownership transfer first.");
      return json(await movePreviews(row, id));
    }
    if (action === "migrate")
      return json({ left: await migrateOne(row, null) });
  }
  if (action === "deleteAlbum" || action === "deletePhoto") {
    const response = await done(
      db
        .from(action === "deleteAlbum" ? "albums" : "photos")
        .delete()
        .eq("family_id", space)
        .eq("id", id),
    );
    if (response.ok) {
      await clean().catch(() => console.error("Cleanup pending"));
      if (row?.secret)
        await connectDrive(row)
          .then((f) => drainDrive(row, f))
          .catch(() => console.error("Drive cleanup pending"));
    }
    return response;
  }
  if (action === "upload" || action === "stage") {
    const [{ data: album }, familyAlbums] = await Promise.all([
      db
        .from("albums")
        .select("id,title,parent_id")
        .eq("family_id", space)
        .eq("id", id)
        .maybeSingle(),
      list(
        adminDb
          .from("albums")
          .select("id,title,parent_id")
          .eq("family_id", space)
          .order("id"),
      ),
    ]);
    if (!album) return fail("Please choose an existing album.");
    if (!row?.secret)
      return fail("Ask the family owner to connect Google Drive first.");
    const storage = adminDb.storage.from(bucket);
    const temporary = (ticket: string) => "incoming/" + me.id + "-" + ticket;
    let file: FormDataEntryValue | Blob | null = form.get("file");
    if (action === "stage" || field("ticket")) {
      const size = Number(field("size"));
      if (
        !formats.includes(field("type")) ||
        !Number.isInteger(size) ||
        size <= inlineLimit ||
        size > sizeLimit(field("type"))
      )
        return fail("Invalid file type or size.");
      if (action === "stage") {
        const ticket = crypto.randomUUID();
        const { data } = await storage.createSignedUploadUrl(
          temporary(ticket),
          { upsert: false },
        );
        if (!data) return fail("Could not prepare your upload.");
        return json({ ticket, signedUrl: data.signedUrl });
      }
      const ticket = field("ticket");
      if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(ticket))
        return fail("Invalid upload.");
      const path = temporary(ticket);
      const { data } = await storage.download(path);
      if (!data) return fail("Temporary upload unavailable.");
      const removed = await storage.remove([path]);
      if (removed.error || data.size !== size || data.type !== field("type"))
        return fail("Could not verify temporary upload.");
      file = data;
    } else if (!(file instanceof File) || file.size > inlineLimit) {
      return fail("Invalid photo.");
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const { processPhoto } = await import("../../lib/image");
    const photo = await processPhoto(bytes, file.type).catch(() => null);
    if (!photo)
      return fail(
        "Cannot read this photo. Choose JPEG, PNG, WebP or HEIC up to 60 megapixels.",
      );
    const key = crypto.randomUUID(),
      thumb = paths(key)[1];
    const files = await connectDrive(row);
    const chain = albumChain(familyAlbums, album.id);
    const pair = await files.pair(
      row,
      chain.length ? chain : album,
      key,
      written || photo.taken_at || new Date().toISOString(),
      bytes,
      file.type,
      photo.full,
      await screenCopy(photo.full),
    );
    if (details) {
      const edits = field("edit_info").split(",");
      for (const key of infoKeys)
        if (edits.includes(key)) photo.info[key] = details[key];
    }
    const b = await storage.upload(thumb, photo.thumb, {
      contentType: "image/webp",
      metadata: infoMetadata(photo.info),
    });
    if (!b.error && (await db.rpc("space_role", { space })).data) {
      const { error } = await adminDb.rpc(
        written ? "publish_dated_memory" : "publish_memory",
        {
          ...(written ? { written_date: written } : {}),
          space,
          drive: row.id,
          photo: key,
          album: album.id,
          person: me.id,
          description: field("caption"),
          taken: photo.taken_at,
          original_id: pair.original,
          copy_id: pair.shared_copy,
          kind: file.type,
        },
      );
      if (!error) {
        // The publish RPC stores the original and stripped JPEG atomically.
        // The viewer can regenerate a missing preview from the stripped copy.
        await attachPreview(files, row.id, key, pair.low_copy).catch(() =>
          console.warn("Drive preview deferred"),
        );
        return json(true);
      }
    }
    await storage.remove([thumb]);
    await Promise.allSettled(
      [pair.original, pair.shared_copy, pair.low_copy].map((id) =>
        files.trash(id),
      ),
    );
    return fail("Upload failed. Check your access and try again.");
  }
  return fail("Unknown request.");
}
