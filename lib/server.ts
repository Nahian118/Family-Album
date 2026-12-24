import { cookies } from "next/headers";
import { connect } from "./access";
import { createClient } from "@supabase/supabase-js";
export async function session() {
  const jar = await cookies();
  return connect({
    getAll: () => jar.getAll(),
    setAll(items) {
      for (const { name, value, options } of items)
        jar.set(name, value, options);
    },
  });
}
export function service() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
