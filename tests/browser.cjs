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
    const selector = "a".repeat(16),
      key = "b".repeat(22);
    const link = origin + "/album/" + selector + "#" + key;
    await page.route(origin + "/album/" + selector, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync(".next/server/app/shared.html"),
      }),
    );
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "share", {
        value: async (invitation) => {
          window.invitation = invitation;
        },
      }),
    );
    let shared = false;
    await page.route(origin + "/temporary", (route) => {
      transfers.push([
        route.request().method(),
        route.request().postDataBuffer().length,
      ]);
      return route.fulfill({ json: {} });
    });
    const viewerRequests = [];
    const details = {
      time: "11:22:33",
      location: "23.710400, 90.407440",
      camera: "Camera 1",
      resolution: "1100 × 500",
    };
    let slow = true,
      locked = false;
    await page.route(origin + "/api**", async (route) => {
      const request = route.request();
      if (request.url().startsWith(origin + "/api/shared")) {
        if (
          !shared ||
          request.headers().authorization !== "Bearer " + selector + "." + key
        )
          return route.fulfill({ status: 404 });
        if (
          locked &&
          request.headers()["x-album-password"] !== "guest-password" &&
          request.headers()["x-album-session"] !== "guest-session"
        )
          return route.fulfill({ status: 401 });
        if (request.url().endsWith("&info"))
          return route.fulfill({ json: details });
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
            memory: "Sunday in the garden",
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
        if (action === "movePreviews")
          return route.fulfill({
            json: { after: "", checked: 2, freed: 750000, failed: 0 },
          });
        if (action === "audience") return route.fulfill({ json: { shared } });
        if (["shareStatus", "enableShare", "revokeShare"].includes(action)) {
          if (action !== "shareStatus") shared = action === "enableShare";
          return route.fulfill({
            json: { url: shared ? link : null, cover: "/cover.webp" },
          });
        }
        if (action === "caption") return route.fulfill({ json: true });
        if (action === "editProfile") {
          const field = (key) =>
            body
              .toString()
              .split('name="' + key + '"\r\n\r\n')[1]
              .split("\r\n")[0]
              .trim();
          profiles.display_name = field("name");
          profiles.relationship = field("relationship");
          return route.fulfill({ json: true });
        }
        if (action === "deletePhoto") {
          const id = body.toString().match(/name="id"\r\n\r\n([^\r\n]+)/)?.[1];
          const index = data.photos.findIndex((item) => item.id === id);
          assert.ok(index >= 0);
          data.photos.splice(index, 1);
          return route.fulfill({ json: true });
        }
        if (action === "album" || action === "editAlbum") {
          const field = (key) =>
            body
              .toString()
              .split('name="' + key + '"\r\n\r\n')[1]
              .split("\r\n")[0];
          const album = {
            title: field("title"),
            parent_id: field("parent_id"),
            memory: field("memory"),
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
      if (request.url().endsWith("&info"))
        return route.fulfill({ json: details });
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
      if (request.url().includes("photo=clip&view")) {
        const query = new URL(request.url()).searchParams,
          level = query.get("hls"),
          base = "/api?photo=clip&view";
        if (level) {
          const body =
            level === "master"
              ? "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\n" +
                base +
                "&hls=low\n#EXT-X-STREAM-INF:BANDWIDTH=1500000\n" +
                base +
                "&hls=high\n"
              : fs
                  .readFileSync(".runtime/" + level + ".m3u8", "utf8")
                  .replace(
                    /#EXT-X-MAP:URI="\w+\.mp4",BYTERANGE="(\d+)@(\d+)"/g,
                    (_, size, start) =>
                      '#EXT-X-MAP:URI="' +
                      base +
                      "&quality=" +
                      level +
                      "&piece=" +
                      start +
                      "-" +
                      (Number(start) + Number(size) - 1) +
                      '"',
                  )
                  .replace(
                    /#EXT-X-BYTERANGE:(\d+)@(\d+)\r?\n\w+\.mp4/g,
                    (_, size, start) =>
                      base +
                      "&quality=" +
                      level +
                      "&piece=" +
                      start +
                      "-" +
                      (Number(start) + Number(size) - 1),
                  );
          return route.fulfill({
            contentType: "application/vnd.apple.mpegurl",
            body,
          });
        }
        const quality = query.get("quality");
        const clip = fs.readFileSync(".runtime/" + quality + ".mp4");
        const range = query.get("piece")?.match(/(\d+)-(\d+)/);
        if (!range)
          return route.fulfill({ contentType: "video/mp4", body: clip });
        levels.add(quality);
        return route.fulfill({
          status: 200,
          contentType: "video/mp4",
          body: clip.subarray(+range[1], +range[2] + 1),
        });
      }
      if (request.url().includes("media=video"))
        return route.fulfill({
          json: { photos: data.photos.filter((p) => p.is_video), total: 1 },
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
    const editProfile = page.getByRole("button", { name: "Edit profile" });
    await editProfile.click();
    const displayName = page.getByLabel("Family display name");
    const relationship = page.getByLabel("Relationship", { exact: true });
    assert.equal(await displayName.inputValue(), "Sara");
    assert.equal(await relationship.inputValue(), "Cousin");
    await displayName.fill("Sara Ali");
    await relationship.fill("Aunt");
    await page.getByText("Save profile").click();
    await page.getByText("Profile updated.").waitFor();
    await editProfile.click();
    assert.equal(await displayName.inputValue(), "Sara Ali");
    assert.equal(await relationship.inputValue(), "Aunt");
    await page.getByText("Cancel", { exact: true }).click();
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
    await page.getByRole("button", { name: "Share invitation" }).click();
    const invitation = await page.evaluate(() => window.invitation);
    assert.equal(invitation.url, link);
    assert.match(invitation.text, /Reunion.*MemoryLane/);
    await page.locator(".share-card img").waitFor();
    await page.goto(link);
    await page.getByText("Sunday in the garden").waitFor();
    await page.getByText("Play slideshow").click();
    await page
      .locator("dialog .memory-location.compact")
      .getByText("Dhaka, Bangladesh")
      .waitFor();
    await page.locator("dialog .photo-info").getByText("Camera 1").waitFor();
    assert.match(
      await page.locator("dialog .memory-location a").getAttribute("href"),
      /23\.710400%2C%2090\.407440/,
    );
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
    assert.equal(await page.locator("dialog .photo-facts summary").count(), 0);
    await page
      .locator("dialog .memory-location")
      .getByText("Dhaka, Bangladesh")
      .waitFor();
    await page
      .locator("dialog .byline")
      .getByText(/Uploaded by/)
      .waitFor();
    assert.match(
      await page.locator("dialog .byline").innerText(),
      /Sara Ali.*Aunt/s,
    );
    await page.locator("dialog .photo-info").getByText("Camera 1").waitFor();
    await page.getByLabel("Photo options").click();
    await page.getByText("Edit memory").click();
    await page
      .getByLabel("Caption", { exact: true })
      .fill("First Eid together");
    await page.getByLabel("Memory date").fill("1998-01-30");
    assert.equal(
      await page.getByLabel("Location", { exact: true }).inputValue(),
      "Dhaka, Bangladesh",
    );
    assert.equal(
      await page.locator('input[name="info-location"]').inputValue(),
      "23.710400, 90.407440",
    );
    await page.getByLabel("Location", { exact: true }).fill("Savar");
    await page.getByText("Save memory").click();
    await page
      .locator("dialog .memory-location.compact")
      .getByText("Savar")
      .waitFor();
    await page
      .locator(".print .memory-location.compact")
      .getByText("Savar")
      .waitFor();
    await page.locator("dialog").getByText("30 January 1998").waitFor();
    await page.locator(".print").getByText("First Eid together").waitFor();
    await page.getByLabel("Photo options").click();
    await page.getByText("Edit memory").click();
    await page.getByLabel("Caption", { exact: true }).fill("");
    await page.getByText("Save memory").click();
    const blank = page.locator(".print").filter({ hasText: "Savar" });
    await blank.locator(".memory-location:not(.compact)").waitFor();
    assert.equal(await blank.locator("p").count(), 0);
    assert.match(await blank.innerText(), /30 January 1998/);
    await page
      .locator("dialog .memory-location:not(.compact)")
      .getByText("Savar")
      .waitFor();
    await page.locator("dialog .write-memory").click();
    await page.getByLabel("Caption", { exact: true }).fill("Story added later");
    await page.getByText("Save memory").click();
    await page.locator(".print").getByText("Story added later").waitFor();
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
    assert.equal(
      await page.locator(".upload-review").evaluate((el) => el.open),
      false,
    );
    assert.equal(transfers.length, 0);
    await page.getByText("Upload 2 photos").click();
    await page.locator("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(
      transfers.map(([action]) => action),
      ["stage", "PUT", "upload", "upload"],
    );
    assert.deepEqual(memories, [
      ["", ""],
      ["", ""],
    ]);
    assert.equal(transfers[1][1], 5000000);
    assert.ok(
      transfers.every(([action, size]) => action === "PUT" || size < 4500000),
    );
    await page
      .getByText("Add Photos & Videos", { exact: true })
      .first()
      .click();
    const fixture = await require("sharp")({
      create: { width: 160, height: 90, channels: 3, background: "blue" },
    })
      .withExif({
        IFD0: { Make: "Example", Model: "Camera" },
        IFD2: { DateTimeOriginal: "2021:09:16 08:12:45" },
        IFD3: {
          GPSLatitudeRef: "N",
          GPSLatitude: "23/1 30/1 0/1",
          GPSLongitudeRef: "E",
          GPSLongitude: "90/1 15/1 0/1",
        },
      })
      .jpeg()
      .toBuffer();
    await page.locator("[type=file]").setInputFiles({
      name: "example.jpg",
      mimeType: "image/jpeg",
      buffer: fixture,
    });
    await page.locator(".upload-review summary").click();
    await page.getByLabel("Time taken").waitFor();
    assert.equal(await page.getByLabel("Time taken").inputValue(), "08:12:45");
    assert.equal(
      await page.getByLabel("Memory date").inputValue(),
      "2021-09-16",
    );
    assert.equal(
      await page.getByLabel("Camera or phone").inputValue(),
      "Example Camera",
    );
    await page.waitForFunction(() =>
      document
        .querySelector('input[placeholder="Place name"]')
        ?.value.includes("Dhaka, Bangladesh"),
    );
    await page.getByLabel("Location", { exact: true }).fill("Dhaka");
    await page.getByLabel("Write a memory").fill("At the lake");
    await page.getByLabel("Memory date").fill("1995-05-12");
    await page.getByText("Upload 1 photo").click();
    await page.locator("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(memories.at(-1), ["At the lake", "1995-05-12"]);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByText("Download ZIP").click(),
    ]);
    assert.equal(download.suggestedFilename(), "Reunion.zip");
    await page.getByRole("button", { name: "Storage & recovery" }).click();
    await page
      .getByText("Your Google account is nearly full.", { exact: false })
      .waitFor();
    page.once("dialog", (d) => d.accept());
    await page.getByText("Move previews to Drive").click();
    await page
      .getByText("Checked 2 Drive photos. Freed 0.75 MB in Supabase.")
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
    await page.getByText("Load more", { exact: false }).waitFor();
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
    await page.getByText("Load more", { exact: false }).waitFor();
    const [fullAlbum] = await Promise.all([
      page.waitForEvent("download", { timeout: 20000 }),
      page.getByText("Download ZIP").click(),
    ]);
    const exported = await require("jszip").loadAsync(
      fs.readFileSync(await fullAlbum.path()),
    );
    assert.equal(Object.keys(exported.files).length, 33);
    // Delete at the end of the loaded page, then continue at the same slot.
    await page.getByRole("button", { name: "Photos", exact: true }).click();
    await page.locator(".print").first().click();
    await page.getByLabel("Previous photo").click();
    await page.getByText("30 / 33").waitFor();
    async function deletePhoto(accept = true) {
      await page.getByLabel("Photo options").click();
      page.once("dialog", (d) => (accept ? d.accept() : d.dismiss()));
      await page.getByText("Delete photo", { exact: true }).click();
    }
    await deletePhoto(false);
    await page
      .locator(".memory-story")
      .filter({ hasText: "Page item 30" })
      .waitFor();
    await deletePhoto();
    await page.getByText("30 / 32").waitFor();
    await page
      .locator(".memory-story")
      .filter({ hasText: "Page item 31" })
      .waitFor();
    await deletePhoto();
    await page.getByText("30 / 31").waitFor();
    await page
      .locator(".memory-story")
      .filter({ hasText: "Page item 32" })
      .waitFor();
    await page.getByLabel("Next photo").click();
    await deletePhoto();
    await page.getByText("30 / 30").waitFor();
    await page
      .locator(".memory-story")
      .filter({ hasText: "Page item 32" })
      .waitFor();
    await page.goBack();
    await page.locator(".viewer").waitFor({ state: "hidden" });
    await page.waitForFunction(() => {
      const el = document.getElementById("memory-32");
      return (
        document.activeElement === el &&
        el.getBoundingClientRect().top < innerHeight &&
        el.getBoundingClientRect().bottom > 0
      );
    });
    assert.equal(
      await page
        .getByRole("button", { name: "Photos", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(await page.locator(".print").count(), 30);
    console.log(
      "Repeated deletion, page boundary, last item and grid position passed",
    );
    fs.mkdirSync(".runtime", { recursive: true });
    const levels = new Set();
    for (const quality of ["low", "high"])
      require("node:child_process").execFileSync(require("ffmpeg-static"), [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=" +
          (quality === "low" ? "180x320" : "360x640") +
          ":rate=30",
        "-t",
        "12",
        "-c:v",
        "libx264",
        "-g",
        "120",
        "-sc_threshold",
        "0",
        "-hls_segment_type",
        "fmp4",
        "-hls_time",
        "4",
        "-hls_flags",
        "single_file+independent_segments",
        "-hls_playlist_type",
        "vod",
        "-hls_segment_filename",
        ".runtime/" + quality + ".mp4",
        ".runtime/" + quality + ".m3u8",
      ]);
    data.photos = [
      data.photos[0],
      {
        ...data.photos[1],
        id: "clip",
        adaptive: true,
        is_video: true,
        caption: "At the park",
      },
    ];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + "/");
    await page.locator(".album-stack").first().click();
    await page.getByRole("button", { name: "Videos", exact: true }).click();
    await page.locator(".clip-label").click();
    assert.equal(await page.locator(".print").count(), 1);
    const video = page.locator("video");
    await video.evaluate((v) => v.play());
    await page.waitForFunction(
      () => document.querySelector("video").currentTime > 0.1,
    );
    await video.evaluate((v) => {
      v.currentTime = 1.5;
    });
    await page.waitForFunction(
      () => document.querySelector("video").currentTime > 1.6,
    );
    await page.waitForFunction(
      () => document.querySelector("video").buffered.end(0) > 6,
    );
    assert.ok(
      levels.has("low") && levels.has("high"),
      JSON.stringify([...levels]),
    );
    await page.getByLabel("Video options").click();
    assert.equal(await page.getByText("Rotate left").count(), 0);
    await page.getByText("Move to album").waitFor();
    page.once("dialog", (d) => d.accept());
    await page.getByText("Delete video", { exact: true }).click();
    await page.getByText("No videos in this view.").waitFor();
    await page.waitForFunction(() => !history.state?.viewer);
    assert.equal(
      await page
        .getByRole("button", { name: "Videos", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    console.log("Video filter, playback, seek and options passed");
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
      const story = page.getByLabel("Album memory", { exact: true });
      assert.equal(await story.evaluate((el) => el.checkValidity()), false);
      await story.fill("   ");
      assert.equal(await story.evaluate((el) => el.checkValidity()), false);
      await story.fill("Our family at " + title);
      await button("Create album").click();
      await button(title).waitFor();
    }
    await button("Picnic").click();
    await page.waitForURL(/album=3$/);
    await page.getByText("Our family at Picnic").waitFor();
    await button("Edit album").click();
    const memory = page.getByLabel("Album memory", { exact: true });
    assert.equal(await memory.inputValue(), "Our family at Picnic");
    await memory.fill("A rainy afternoon at the lake");
    await button("Save album").click();
    await page.getByText("A rainy afternoon at the lake").waitFor();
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
    await page
      .getByLabel("Album memory", { exact: true })
      .fill("A family reunion");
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
