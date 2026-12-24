import { NextRequest, NextResponse } from "next/server";
import { session } from "../../../lib/server";
import { access } from "../../../lib/access";
import { driveRow, scope, callback, seal } from "../../../lib/drive";
import { randomBytes, createHash } from "node:crypto";
export async function GET(req: NextRequest) {
  const db = await session(),
    me = await access(db);
  const space = req.nextUrl.searchParams.get("family") || "";
  const { data: role } = await db.rpc("space_role", { space });
  if (!me || !["owner", "admin"].includes(role))
    return new Response(null, { status: 403 });
  const active = role === "owner";
  const row = await driveRow(space, active);
  if (!active && row?.manager !== me.email.toLowerCase())
    return new Response(null, { status: 403 });
  try {
    if (!process.env.DRIVE_CLIENT_ID || !process.env.DRIVE_CLIENT_SECRET)
      throw Error();
    const state = crypto.randomUUID(),
      verifier = randomBytes(48).toString("base64url");
    const query = new URLSearchParams({
      client_id: process.env.DRIVE_CLIENT_ID,
      redirect_uri: callback(),
      response_type: "code",
      scope,
      access_type: "offline",
      prompt: "consent select_account",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    const res = NextResponse.redirect(
      "https://accounts.google.com/o/oauth2/v2/auth?" + query,
    );
    res.cookies.set(
      "drive-link",
      seal(
        JSON.stringify({
          state,
          space,
          active,
          id: row?.id,
          verifier,
          until: Date.now() + 600000,
        }),
        me.id,
      ),
      {
        httpOnly: true,
        secure: process.env.APP_URL!.startsWith("https:"),
        sameSite: "lax",
        path: "/api/drive/callback",
        maxAge: 600,
      },
    );
    return res;
  } catch {
    return NextResponse.redirect(
      new URL("/?drive=setup&family=" + space, process.env.APP_URL),
    );
  }
}
