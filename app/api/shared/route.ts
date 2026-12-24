import { authorizeLink, uuid } from "../../../lib/share";
import { service } from "../../../lib/server";
import { list } from "../../../lib/archive";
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
    const album = await authorizeLink(req.headers.get("authorization"));
    if (!album) return missing();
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
      const photos = await list(
        db
          .from("photos")
          .select("id,caption,taken_at,created_at")
          .eq("family_id", entry.family_id)
          .eq("album_id", album)
          .order("created_at")
          .order("id"),
      );
      return Response.json(
        {
          title: entry.title,
          photos: photos.map((p) => ({
            id: p.id,
            caption: p.caption,
            date: (p.taken_at || p.created_at).slice(0, 10),
          })),
        },
        { headers },
      );
    }
    if (!uuid.test(photo) || params.has("original") || params.has("download"))
      return missing();
    const { data: allowed, error: photoError } = await db
      .from("photos")
      .select("id")
      .eq("album_id", album)
      .eq("family_id", entry.family_id)
      .eq("id", photo)
      .maybeSingle();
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
          await (await connectDrive(row)).read(ref.shared_copy)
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
      headers: { ...headers, "Content-Type": "image/jpeg" },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
