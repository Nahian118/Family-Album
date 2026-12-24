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
      return route.fulfill({ json: true });
    }
    if (request.url().includes("photo="))
      return route.fulfill({ path: "public/cover.webp" });
    return route.fulfill({ json: data });
  });
  await page.goto(origin + "/");
  await page.getByLabel("Manage family").click();
  await page.getByLabel("Google email").fill("guest@example.com");
  for (const title of ["Reunion", "Birthday"])
    await page.getByLabel(title, { exact: true }).check();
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
  await page.getByText("Reunion · Lifetime").waitFor();
  await page.getByText("Add Photos", { exact: true }).first().waitFor();
  assert.equal(await page.getByLabel("Manage family").count(), 0);
  await page.locator(".print").first().click();
  await page.getByLabel("Next photo").waitFor();
  assert.equal(await page.getByLabel("Delete photo").count(), 0);
  assert.equal(await page.locator("dialog a[download]").count(), 0);
  assert.equal(await page.getByText("Family comments").count(), 0);
  await page.getByLabel("Next photo").click();
  await page.getByLabel("Delete photo").waitFor();
  await page.close();
  console.log(
    "Contributor invitations, mixed durations and photo controls passed.",
  );
};
