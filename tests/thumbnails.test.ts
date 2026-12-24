import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { thumbnails } from "../lib/thumbnails";

test("four thumbnails use one session query and only visible IDs reach storage", async (t) => {
  const url = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  process.env.SUPABASE_SECRET_KEY = "fixture";
  const ids = Array.from({ length: 4 }, () => randomUUID());
  let checks = 0,
    reads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const path = new URL(req.url);
      if (path.pathname === "/rest/v1/photos") {
        checks++;
        assert.equal(req.headers.get("apikey"), "viewer");
        assert.equal(path.searchParams.get("id"), "in.(" + ids.join(",") + ")");
        return Response.json(ids.slice(1).map((id) => ({ id })));
      }
      assert.ok(
        ids
          .slice(1)
          .some((id) => path.pathname.endsWith("/" + id + "/thumb.webp")),
      );
      reads++;
      return new Response("test", {
        headers: { "Content-Type": "image/webp" },
      });
    },
  );
  const db = createClient(url, "viewer");
  assert.equal((await thumbnails(db, [...ids, ids[0]])).status, 400);
  assert.equal((await thumbnails(db, ["invalid"])).status, 400);
  const response = await thumbnails(db, ids);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  const form = await response.formData();
  assert.equal(checks, 1);
  assert.equal(reads, 3);
  assert.equal(form.has(ids[0]), false);
  assert.equal(form.getAll(ids[1]).length, 1);
});
