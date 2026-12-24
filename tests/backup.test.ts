import { test } from "node:test";
import assert from "node:assert/strict";
import { Files, seal } from "../lib/drive";
import { backup } from "../lib/archive";

test("Drive snapshot records failure and verifies read-back before retry succeeds", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test";
  process.env.DRIVE_KEY = Buffer.alloc(32, 1).toString("base64");
  const row = {
    id: "drive",
    family_id: "family",
    secret: seal("fixture", "drive"),
    root: "private",
    account: "owner",
    manager: "owner",
    folder: "family",
    active: true,
    backed_up: null,
  };
  const updates: Record<string, unknown>[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      if (url.hostname === "oauth2.googleapis.com")
        return Response.json({ access_token: "test" });
      assert.equal(url.hostname, "test.supabase.co");
      if (req.method === "PATCH") {
        updates.push(await req.json());
        return Response.json({ id: row.id });
      }
      if (url.pathname.endsWith("/families"))
        return Response.json({ id: row.family_id, name: "Test" });
      return Response.json([]);
    },
  );
  let reads = 0,
    copy = Buffer.alloc(0);
  t.mock.method(Files.prototype, "folder", async () => "backups");
  t.mock.method(
    Files.prototype,
    "upload",
    async (
      parent: string,
      _name: string,
      _type: string,
      bytes: Buffer,
      tag: string,
    ) => {
      assert.equal(parent, "backups");
      assert.equal(tag, row.id);
      assert.equal(JSON.parse(bytes.toString()).family.id, "family");
      copy = Buffer.from(bytes);
      return "file";
    },
  );
  t.mock.method(
    Files.prototype,
    "read",
    async () => new Response(++reads < 3 ? "Incomplete" : new Uint8Array(copy)),
  );
  t.mock.method(Files.prototype, "snapshots", async () => []);
  await assert.rejects(backup(row, 0), /verification failed/);
  assert.ok(updates.at(-1)?.failed_at);
  assert.ok(!updates.some((u) => u.backed_up));
  await backup(row, 1);
  assert.equal(reads, 3);
  assert.equal(updates.at(-1)?.failed_at, null);
  assert.ok(updates.at(-1)?.backed_up);
});
