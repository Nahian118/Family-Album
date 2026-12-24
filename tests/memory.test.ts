import assert from "node:assert/strict";
import test from "node:test";
import { dayLabel, memoryDay, validDay } from "../lib/memory";
import { seal, connectDrive } from "../lib/drive";
test("written day overrides camera date and upload fallback is explicit", () => {
  const photo = { created_at: "2026-05-01T23:59:59Z" };
  assert.equal(dayLabel(memoryDay(photo), true), "Uploaded 1 May 2026");
  const dated = { ...photo, taken_at: "1998-02-02T00:00:00" };
  assert.equal(memoryDay(dated), "1998-02-02");
  assert.equal(
    memoryDay({ ...dated, memory_date: "1987-08-01" }),
    "1987-08-01",
  );
  assert.equal(validDay("2024-02-29"), true);
  for (const d of [
    "2025-02-29",
    "0000-01-01",
    "12-31-2024",
    "2024-01-01T00:00:00Z",
  ])
    assert.equal(validDay(d), false);
});
test("concurrent Drive reads share a refresh only for the current connection", async (t) => {
  process.env.DRIVE_KEY = Buffer.alloc(32, 4).toString("base64");
  const row = {
    id: "one",
    family_id: "test",
    active: true,
    secret: seal("fake", "one"),
    root: "a",
    folder: "b",
    account: "x",
    manager: "test",
    backed_up: null,
  };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ access_token: "test" });
  });
  await Promise.all(Array.from({ length: 12 }, () => connectDrive(row, true)));
  assert.equal(calls, 1);
  await assert.rejects(connectDrive({ ...row, secret: null }, true));
  await connectDrive({ ...row, secret: seal("new", "one") }, true);
  assert.equal(calls, 2);
});
