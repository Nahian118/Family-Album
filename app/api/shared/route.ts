import { memoryDay } from "../../../lib/memory";
import { budget } from "../../../lib/budget";
import { authorizeLink, unlock, uuid } from "../../../lib/share";
import { service } from "../../../lib/server";

import { driveRow, connectDrive } from "../../../lib/drive";
import sharp from "sharp";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  Vary: "Authorization",
};
const missing = () => new Response(null, { status: 404, headers });

export async function GET(req: Request) {
  try {
    const link = await authorizeLink(req.headers.get("authorization"));
    if (!link) return missing();
    const album = link.album_id;
    const password = req.headers.get("x-album-password");
    if (
      !(await budget("guest:" + album, 600, 60)) ||
      (password && !(await budget("unlock:" + album, 10, 60)))
    )
      return new Response(null, { status: 429, headers });
    const proof = await unlock(
      link,
      password ? decodeURIComponent(password) : "",
      req.headers.get("x-album-session"),
    );
    if (!proof) return new Response(null, { status: 401, headers });
    const db = service();
    const { data: entry, error } = await db
      .from("albums")
      .select("id,title,family_id")
      .eq("id", album)
      .maybeSingle();
    if (error) throw error;
    if (!entry) return missing();
    const params = new URL(req.url).searchParams;
    const photo = params.get("photo");
    if (photo === null) {
      const offset = Number(params.get("offset") || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) return missing();
      let query = db
        .from("photos")
        // Project only the public fields below, including on pre-004 databases.
        .select("*", {
          count: "exact",
        })
        .eq("family_id", entry.family_id)
        .eq("album_id", album);
      if (!link.future) query = query.lte("created_at", link.created_at);
      const {
        data: photos,
        error,
        count,
      } = await query
        .order("created_at")
        .order("id")
        .range(offset, offset + 29);
      if (error) throw error;
      return Response.json(
        {
          title: entry.title,
          total: count ?? photos.length,
          downloads: link.downloads,
          session: typeof proof === "string" ? proof : undefined,
          photos: photos.map((p) => ({
            id: p.id,
            caption: p.caption,
            date: memoryDay(p),
            uploaded: !p.memory_date && !p.taken_at,
          })),
        },
        { headers },
      );
    }
    if (
      !uuid.test(photo) ||
      params.has("original") ||
      (params.has("download") && !link.downloads)
    )
      return missing();
    let check = db
      .from("photos")
      .select("id")
      .eq("album_id", album)
      .eq("family_id", entry.family_id)
      .eq("id", photo);
    if (!link.future) check = check.lte("created_at", link.created_at);
    const { data: allowed, error: photoError } = await check.maybeSingle();
    if (photoError) throw photoError;
    if (!allowed) return missing();
    const storage = db.storage.from("family-photos");
    if (params.has("thumb")) {
      const { data } = await storage.download(photo + "/thumb.webp");
      return data
        ? new Response(data, {
            headers: { ...headers, "Content-Type": "image/webp" },
          })
        : missing();
    }
    // Never fetch the private original. Bound the public preview and strip any
    // metadata even if the owner has since edited the processed Drive file.
    const row = await driveRow(entry.family_id);
    let source: Blob | null = null;
    if (row) {
      const { data: ref, error } = await db
        .from("drive_files")
        .select("shared_copy")
        .eq("drive_id", row.id)
        .eq("photo_id", photo)
        .maybeSingle();
      if (error) throw error;
      if (ref)
        source = await (
          await (await connectDrive(row, true)).read(ref.shared_copy)
        ).blob();
    }
    if (!source) source = (await storage.download(photo + "/full.jpg")).data;
    if (!source || source.size > 52_428_800) return missing();
    const preview = await sharp(Buffer.from(await source.arrayBuffer()), {
      limitInputPixels: 60_000_000,
    })
      .autoOrient()
      .resize({
        width: 1920,
        height: 1920,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 88 })
      .toBuffer();
    return new Response(new Uint8Array(preview), {
      headers: {
        ...headers,
        "Content-Type": "image/jpeg",
        ...(params.has("download")
          ? {
              "Content-Disposition":
                'attachment; filename="memory-' + photo + '.jpg"',
            }
          : {}),
      },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
