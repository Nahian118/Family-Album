import { service, type session } from "./server";
import { thumbBatchSize } from "./types";
import { uuid } from "./share";

export async function thumbnails(
  db: Awaited<ReturnType<typeof session>>,
  ids: string[],
) {
  const headers = {
    "Cache-Control": "private, no-store",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (ids.length > thumbBatchSize || ids.some((id) => !uuid.test(id)))
    return new Response(null, { status: 400, headers });

  // Use the viewer's RLS-filtered IDs, never the input, for privileged reads.
  const { data, error } = await db.from("photos").select("id").in("id", ids);
  if (error) throw error;
  const storage = service().storage.from("family-photos");
  const body = new FormData();
  await Promise.all(
    data.map(async ({ id }) => {
      const { data: blob } = await storage.download(id + "/thumb.webp");
      if (blob) body.append(id, blob, "thumb.webp");
    }),
  );
  return new Response(body, { headers });
}
