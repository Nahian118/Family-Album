import { maintenance } from "../../../lib/maintenance";
import { scheduleVideos } from "../../../lib/videoSandbox";
import { service } from "../../../lib/server";
import { uuid } from "../../../lib/share";
import { backfillPreview } from "../../../lib/preview";
export const maxDuration = 180;

// Optional, bounded backfill for photos uploaded before screen copies existed.
// Like the scheduled job this endpoint never returns private image data.
export async function POST(req: Request) {
  if (
    !process.env.CRON_SECRET ||
    req.headers.get("authorization") !== "Bearer " + process.env.CRON_SECRET
  )
    return new Response(null, { status: 401 });
  const params = new URL(req.url).searchParams;
  const space = params.get("family") || "",
    offset = Number(params.get("offset") || 0);
  if (!uuid.test(space) || !Number.isSafeInteger(offset) || offset < 0)
    return new Response(null, { status: 400 });
  const { data, error } = await service()
    .from("photos")
    .select("id")
    .eq("family_id", space)
    .eq("is_video", false)
    .order("created_at")
    .order("id")
    .range(offset, offset + 3);
  if (error) return new Response(null, { status: 503 });
  let ready = 0;
  for (let i = 0; i < data.length; i += 2) {
    const results = await Promise.allSettled(
      data.slice(i, i + 2).map((p) => backfillPreview(space, p.id)),
    );
    ready += results.filter((r) => r.status === "fulfilled").length;
  }
  return Response.json(
    { processed: data.length, ready },
    { status: ready === data.length ? 200 : 503 },
  );
}
export async function GET(req: Request) {
  if (
    !process.env.CRON_SECRET ||
    req.headers.get("authorization") !== "Bearer " + process.env.CRON_SECRET
  )
    return new Response(null, { status: 401 });
  scheduleVideos();
  const result = await maintenance();
  return Response.json(result, { status: result.ok ? 200 : 503 });
}
