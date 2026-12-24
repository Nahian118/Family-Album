import { maintenance } from "../../../lib/maintenance";
export const maxDuration = 60;
export async function GET(req: Request) {
  if (
    !process.env.CRON_SECRET ||
    req.headers.get("authorization") !== "Bearer " + process.env.CRON_SECRET
  )
    return new Response(null, { status: 401 });
  const result = await maintenance();
  return Response.json(result, { status: result.ok ? 200 : 503 });
}
