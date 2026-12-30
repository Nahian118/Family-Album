const fs = require("node:fs");
const assert = require("node:assert/strict");
module.exports = async function layouts(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5500);
  const family = {
    name: "Father’s Side · Extended Family",
    id: "family",
    role: "owner",
  };
  const profile = { display_name: "Aunt Sara", relationship: "Aunt" };
  const email = "another.very.long.email.address.for.a.relative@example.com";
  const albums = [
    "Reunion",
    "Grandma’s birthday in the garden",
    "New Year",
    "Summer holiday",
    "a".repeat(98),
  ].map((title, i) => ({ title, id: "a" + i }));
  const photos = Array.from({ length: 6 }, (_, i) => ({
    profiles: profile,
    id: String(i),
    album_id: "a0",
    caption: i === 1 ? "A".repeat(150) : "Our afternoon by the lake",
    created_at: "2026-09-12",
    date: "2026-09-12",
  }));
  const data = {
    current: family,
    profile: null,
    spaces: [
      family,
      {
        name: "Extended family",
        role: "member",
        id: "two",
        expires_at: "2027-01-01",
      },
    ],
    drive: { connected: true, account: email, folder: "Family Albums" },
    me: { id: "1", admin: true, email: "owner@example.com" },
    invites: [{ email, role: "admin" }],
    albums: albums.map((a, i) => ({
      ...a,
      cover: i ? [] : [photos[5]],
      stats: [{ count: i ? 0 : photos.length }],
    })),
    photos,
    links: ["a1"],
  };
  const link = origin + "/shared#" + "a".repeat(36) + "." + "b".repeat(64);
  const issues = [];
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  async function check(name) {
    for (const width of [320, 390, 540, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width === 768 ? 432 : 844 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      });
      const bad = await page.evaluate(() => {
        const nodes = [
          document.documentElement,
          ...document.querySelectorAll(
            "dialog[open],dialog[open] aside,form,fieldset,header,.viewer,.storage-card,main,.wrap,.album-stack,.photo-options,.print,.family-row,.album-tools,.family-tools",
          ),
        ];
        return nodes
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map(
            (n) =>
              n.tagName +
              "." +
              n.className +
              " +" +
              (n.scrollWidth - n.clientWidth),
          );
      });
      if (bad.length) issues.push([name, width, bad]);
      if (process.env.LAYOUT_SHOTS && [320, 390, 768, 1440].includes(width)) {
        await page.screenshot({
          path: ".runtime/" + name + width + ".jpg",
          quality: 75,
        });
      }
    }
  }
  const close = async () => {
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "hidden" });
  };
  try {
    for (const path of ["login", "about", "privacy", "terms"]) {
      await page.goto(origin + "/" + path);
      await check(path);
    }
    await page.route(origin + "/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync(".next/server/app/index.html"),
      }),
    );
    const batches = [];
    await page.route(origin + "/api**", async (route) => {
      const req = route.request(),
        url = req.url();
      const thumbs = new URL(url).searchParams.get("thumbs");
      if (thumbs) {
        const ids = thumbs.split(",");
        batches.push(ids);
        const form = new FormData();
        for (const id of ids)
          form.append(
            id,
            new Blob([fs.readFileSync("public/cover.webp")], {
              type: "image/webp",
            }),
            "thumb.webp",
          );
        const response = new Response(form);
        return route.fulfill({
          contentType: response.headers.get("content-type"),
          body: Buffer.from(await response.arrayBuffer()),
        });
      }
      if (url.includes("comments")) return route.fulfill({ json: [] });
      if (url.includes("photo="))
        return route.fulfill({ path: "public/cover.webp" });
      if (url.includes("quota"))
        return route.fulfill({ json: { limit: 2000, usage: 1900 } });
      if (url.includes("/api/shared"))
        return route.fulfill({
          json: { title: "Family memories", photos, downloads: true },
        });
      if (req.method() === "POST") {
        const body = req.postDataBuffer().toString();
        if (body.includes("profile")) data.profile = profile;
        return route.fulfill({
          json: body.includes("enableShare")
            ? { url: link, qr: "/cover.webp", cover: "/cover.webp" }
            : { url: null, shared: false },
        });
      }
      return route.fulfill({ json: data });
    });
    await page.goto(origin + "/");
    await page.getByPlaceholder("Uncle Rahim").waitFor();
    await check("onboard");
    await page.getByPlaceholder("Uncle Rahim").fill("Aunt Sara");
    await page.getByPlaceholder("Uncle", { exact: true }).fill("Aunt");
    await click("Open album");
    await page.locator(".album-stack").first().waitFor();
    assert.equal(await page.locator(".album-stack").count(), albums.length);
    assert.equal(await page.locator(".print").count(), 0);
    assert.equal(await page.getByText("Empty album").count(), 4);
    await check("shelf");
    await click("All photos and videos");
    await page.locator(".print").first().waitFor();
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll(".print img"))
          .slice(0, 4)
          .filter((i) => i.naturalWidth).length === 4,
    );
    assert.ok(batches.some((ids) => ids.join(",") === "0,1,2,3"));
    await check("timeline");
    await click("All Memories");
    await click("Reunion");
    await page.getByText("Download ZIP").waitFor();
    await check("album");
    for (const [name, label] of [
      ["Manage family", "family"],
      ["Storage & recovery", "storage"],
      ["New sub-album", "new"],
      ["Share album", "sharing"],
      ["Add Photos & Videos", "upload"],
    ]) {
      await click(name);
      await page.locator("dialog").waitFor();
      if (label === "upload")
        await page.locator("[type=file]").setInputFiles({
          name: "photo".repeat(16) + ".webp",
          mimeType: "image/webp",
          buffer: fs.readFileSync("public/cover.webp"),
        });
      if (label === "sharing") {
        await page.getByLabel("Link expires").selectOption("custom");
      }
      await check(label);
      if (label === "sharing") {
        await page.getByLabel("Link expires").selectOption("7");
        await click("Enable anyone with the link");
        await page.getByLabel("Album link").waitFor();
        await check("active");
      }
      await close();
    }
    await page.getByRole("button", { name: /Switch/ }).click();
    await check("spaces");
    await close();
    await page.locator(".print").first().click();
    await check("viewer");
    await page.getByLabel("Photo options").click();
    await check("options");
    const box = await page.locator(".photo-options").boundingBox();
    assert.ok(
      box.y >= 0 && box.y + box.height <= page.viewportSize().height + 1,
    );
    await page.getByText("Edit memory").click();
    await check("edit");
    await close();
    await page.goto(link);
    await click("Play slideshow");
    await click("Pause");
    await check("guest");
    console.log("Layout overflow", JSON.stringify(issues));
    assert.deepEqual(issues, []);
  } finally {
    await page.close();
  }
};
