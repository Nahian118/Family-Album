import { session } from "../../../lib/server";
import { configured } from "../../../lib/access";
import { redirect } from "next/navigation";
export async function GET() {
  if (!configured) redirect("/login?error=config");
  const db = await session();
  const { data } = await db.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: process.env.APP_URL + "/auth/callback",
      queryParams: { prompt: "select_account" },
    },
  });
  redirect(data.url || "/login?error=auth");
}
