import { service } from "./server";
import { viewPath } from "./preview";
import { backup } from "./archive";
import type { Drive } from "./drive";
export async function clean() {
  const db = service();
  for (;;) {
    const { data, error } = await db
      .from("photo_cleanup")
      .select("id")
      .limit(100);
    if (error) throw error;
    if (!data.length) return;
    const ids = data.map((r) => r.id);
    const removed = await db.storage
      .from("family-photos")
      .remove(
        ids.flatMap((id) => [
          id + "/full.jpg",
          id + "/thumb.webp",
          viewPath(id),
        ]),
      );
    if (removed.error) throw removed.error;
    const cleared = await db.from("photo_cleanup").delete().in("id", ids);
    if (cleared.error) throw cleared.error;
  }
}
export async function sweep(
  storage = service().storage.from("family-photos"),
  now = Date.now(),
) {
  let count = 0;
  for (;;) {
    const { data, error } = await storage.list("incoming", {
      limit: 100,
      sortBy: { column: "created_at", order: "asc" },
    });
    if (error) throw error;
    const stale = data.filter(
      (item) => item.created_at && Date.parse(item.created_at) < now - 7200000,
    );
    if (!stale.length) return count;
    const removed = await storage.remove(
      stale.map((item) => "incoming/" + item.name),
    );
    if (removed.error) throw removed.error;
    if (!removed.data?.length) throw Error("Staging cleanup stalled");
    count += removed.data.length;
    if (data.length < 100) return count;
  }
}
export async function batches(
  next: () => Promise<Drive[]>,
  run: (row: Drive) => Promise<void>,
  deadline: number,
) {
  let processed = 0,
    failed = 0;
  while (Date.now() < deadline) {
    const rows = await next();
    if (!rows.length) return { processed, failed, pending: false };
    const results = await Promise.allSettled(rows.map(run));
    processed += rows.length;
    failed += results.filter((r) => r.status === "rejected").length;
  }
  return { processed, failed, pending: true };
}
export async function maintenance() {
  const start = Date.now(),
    db = service(),
    now = new Date(start).toISOString();
  const tasks = await Promise.allSettled([
    sweep(),
    clean(),
    db.from("request_windows").delete().lt("resets", now).throwOnError(),
    db.from("album_links").delete().lt("expires_at", now).throwOnError(),
    batches(
      async () => {
        const { data, error } = await db
          .from("drives")
          .select("*")
          .eq("active", true)
          .not("secret", "is", null)
          .or(
            "attempted_at.is.null,attempted_at.lt." +
              new Date(start - 12 * 3600000).toISOString(),
          )
          .order("attempted_at", { nullsFirst: true })
          .order("id")
          .limit(3);
        if (error) throw error;
        return data as Drive[];
      },
      (row) => backup(row, 2),
      start + 41000,
    ),
  ] as const);
  const result = tasks[4].status === "fulfilled" ? tasks[4].value : null;
  const failed = tasks.filter((t) => t.status === "rejected").length;
  const ok = !!result && !result.pending && !result.failed && !failed;
  if (!ok)
    console.error("Scheduled maintenance needs attention", { failed, result });
  return {
    ok,
    failedTasks: failed,
    backups: result,
    stagingRemoved: tasks[0].status === "fulfilled" ? tasks[0].value : null,
  };
}
