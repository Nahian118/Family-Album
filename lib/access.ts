import { createServerClient } from "@supabase/ssr";
export const configured = !!(
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY &&
  process.env.SUPABASE_SECRET_KEY &&
  process.env.APP_URL
);
export function connect(
  cookies: Parameters<typeof createServerClient>[2]["cookies"],
) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies },
  );
}
export async function access(db: ReturnType<typeof connect>) {
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return null;
  const { data: role, error } = await db.rpc("family_role");
  if (error) throw Error("Membership check failed");
  if (!role) {
    await db.auth.signOut({ scope: "local" });
    return null;
  }
  return { id: user.id, email: user.email!, admin: role === "admin" };
}
