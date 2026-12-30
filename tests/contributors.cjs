const assert = require("node:assert/strict");
const fs = require("node:fs");
module.exports = async (browser, origin) => {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(6000);
  const current = { id: "f", name: "Family", role: "owner" };
  const profile = { display_name: "Sara", relationship: "Cousin" };
  const data = {
    current,
    spaces: [current],
    profile,
    me: { id: "u", admin: true, email: "owner@example.com" },
    albums: [
      { id: "a", title: "Reunion" },
      { id: "b", title: "Birthday" },
    ],
    photos: [],
    albumGrants: [],
    invites: [],
    drive: { connected: true },
  };
  await page.route(origin + "/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: fs.readFileSync(".next/server/app/index.html"),
    }),
  );
  let sent;
  await page.route(origin + "/api**", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      sent = await new Response(request.postDataBuffer(), {
        headers: { "Content-Type": request.headers()["content-type"] },
      }).formData();
      if (sent.get("action") === "rotatePhoto")
        return route.fulfill({ json: { rotation: 90 } });
      if (sent.get("action") === "audience")
        return route.fulfill({ json: { shared: true, future: true } });
      if (sent.get("action") === "movePhoto") {
        data.photos[0].album_id = "b";
        return route.fulfill({ json: { pending: false } });
      }
      return route.fulfill({ json: true });
    }
    if (request.url().includes("comments")) return route.fulfill({ json: [] });
    if (request.url().includes("photo="))
      return route.fulfill({ path: "public/cover.webp" });
    return route.fulfill({ json: data });
  });
  await page.goto(origin + "/");
  await page.getByLabel("Manage family").click();
  await page.getByLabel("Google email").fill("guest@example.com");
  for (const title of ["Reunion", "Birthday"])
    await page.getByRole("checkbox", { name: title, exact: true }).check();
  await page.getByLabel("Lifetime for Birthday").uncheck();
  await page.getByLabel("Last day for Birthday").fill("2099-12-31");
  assert.ok(
    await page
      .locator("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await page.getByText("Add email", { exact: true }).click();
  await page.getByText(/Invitation saved/).waitFor();
  assert.equal(sent.get("role"), "contributor");
  assert.deepEqual(sent.getAll("albums"), ["a", "b"]);
  assert.equal(sent.get("until-a"), "lifetime");
  assert.ok(Date.parse(sent.get("until-b")) > Date.now());
  data.photos = [
    {
      id: "photo",
      album_id: "a",
      profiles: profile,
      caption: "Garden",
      created_at: "2026-01-01",
    },
  ];
  await page.goto(origin + "/");
  await page.getByRole("button", { name: "Reunion", exact: true }).click();
  await page.locator(".print").first().click();
  await page.getByLabel("Photo options").click();
  await page.getByText("Rotate right").click();
  await page.locator('.photo-frame[data-rotation="90"]').waitFor();
  assert.equal(sent.get("degrees"), "90");
  const frame = await page.locator(".photo-orientation").boundingBox();
  const picture = await page.locator(".photo-orientation img").boundingBox();
  assert.ok(
    Math.abs(frame.width - picture.width) < 2 &&
      Math.abs(frame.height - picture.height) < 2,
  );
  await page.getByLabel("Photo options").click();
  await page.getByText("Move to album").click();
  await page.getByLabel("Destination album").selectOption("b");
  let message = "";
  page.once("dialog", async (d) => {
    message = d.message();
    await d.accept();
  });
  await page.getByText("Move photo", { exact: true }).click();
  await page.getByText("Moved to Birthday.").waitFor();
  assert.match(message, /guest link/);
  assert.equal(sent.get("guests"), "yes");
  assert.equal(sent.get("source"), "a");
  assert.equal(sent.get("destination"), "b");
  current.role = "contributor";
  data.me.admin = false;
  data.accessList = [
    {
      id: "grant",
      title: "Reunion",
      album_id: "a",
      family_id: "f",
      valid_until: null,
    },
  ];
  data.albums.pop();
  data.photos = ["old", "grant"].map((id) => ({
    id,
    contribution_id: id,
    uploader_id: "u",
    album_id: "a",
    profiles: profile,
    caption: id,
    created_at: "2026-01-01",
  }));
  await page.goto(origin + "/");
  await page.locator(".album-stack").getByText("Lifetime").waitFor();
  await page
    .getByText("Add Photos & Videos", { exact: true })
    .first()
    .waitFor();
  assert.equal(await page.getByLabel("Manage family").count(), 0);
  await page.getByRole("button", { name: "Reunion", exact: true }).click();
  await page.locator(".print").first().click();
  await page.getByLabel("Photo options").click();
  await page.getByLabel("Next photo").waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Delete photo" }).count(),
    0,
  );
  assert.equal(await page.locator("dialog a[download]").count(), 0);
  assert.equal(await page.getByText("Family comments").count(), 0);
  await page.keyboard.press("Escape");
  await page.getByLabel("Next photo").click();
  await page.getByLabel("Photo options").click();
  await page.getByRole("button", { name: "Delete photo" }).waitFor();
  assert.equal(await page.getByText("Move to album").count(), 0);
  assert.equal(await page.getByText("Rotate left").count(), 0);
  await page.close();
  console.log(
    "Contributor invitations, mixed durations and photo controls passed.",
  );
};
