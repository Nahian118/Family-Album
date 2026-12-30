// Run after next build. Simulate a messaging app fetching the URL without its fragment.
const assert = require("node:assert/strict");
const http = require("node:http");
const sharp = require("sharp");
const next = require("next");
async function check() {
  const code = "x_3wz27Y12D54rTa",
    origin = "http://localhost:3224";
  process.env.APP_URL = origin;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://mock.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test";
  const fetchLocal = globalThis.fetch;
  const colors = ["#bb1313", "#34b81a", "#0000dc"];
  const images = await Promise.all(
    colors.map((background) =>
      sharp({ create: { width: 128, height: 128, channels: 3, background } })
        .webp()
        .toBuffer(),
    ),
  );
  let protectedAlbum = false,
    revoked = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input.url || input);
    const path = url.pathname;
    if (url.origin === origin) return fetchLocal(input, init);
    if (path.endsWith("/album_links"))
      return Response.json(
        revoked
          ? []
          : [
              {
                token: code + "fixture",
                album_id: "demo",
                albums: { title: "Garden picnic", family_id: "family" },
                passhash: protectedAlbum ? "protected" : null,
                future: true,
              },
            ],
      );
    if (path.endsWith("/consume_budget")) return Response.json(true);
    if (path.endsWith("/photos"))
      return Response.json(
        colors.map((_, i) => ({ id: String(i), rotation: 0 })),
      );
    if (path.endsWith("/thumb.webp"))
      return new Response(images[path.split("/").at(-2)]);
    throw Error("Unexpected network request");
  };
  const app = next({ dev: false, hostname: "localhost", port: 3224 });
  await app.prepare();
  const srv = http.createServer(app.getRequestHandler());
  await new Promise((resolve) => srv.listen(3224, "localhost", resolve));
  try {
    const url = origin + "/album/" + code;
    const preview = async () =>
      await (
        await fetchLocal(url, {
          headers: { "User-Agent": "WhatsApp/2.24.1" },
          redirect: "error",
        })
      ).text();
    const html = await preview();
    assert.match(
      html.split("</head>")[0],
      /property="og:title" content="Garden picnic/,
    );
    assert.ok(
      html.includes('property="og:image" content="' + url + '/cover.jpg"'),
    );
    const cover = await fetchLocal(url + "/cover.jpg", { redirect: "error" });
    assert.equal(cover.status, 200);
    const data = await sharp(Buffer.from(await cover.arrayBuffer()))
      .raw()
      .toBuffer();
    for (const [x, y, channel] of [
      [100, 300, 0],
      [900, 100, 1],
      [900, 500, 2],
    ])
      assert.ok(data[(1200 * y + x) * 3 + channel] > 140);
    protectedAlbum = true;
    const locked = await preview();
    assert.ok(
      !locked.includes("Garden picnic") &&
        locked.includes("Password-protected album"),
    );
    revoked = true;
    assert.equal((await fetchLocal(url + "/cover.jpg")).status, 404);
    console.log(
      "Album preview metadata, three thumbnail tiles, password privacy and revocation passed.",
    );
  } finally {
    srv.close();
    await app.close();
  }
}
check().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
