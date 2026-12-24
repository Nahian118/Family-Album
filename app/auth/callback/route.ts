import { session } from "../../../lib/server";
import { configured, access } from "../../../lib/access";
import { redirect } from "next/navigation";
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code");
  if (!configured || !code) redirect("/login?error=auth");
  const db = await session();
  const { error } = await db.auth.exchangeCodeForSession(code);
  if (error) redirect("/login?error=auth");
  if (!(await access(db))) redirect("/login?error=private");
  redirect("/");
}
