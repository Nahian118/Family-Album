import { service } from "../../../lib/server";
import { backup } from "../../../lib/archive";
export const maxDuration = 60;
export async function GET(req: Request) {
  if (
    !process.env.CRON_SECRET ||
    req.headers.get("authorization") !== "Bearer " + process.env.CRON_SECRET
  )
    return new Response(null, { status: 401 });
  const { data, error } = await service()
    .from("drives")
    .select("*")
    .eq("active", true)
    .not("secret", "is", null)
    .order("backed_up", { nullsFirst: true })
    .limit(10);
  if (error) return new Response(null, { status: 500 });
  const results = await Promise.allSettled(
    (data as import("../../../lib/drive").Drive[]).map(backup),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  return Response.json(
    { processed: data.length, failed },
    { status: failed ? 503 : 200 },
  );
}
