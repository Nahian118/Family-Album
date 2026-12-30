import sharp from "sharp";
import { previewLink } from "../../../../lib/share";
import { service } from "../../../../lib/server";
import { budget } from "../../../../lib/budget";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, noarchive",
  "Content-Type": "image/jpeg",
};

async function collage(images: { bytes: Buffer; rotation: number }[]) {
  if (!images.length)
    return sharp("public/cover.webp").resize(1200, 630).jpeg().toBuffer();
  const boxes =
    images.length === 1
      ? [[0, 0, 1200, 630]]
      : images.length === 2
        ? [
            [0, 0, 596, 630],
            [604, 0, 596, 630],
          ]
        : [
            [0, 0, 738, 630],
            [746, 0, 454, 311],
            [746, 319, 454, 311],
          ];
  const tiles = await Promise.all(
    images.map(async ({ bytes, rotation }, i) => {
      const [left, top, width, height] = boxes[i];
      const input = await sharp(bytes)
        .rotate(rotation)
        .resize(width, height, { fit: "cover", position: "attention" })
        .png()
        .toBuffer();
      return { left, top, input };
    }),
  );
  return sharp({
    create: { width: 1200, height: 630, channels: 3, background: "#fffaf1" },
  })
    .composite(tiles)
    .jpeg({ quality: 84 })
    .toBuffer();
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await params;
    const link = await previewLink(code);
    if (!link) return new Response(null, { status: 404, headers });
    if (!(await budget("cover:" + link.album_id, 120, 60)))
      return new Response(null, { status: 429, headers });
    const images: { bytes: Buffer; rotation: number }[] = [];
    if (!link.passhash) {
      const db = service();
      let query = db
        .from("photos")
        .select("id,rotation")
        .eq("family_id", link.albums.family_id)
        .eq("album_id", link.album_id);
      if (!link.future) query = query.lte("album_added_at", link.created_at);
      const { data } = await query
        .order("is_video")
        .order("created_at", { ascending: false })
        .order("id")
        .limit(3)
        .throwOnError();
      const thumbs = await Promise.all(
        data.map(async (p) => {
          const { data: thumb } = await db.storage
            .from("family-photos")
            .download(p.id + "/thumb.webp");
          return thumb
            ? {
                bytes: Buffer.from(await thumb.arrayBuffer()),
                rotation: p.rotation || 0,
              }
            : null;
        }),
      );
      for (const thumb of thumbs) if (thumb) images.push(thumb);
    }
    return new Response(new Uint8Array(await collage(images)), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
