import { test } from "node:test";
import assert from "node:assert/strict";
import { sweep, batches } from "../lib/maintenance";
import { expiredSnapshots } from "../lib/archive";
import { zipParts } from "../lib/export";
import JSZip from "jszip";

test("abandoned uploads across multiple pages clear without another upload", async () => {
  const now = Date.now();
  const rows = Array.from({ length: 245 }, (_, i) => ({
    name: String(i),
    created_at: new Date(now - (i < 230 ? 8000000 : 1000)).toISOString(),
  }));
  const store = {
    list: async () => ({ data: rows.slice(0, 100) }),
    remove: async (paths: string[]) => {
      assert.ok(paths.every((p) => p.startsWith("incoming/")));
      return { data: rows.splice(0, paths.length) };
    },
  };
  assert.equal(await sweep(store as any, now), 230);
  assert.equal(rows.length, 15);
  await assert.rejects(
    sweep({
      ...store,
      list: async () => ({ error: Error("Storage failed") }),
    } as any),
  );
});
test("backup batches process more than 10 families and report failures", async () => {
  const rows = Array.from({ length: 17 }, (_, i) => ({ id: String(i) }));
  const result = await batches(
    async () => rows.splice(0, 3) as any,
    async (row) => {
      if (row.id === "6") throw Error();
    },
    Date.now() + 2000,
  );
  assert.deepEqual(result, { processed: 17, failed: 1, pending: false });
});
test("rotation preserves recent daily, weekly and monthly snapshots", () => {
  const today = Date.parse("2026-12-24T09:00:00Z");
  const rows = Array.from({ length: 405 }, (_, i) => ({
    id: String(i),
    createdTime: new Date(today - i * 86400000).toISOString(),
  }));
  const expired = new Set(expiredSnapshots(rows, today));
  for (const i of [0, 1, 2, 3, 4, 5, 6, 11, 18, 24, 54])
    assert.ok(!expired.has(String(i)), String(i));
  assert.ok(expired.has("404") && expired.has("8"));
});
test("reopen every ZIP part offline and match the manifest to recovered originals", async () => {
  const photos = ["a", "b", "c"].map((id) => ({ id }));
  async function* source() {
    for (const p of photos)
      yield { name: p.id + ".jpg", blob: Buffer.from(p.id.repeat(8)) as any };
  }
  const found: string[] = [];
  for await (const part of zipParts(source(), JSON.stringify({ photos }), 10)) {
    const zip = await JSZip.loadAsync(await part.blob.arrayBuffer(), {
      checkCRC32: true,
    });
    assert.deepEqual(
      JSON.parse(await zip.file("family.json")!.async("string")).photos,
      photos,
    );
    for (const { id } of photos) {
      const file = zip.file(id + ".jpg");
      if (file) {
        assert.equal(await file.async("string"), id.repeat(8));
        found.push(id);
      }
    }
  }
  assert.deepEqual(found, ["a", "b", "c"]);
});
