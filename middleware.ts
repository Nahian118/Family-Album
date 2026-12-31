import { NextRequest, NextResponse } from "next/server";
import { access, configured, connect } from "./lib/access";
export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // No session is possible without cookies. The handler independently verifies
  // authenticated actions and uses RLS for every requested photo.
  if (path === "/api" && configured) {
    if (!req.cookies.getAll().length)
      return NextResponse.json(
        { error: "Please sign in again." },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    if (
      req.method === "GET" ||
      req.headers.get("origin") === process.env.APP_URL
    )
      return NextResponse.next();
  }
  if (
    /^\/place-index\/\d{1,3}\.json$/.test(path) ||
    /^\/album\/[A-Za-z0-9_-]{16}(?:\/cover\.jpg)?$/.test(path) ||
    [
      "/login",
      "/about",
      "/terms",
      "/privacy",
      "/api/csp",
      "/auth/google",
      "/auth/callback",
      "/api/backup",
      "/shared",
      "/api/shared",
    ].includes(path)
  )
    return NextResponse.next();
  let res = NextResponse.next({ request: req });
  if (configured) {
    const db = connect({
      getAll: () => req.cookies.getAll(),
      setAll(items) {
        for (const { name, value } of items) req.cookies.set(name, value);
        res = NextResponse.next({ request: req });
        for (const { name, value, options } of items)
          res.cookies.set(name, value, options);
      },
    });
    if (await access(db)) {
      res.headers.set("Cache-Control", "private, no-store");
      return res;
    }
  }
  const denied =
    path === "/api" || path.startsWith("/api/")
      ? NextResponse.json({ error: "Please sign in again." }, { status: 401 })
      : NextResponse.redirect(new URL("/login", req.url));
  for (const cookie of res.cookies.getAll()) denied.cookies.set(cookie);
  return denied;
}
export const config = {
  matcher: ["/((?!_next/static/|_next/image|cover\\.webp$|favicon\\.ico$).*)"],
};
