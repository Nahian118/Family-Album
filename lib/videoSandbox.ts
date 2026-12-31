import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after } from "next/server";
import { Sandbox } from "@vercel/sandbox";
import { service } from "./service";
import { budget } from "./budget";

const minute = 60_000;
const timeout = 44 * minute;

export function scheduleVideos() {
  if (
    process.env.VERCEL_ENV !== "production" ||
    process.env.VIDEO_SANDBOX !== "1"
  )
    return;
  after(async () => {
    try {
      await startBatch();
    } catch (error) {
      // Avoid logging credentials, SDK request bodies or Drive URLs.
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      console.warn(
        "Video sandbox startup failed",
        status ?? "Check configuration and quota",
      );
    }
  });
}

export async function startBatch(
  loadWorker = () => readFile(join(process.cwd(), "worker/batch.cjs")),
) {
  const db = service();
  const cutoff = new Date(Date.now() - 10 * minute).toISOString();
  const { data: active } = await db
    .from("video_jobs")
    .select("id")
    .eq("state", "processing")
    .gte("updated_at", cutoff)
    .limit(1)
    .throwOnError();
  if (active.length) return;
  const { data: pending } = await db
    .from("video_jobs")
    .select("id")
    .or(`state.eq.queued,and(state.eq.processing,updated_at.lt.${cutoff})`)
    .limit(1)
    .throwOnError();
  if (!pending.length || !(await budget("video-sandbox", 1, 180))) return;

  const env: Record<string, string> = {};
  for (const key of [
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_SECRET_KEY",
    "DRIVE_CLIENT_ID",
    "DRIVE_CLIENT_SECRET",
    "DRIVE_KEY",
  ]) {
    const value = process.env[key];
    if (!value) throw Error("Missing worker setting");
    env[key] = value;
  }
  const content = await loadWorker();
  // Reserve the last ten minutes for the final encode and Drive uploads.
  env.VIDEO_DEADLINE = String(Date.now() + timeout - 10 * minute);
  const box = await Sandbox.create({
    persistent: false,
    timeout,
    resources: { vcpus: 2 },
  });
  try {
    await box.writeFiles([{ path: "batch.cjs", content }]);
    const setup = await box.runCommand({
      cmd: "npm",
      args: [
        "install",
        "--no-audit",
        "--no-fund",
        "--no-save",
        "sharp@0.34.5",
        "ffmpeg-static@5.3.0",
      ],
    });
    if (setup.exitCode !== 0) {
      console.warn(
        "Video sandbox dependency installation failed",
        setup.exitCode,
      );
      await box.stop();
      return;
    }
    await box.runCommand({
      cmd: "node",
      args: ["batch.cjs", "--batch"],
      env,
      detached: true,
    });
  } catch (error) {
    await box.stop().catch(() => {});
    throw error;
  }
}
