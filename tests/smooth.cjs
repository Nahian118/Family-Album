const fs = require("node:fs");
const assert = require("node:assert/strict");
const sharp = require("sharp");

module.exports = async function smooth(browser, origin) {
  const samples = await Promise.all(
    [240, 960].map((height) =>
      sharp({
        create: { width: 480, height, channels: 3, background: "#a07654" },
      })
        .webp()
        .toBuffer(),
    ),
  );
  const profile = { display_name: "Sara", relationship: "Cousin" };
  const current = { id: "f", name: "Family", role: "member" };
  const photos = Array.from({ length: 30 }, (_, i) => ({
    id: String(i),
    caption: "Photo " + i,
    album_id: "a",
    uploader_id: "u",
    profiles: profile,
    created_at: "2026-01-01",
  }));
  const data = {
    me: { id: "u", email: "u@example.com" },
    current,
    spaces: [current],
    profile,
    drive: { connected: true },
    albums: [{ id: "a", title: "Family memories" }],
    photos,
    invites: [],
  };
  for (const width of [360, 768, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      hasTouch: width < 1000,
      reducedMotion: "reduce",
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", {
      rate: width === 360 ? 4 : 2,
    });
    if (width === 360)
      await page.addInitScript(() =>
        Object.defineProperty(navigator, "connection", {
          value: { saveData: true },
        }),
      );
    const views = [];
    let release;
    const wait = new Promise((resolve) => (release = resolve));
    let requested = 0;
    await page.route(origin + "/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync(".next/server/app/index.html"),
      }),
    );
    await page.route(origin + "/api**", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has("thumbs")) {
        const ids = params.get("thumbs").split(",");
        requested += ids.length;
        await wait;
        const form = new FormData();
        for (const id of ids)
          form.append(
            id,
            new Blob([samples[Number(id) % 2]], { type: "image/webp" }),
            "thumb.webp",
          );
        const res = new Response(form);
        return route.fulfill({
          contentType: res.headers.get("content-type"),
          body: Buffer.from(await res.arrayBuffer()),
        });
      }
      if (params.has("comments")) return route.fulfill({ json: [] });
      if (params.has("view")) views.push(params.get("photo"));
      if (params.has("photo"))
        return route.fulfill({ contentType: "image/webp", body: samples[0] });
      return route.fulfill({ json: data });
    });
    await page.goto(origin + "/");
    await page.locator(".album-stack").first().click();
    await page.locator(".print").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const positions = () =>
      page
        .locator(".print")
        .evaluateAll((nodes) =>
          nodes.map((n) => n.getBoundingClientRect().top),
        );
    const before = await positions();
    await page.waitForTimeout(300);
    release();
    await page.waitForFunction(
      () => document.querySelector(".print img")?.naturalWidth > 0,
    );
    await page.waitForTimeout(350);
    const after = await positions();
    const shift = Math.max(...before.map((top, i) => Math.abs(top - after[i])));
    console.log({ width, requested, shift });
    assert.ok(shift < 2, "Photo load moved cards by " + shift + "px");
    if (width === 360) assert.ok(requested <= 3);
    assert.ok(requested < photos.length);
    await page.locator(".print").first().click();
    await page.waitForFunction(
      () => document.querySelector("dialog .viewer img")?.naturalWidth > 0,
    );
    if (width === 360) {
      assert.deepEqual(views, ["0"]);
      const frame = page.locator("dialog .viewer");
      await frame.dispatchEvent("touchstart", {
        touches: [{ identifier: 1, clientX: 290, clientY: 160 }],
      });
      await frame.dispatchEvent("touchend", {
        touches: [],
        changedTouches: [{ identifier: 1, clientX: 50, clientY: 160 }],
      });
    } else await page.getByLabel("Next photo").click();
    await page.locator("dialog").getByText("2 / 30").waitFor();
    await page.close();
  }
};
