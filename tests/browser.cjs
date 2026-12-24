// Run after npm run build. No real login or uploads are performed.
const { chromium } = require("playwright-core");
const next = require("next");
const http = require("node:http");
const assert = require("node:assert/strict");
const fs = require("node:fs");
async function check() {
  const app = next({ dev: false, hostname: "localhost", port: 3221 });
  await app.prepare();
  const srv = http
    .createServer(app.getRequestHandler())
    .listen(3221, "localhost");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const origin = "http://localhost:3221";
    await page.goto(origin + "/");
    assert.equal(page.url(), origin + "/login");
    assert.equal(await page.title(), "MemoryLane");
    assert.equal(await page.locator("h1").textContent(), "MemoryLane");
    const icon = await page
      .locator('link[rel="icon"]')
      .first()
      .getAttribute("href");
    assert.ok(icon?.startsWith("/favicon.ico"));
    const favicon = await page.request.get(new URL(icon, origin).href, {
      maxRedirects: 0,
    });
    assert.equal(favicon.status(), 200);
    assert.deepEqual(await favicon.body(), fs.readFileSync("app/favicon.ico"));
    assert.equal(
      (await page.request.get(origin + "/api/backup")).status(),
      401,
    );
    assert.equal(
      await page.evaluate(async () => (await fetch("/api")).status),
      401,
    );
    for (const [width, height] of [
      [1366, 768],
      [390, 844],
      [320, 680],
    ]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.getByText("Continue with Google").isVisible());
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      );
    }
    const login = await page.request.get(origin + "/auth/google", {
      maxRedirects: 0,
    });
    const destination = new URL(login.headers().location, origin);
    assert.ok(
      destination.pathname === "/auth/v1/authorize" ||
        destination.searchParams.get("error") === "config",
    );
    assert.equal(
      (await page.request.get(origin + "/api/shared")).status(),
      404,
    );
    assert.equal(
      (await page.request.post(origin + "/api/shared")).status(),
      405,
    );
    assert.equal((await page.request.post(origin + "/api")).status(), 401);
    for (const path of ["/about", "/privacy", "/terms"]) {
      const r = await page.goto(origin + path);
      assert.equal(page.url(), origin + path);
      assert.equal(r.status(), 200);
      assert.ok(r.headers()["content-security-policy-report-only"]);
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      );
    }
    assert.equal(
      (await page.request.post(origin + "/api/backup")).status(),
      401,
    );
    console.log("Login, API gate and public pages passed");
    // Render only the static application shell inside this test browser.
    // No app route, credentials, or live family records are involved.
    const profiles = { display_name: "Sara", relationship: "Cousin" };
    const data = {
      current: { name: "Test family", id: "t", role: "owner" },
      spaces: [{ name: "Test family", id: "t", role: "owner" }],
      drive: {
        connected: true,
        account: "owner@example.com",
        folder: "Family Album",
      },
      me: { id: "1", admin: true, email: "a@example.com" },
      profile: null,
      albums: [{ id: "a", title: "Reunion" }],
      invites: [],
      photos: ["1", "2"].map((id) => ({
        id,
        profiles,
        uploader_id: "1",
        album_id: "a",
        caption: "Picture " + id,
        created_at: "2026-01-01",
      })),
    };
    await page.route(origin + "/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync(".next/server/app/index.html"),
      }),
    );
    const transfers = [],
      memories = [];
    const link = origin + "/shared#" + "a".repeat(36) + "." + "b".repeat(64);
    let shared = false;
    await page.route(origin + "/temporary", (route) => {
      transfers.push([
        route.request().method(),
        route.request().postDataBuffer().length,
      ]);
      return route.fulfill({ json: {} });
    });
    const viewerRequests = [];
    let slow = true,
      locked = false;
    await page.route(origin + "/api**", async (route) => {
      const request = route.request();
      if (request.url().startsWith(origin + "/api/shared")) {
        if (
          !shared ||
          request.headers().authorization !== "Bearer " + link.split("#")[1]
        )
          return route.fulfill({ status: 404 });
        if (
          locked &&
          request.headers()["x-album-password"] !== "guest-password" &&
          request.headers()["x-album-session"] !== "guest-session"
        )
          return route.fulfill({ status: 401 });
        if (
          slow &&
          request.url().includes("?photo=1") &&
          !request.url().includes("thumb")
        ) {
          slow = false;
          await new Promise((resolve) => setTimeout(resolve, 7000));
        }
        if (request.url().includes("photo="))
          return route.fulfill({ path: "public/cover.webp" });
        return route.fulfill({
          json: {
            title: "Reunion",
            session: locked ? "guest-session" : undefined,
            downloads: locked,
            photos: data.photos.map((p) => ({ ...p, date: "2026-01-01" })),
          },
        });
      }
      if (request.method() === "POST") {
        const body = request.postDataBuffer();
        const action = body
          .toString("latin1")
          .match(/name="action"\r\n\r\n(\w+)/)?.[1];
        if (action === "audience") return route.fulfill({ json: { shared } });
        if (["shareStatus", "enableShare", "revokeShare"].includes(action)) {
          if (action !== "shareStatus") shared = action === "enableShare";
          return route.fulfill({ json: { url: shared ? link : null } });
        }
        if (action === "caption") return route.fulfill({ json: true });
        if (action === "album" || action === "editAlbum") {
          const field = (key) =>
            body
              .toString()
              .split('name="' + key + '"\r\n\r\n')[1]
              .split("\r\n")[0];
          const album = {
            title: field("title"),
            parent_id: field("parent_id"),
          };
          if (action === "album")
            data.albums.push({ id: String(data.albums.length), ...album });
          else
            Object.assign(
              data.albums.find((a) => a.id === field("id")),
              album,
            );
          return route.fulfill({ json: true });
        }
        if (action === "upload") {
          const text = body.toString("latin1");
          memories.push(
            ["caption", "memory_date"].map(
              (k) => text.split('name="' + k + '"\r\n\r\n')[1].split("\r\n")[0],
            ),
          );
        }
        if (action !== "profile") transfers.push([action, body.length]);
        if (action === "stage")
          return route.fulfill({
            json: { ticket: "sample", signedUrl: origin + "/temporary" },
          });
        data.profile = profiles;
        return route.fulfill({ json: true });
      }
      if (request.url().includes("comments"))
        return route.fulfill({ json: [] });
      if (request.url().includes("quota"))
        return route.fulfill({
          json: { limit: "15000000000", usage: "14000000000" },
        });
      if (request.url().includes("manifest"))
        return route.fulfill({
          json: { albums: data.albums, photos: data.photos, files: [] },
        });
      if (request.url().includes("photo=")) {
        if (request.url().includes("&view")) viewerRequests.push(request.url());
        return route.fulfill({ path: "public/cover.webp" });
      }
      const offset = Number(new URL(request.url()).searchParams.get("offset"));
      return route.fulfill({
        json: {
          ...data,
          total: data.photos.length,
          photos: data.photos.slice(offset, offset + 30),
        },
      });
    });
    await page.goto(origin + "/");
    await page.getByPlaceholder("Uncle Rahim").fill("Sara");
    await page.getByPlaceholder("Uncle", { exact: true }).fill("Cousin");
    await page.getByText("Open album").click();
    const banner = page.locator(".backup-notice");
    await banner.waitFor();
    for (const width of [1366, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const [box, text, action] = await Promise.all([
        banner.boundingBox(),
        banner.locator("p").boundingBox(),
        banner.locator("button").boundingBox(),
      ]);
      assert.ok(
        text.x >= box.x + 14 &&
          action.x + action.width <= box.x + box.width - 12,
      );
      if (width > 540)
        assert.ok(
          Math.abs(text.y + text.height / 2 - action.y - action.height / 2) < 2,
        );
      else
        assert.ok(
          Math.abs(text.x - action.x) < 2 &&
            action.y >= text.y + text.height - 1,
        );
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await banner.getByText("Set up backup").click();
    await page.getByText("Back up metadata to Drive").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reunion", exact: true }).click();
    await page.getByText("Share album").click();
    await page.getByText("Enable anyone with the link").click();
    assert.equal(await page.getByLabel("Album link").inputValue(), link);
    await page.goto(link);
    await page.getByText("Play slideshow").click();
    await page.waitForTimeout(6100);
    assert.ok(await page.locator("dialog").getByText("1 / 2").isVisible());
    await page.locator("dialog .guest-image img").waitFor();
    await page.waitForTimeout(4200);
    assert.ok(await page.locator("dialog").getByText("1 / 2").isVisible());
    await page.locator("dialog").getByText("2 / 2").waitFor();
    await page.getByText("Pause").click();
    await page.locator("dialog .guest-image img").waitFor();
    await page.locator("dialog").getByText("2 / 2").waitFor();
    await page.keyboard.press("Escape");
    locked = true;
    await page.reload();
    await page.getByLabel("Album password").fill("guest-password");
    await page.getByText("Open album").click();
    await page.getByText("Play slideshow").click();
    await page.getByText("Save preview").waitFor();
    await page.goto(origin + "/");
    await page.getByRole("button", { name: "Reunion", exact: true }).click();
    await page.getByText("Share album").click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByText("Stop sharing").click();
    await page.getByText("Private to family").waitFor();
    await page.goto(link);
    await page.getByText("This album link is no longer available.").waitFor();
    await page.goto(origin + "/");
    await page.getByRole("button", { name: "Reunion", exact: true }).click();
    console.log("Sharing, guest slideshow and revocation passed");
    await page.locator(".print").first().click();
    await page.locator("dialog .viewer img").waitFor();
    await page.getByLabel("Next photo").click();
    await page.locator("dialog .viewer img").waitFor();
    await page.getByLabel("Previous photo").click();
    await page.locator("dialog .viewer img").waitFor();
    await page.getByLabel("Next photo").click();
    assert.equal(
      viewerRequests.filter((url) => url.includes("photo=1&view")).length,
      1,
    );
    assert.equal(
      viewerRequests.filter((url) => url.includes("photo=2&view")).length,
      1,
    );
    await page.getByText("2 / 2").waitFor();
    await page.getByLabel("Photo options").click();
    await page.getByText("Edit memory").click();
    await page
      .getByLabel("Caption", { exact: true })
      .fill("First Eid together");
    await page.getByLabel("Memory date").fill("1998-01-30");
    await page.getByText("Save memory").click();
    await page.locator("dialog").getByText("30 January 1998").waitFor();
    await page.locator(".print").getByText("First Eid together").waitFor();
    await page.getByLabel("Photo options").click();
    await page.locator("dialog").getByText("Add Photos").click();
    await page.locator("[type=file]").setInputFiles([
      {
        name: "large.jpg",
        mimeType: "image/jpeg",
        buffer: Buffer.alloc(5000000),
      },
      {
        name: "small.webp",
        mimeType: "image/webp",
        buffer: fs.readFileSync("public/cover.webp"),
      },
    ]);
    await page.getByText("Upload 2 photos").click();
    assert.equal(transfers.length, 0);
    await page.getByLabel("Write a memory").nth(0).fill("At the lake");
    await page.getByLabel("Memory date").nth(0).fill("1995-05-12");
    await page.getByLabel("Write a memory").nth(1).fill("Dinner with cousins");
    await page.getByText("Upload 2 photos").click();
    await page.locator("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(
      transfers.map(([action]) => action),
      ["stage", "PUT", "upload", "upload"],
    );
    assert.deepEqual(memories, [
      ["At the lake", "1995-05-12"],
      ["Dinner with cousins", ""],
    ]);
    assert.equal(transfers[1][1], 5000000);
    assert.ok(
      transfers.every(([action, size]) => action === "PUT" || size < 4500000),
    );
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByText("Download ZIP").click(),
    ]);
    assert.equal(download.suggestedFilename(), "Reunion.zip");
    await page.getByRole("button", { name: "Storage & recovery" }).click();
    await page
      .getByText("Your Google account is nearly full.", { exact: false })
      .waitFor();
    const [archive] = await Promise.all([
      page.waitForEvent("download"),
      page.getByText("Download family archive").click(),
    ]);
    const zip = await require("jszip").loadAsync(
      fs.readFileSync(await archive.path()),
    );
    assert.ok(zip.file("family.json") && zip.file("Reunion/1.jpg"));
    await page.keyboard.press("Escape");
    await page.getByText("Test family · Switch").click();
    await page.getByText("Create family").waitFor();
    await page.keyboard.press("Escape");
    data.photos = Array.from({ length: 33 }, (_, i) => ({
      ...data.photos[0],
      id: String(i + 1),
      caption: "Page item " + (i + 1),
    }));
    await page.getByText("All Memories", { exact: true }).click();
    await page.getByRole("button", { name: "Reunion", exact: true }).click();
    await page.getByText("Load more photos", { exact: false }).waitFor();
    assert.equal(await page.locator(".print").count(), 30);
    await page.locator(".load-more").scrollIntoViewIfNeeded();
    await page.locator(".print").nth(32).waitFor();
    await page.locator(".print").nth(29).click();
    await page.getByLabel("Next photo").click();
    await page.getByText("31 / 33").waitFor();
    await page.goBack();
    await page.locator(".viewer").waitFor({ state: "hidden" });
    assert.equal(await page.locator(".print").count(), 33);
    await page.goForward();
    await page.getByText("31 / 33").waitFor();
    await page.keyboard.press("Escape");
    await page.getByText("All Memories", { exact: true }).click();
    await page.getByRole("button", { name: "Reunion", exact: true }).click();
    await page.getByText("Load more photos", { exact: false }).waitFor();
    const [fullAlbum] = await Promise.all([
      page.waitForEvent("download", { timeout: 20000 }),
      page.getByText("Download ZIP").click(),
    ]);
    const exported = await require("jszip").loadAsync(
      fs.readFileSync(await fullAlbum.path()),
    );
    assert.equal(Object.keys(exported.files).length, 33);
    data.photos = [];
    data.albums.push({ id: "c", title: "Cousins Side" });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(origin + "/");
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Cousins Side").click();
    for (const title of ["Eid 2026", "Picnic"]) {
      await button("New sub-album").click();
      assert.equal(await page.getByLabel("Parent album").inputValue(), "c");
      await page.getByLabel("Album title").fill(title);
      await button("Create album").click();
      await button(title).waitFor();
    }
    await button("Picnic").click();
    await page.waitForURL(/album=3$/);
    await page.goBack();
    await button("Picnic").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("album"), "c");
    await page.goBack();
    await button("Cousins Side").waitFor();
    assert.equal(new URL(page.url()).searchParams.has("album"), false);
    await page.goForward();
    await button("Picnic").waitFor();
    await page.goForward();
    await page.getByRole("heading", { name: "Picnic", exact: true }).waitFor();
    await page.locator(".album-breadcrumbs").getByText("Cousins Side").click();
    await button("Eid 2026").waitFor();
    await button("All Memories").click();
    assert.equal(await button("Picnic").count(), 0);
    await button("Reunion").click();
    await button("Edit album").click();
    await page.getByLabel("Parent album").selectOption("c");
    await button("Save album").click();
    await page.locator(".album-breadcrumbs").getByText("Cousins Side").click();
    await button("Reunion").waitFor();
    assert.equal(await page.locator(".album-stack").count(), 3);
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
    console.log("Nested album creation, navigation and moves passed");
    assert.deepEqual(errors, []);
    await require("./layout.cjs")(browser, origin);
    await require("./contributors.cjs")(browser, origin);
    await require("./smooth.cjs")(browser, origin);
    console.log(
      "Fixture onboarding, gallery, viewer, file selection and ZIP passed",
    );
  } finally {
    await browser.close();
    srv.close();
  }
}
check()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
