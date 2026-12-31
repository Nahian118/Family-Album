import { memoryDay } from "../../../lib/memory";
import { loadPhotoInfo } from "../../../lib/photoInfoStore";
import { budget } from "../../../lib/budget";
import { authorizeLink, unlock, uuid, previewCode } from "../../../lib/share";
import { service } from "../../../lib/server";

import { seal, unseal } from "../../../lib/drive";
import { videoResponse } from "../../../lib/stream";
import { preview, rotatedCopy } from "../../../lib/preview";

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
    const params = new URL(req.url).searchParams;
    const photo = params.get("photo");
    let authorization = req.headers.get("authorization"),
      session = req.headers.get("x-album-session");
    const guest = params.get("guest");
    if (
      !authorization &&
      photo &&
      uuid.test(photo) &&
      guest &&
      (uuid.test(guest) || previewCode.test(guest))
    ) {
      const cookie = req.headers
        .get("cookie")
        ?.split(/; */)
        .find((c) => c.startsWith("clip-" + guest + "="))
        ?.split("=")[1];
      if (!cookie) return missing();
      const grant = JSON.parse(unseal(cookie, "clip:" + guest));
      if (
        grant.until < Date.now() ||
        !grant.authorization?.startsWith("Bearer " + guest + ".")
      )
        return missing();
      authorization = grant.authorization;
      session = grant.session;
    }
    const link = await authorizeLink(authorization);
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
      session,
    );
    if (!proof) return new Response(null, { status: 401, headers });
    const db = service();
    const entry = link.albums;

    if (photo === null) {
      const offset = Number(params.get("offset") || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) return missing();
      let query = db
        .from("photos")
        .select(
          "id,adaptive,is_video,rotation,caption,memory_date,taken_at,created_at",
          {
            count: "exact",
          },
        )
        .eq("family_id", entry.family_id)
        .eq("album_id", album);
      if (!link.future) query = query.lte("album_added_at", link.created_at);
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
          memory: entry.memory,
          total: count ?? photos.length,
          downloads: link.downloads,
          session: typeof proof === "string" ? proof : undefined,
          photos: photos.map((p) => ({
            id: p.id,
            adaptive: p.adaptive,
            is_video: p.is_video,
            rotation: p.rotation,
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
      .select("id,is_video,rotation,taken_at")
      .eq("album_id", album)
      .eq("family_id", entry.family_id)
      .eq("id", photo);
    if (!link.future) check = check.lte("album_added_at", link.created_at);
    const { data: allowed, error: photoError } = await check.maybeSingle();
    if (photoError) throw photoError;
    if (!allowed) return missing();
    if (params.has("info") && !allowed.is_video)
      return Response.json(
        await loadPhotoInfo(entry.family_id, photo, allowed.taken_at),
        { headers },
      );
    const storage = db.storage.from("family-photos");
    if (params.has("thumb")) {
      const { data } = await storage.download(photo + "/thumb.webp");
      return data
        ? new Response(data, {
            headers: { ...headers, "Content-Type": "image/webp" },
          })
        : missing();
    }
    if (
      allowed.is_video &&
      params.has("play") &&
      req.headers.get("authorization")
    ) {
      const selector = authorization!.slice(7).split(".")[0];
      const cookie = seal(
        JSON.stringify({ authorization, session, until: Date.now() + 3600000 }),
        "clip:" + selector,
      );
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          "Set-Cookie":
            "clip-" +
            selector +
            "=" +
            cookie +
            "; Path=/api/shared; HttpOnly; SameSite=Strict; Max-Age=3600" +
            (new URL(req.url).protocol === "https:" ? "; Secure" : ""),
        },
      });
    }
    if (allowed.is_video)
      return await videoResponse(entry.family_id, photo, req, headers);
    const image = await preview(entry.family_id, photo);
    return new Response(
      allowed.rotation ? await rotatedCopy(image, allowed.rotation) : image,
      {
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
      },
    );
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
