import { NextRequest, NextResponse } from "next/server";
import { session, service } from "../../../../lib/server";
import { access } from "../../../../lib/access";
import {
  driveRow,
  callback,
  seal,
  unseal,
  tokens,
  Files,
} from "../../../../lib/drive";
export async function GET(req: NextRequest) {
  const db = await session(),
    me = await access(db);
  const target = new URL("/", process.env.APP_URL);
  target.searchParams.set("drive", "failed");
  try {
    if (!me) throw Error();
    const link = JSON.parse(
      unseal(req.cookies.get("drive-link")?.value || "", me.id),
    );
    const q = req.nextUrl.searchParams;
    if (
      link.until < Date.now() ||
      q.get("state") !== link.state ||
      !q.get("code")
    )
      throw Error();
    const { space, active } = link;
    target.searchParams.set("family", space);
    const { data: role } = await db.rpc("space_role", { space });
    const row = await driveRow(space, active);
    if (
      role !== (active ? "owner" : "admin") ||
      link.id !== row?.id ||
      (!active && !row) ||
      (row && row.manager !== me.email.toLowerCase())
    )
      throw Error();
    const token = await tokens({
      grant_type: "authorization_code",
      redirect_uri: callback(),
      code: q.get("code")!,
      code_verifier: link.verifier,
    });
    if (!token.refresh_token) throw Error();
    const files = new Files(token.access_token);
    const account = (await files.about()).user.emailAddress;
    if (!account || (row?.account && account !== row.account)) throw Error();
    const { data: family } = await db
      .from("families")
      .select("name")
      .eq("id", space)
      .single();
    const id = row?.id || crypto.randomUUID();
    if (!family) throw Error("Family unavailable");
    const folder = row?.folder || family.name;
    const root = row?.root || (await files.archive(folder, id));
    await files.check(root);
    const values = {
      root,
      folder,
      account,
      secret: seal(token.refresh_token, id),
    };
    const table = service().from("drives");
    const result = row
      ? await table
          .update(values)
          .eq("id", id)
          .eq("manager", row.manager)
          .select("id")
          .single()
      : await table.insert({
          ...values,
          id,
          family_id: space,
          active,
          manager: me.email.toLowerCase(),
        });
    if (result.error) throw Error();
    target.searchParams.set("drive", "connected");
  } catch {}
  const res = NextResponse.redirect(target);
  res.cookies.set("drive-link", "", { path: "/api/drive/callback", maxAge: 0 });
  return res;
}
