import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { Files, seal, unseal } from "../lib/drive";

test("one private Drive container holds separate families, their albums and backups", async (t) => {
  type Folder = {
    id: string;
    name: string;
    parents: string[];
    shared?: boolean;
    trashed?: boolean;
    appProperties: Record<string, string>;
  };
  const folders = new Map<string, Folder>();
  const created: Folder[] = [];
  folders.set("private", {
    id: "private",
    name: "Keepsakes",
    parents: ["root"],
    appProperties: {},
  });
  folders.set("unrelated", {
    id: "unrelated",
    name: "Family Albums",
    parents: ["root"],
    appProperties: {},
  });
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      const url = new URL(input);
      assert.equal(url.hostname, "www.googleapis.com");
      const params = url.searchParams;
      const id = url.pathname.split("/").at(-1)!;
      if (init.method === "POST") {
        const item = {
          ...JSON.parse(String(init.body)),
          id: "f" + created.length,
        };
        assert.equal(item.parents.length, 1);
        created.push(item);
        folders.set(item.id, item);
        return Response.json({ id: item.id });
      }
      if (params.has("q")) {
        const q = params.get("q")!;
        const [, prop, value] = q.match(/key='(\w+)' and value='([\w-]+)'/)!;
        const parent = q.match(/'([\w-]+)' in parents/)?.[1];
        return Response.json({
          files: [...folders.values()].filter(
            (f) =>
              !f.trashed &&
              f.appProperties[prop] === value &&
              (!parent || f.parents[0] === parent),
          ),
        });
      }
      const folder = folders.get(id);
      if (!folder) return new Response(null, { status: 404 });
      if (init.method === "PATCH") {
        assert.equal(params.get("removeParents"), folder.parents[0]);
        folder.parents = [params.get("addParents")!];
      }
      return Response.json({
        ...folder,
        ownedByMe: true,
        mimeType: "application/vnd.google-apps.folder",
      });
    },
  );
  const drive = new Files("owner");
  const first = await drive.archive("Our family", "first");
  const second = await new Files("reconnected").archive(
    "Extended family",
    "second",
  );
  assert.equal(await drive.archive("Our family", "first"), first);
  const top = created.filter((f) => f.parents[0] === "root");
  assert.equal(top.length, 1);
  assert.equal(top[0].name, "Family Albums");
  assert.deepEqual(
    [first, second].map((id) => folders.get(id)?.parents[0]),
    [top[0].id, top[0].id],
  );
  const eid = await drive.folder("Eid", first, "eid");
  assert.equal(await drive.folder("Eid", first, "eid"), eid);
  const otherEid = await drive.folder("Eid", second, "other-eid");
  const backups = await drive.folder("Backups", first, "backups");
  assert.deepEqual(
    [eid, otherEid, backups].map((id) => folders.get(id)?.parents[0]),
    [first, second, first],
  );
  await drive.move(first, "private");
  assert.deepEqual(top[0].parents, ["private"]);
  top[0].name = "Renamed in Drive";
  const third = await drive.archive("Third", "third");
  assert.deepEqual(folders.get(third)?.parents, [top[0].id]);
  const before = created.length;
  await assert.rejects(drive.folder("Lost", "", "lost"));
  await assert.rejects(drive.folder("Lost", "root", "lost"));
  await assert.rejects(drive.folder("Lost", "missing", "lost"));
  await assert.rejects(drive.move(first, otherEid));
  top[0].shared = true;
  await assert.rejects(drive.archive("New", "new"));
  await assert.rejects(drive.folder("Lost", first, "lost"));
  assert.equal(created.length, before);
});

test("Drive credential isolation", () => {
  process.env.DRIVE_KEY = randomBytes(32).toString("base64");
  const value = seal("refresh-example", "drive-a");
  assert.equal(unseal(value, "drive-a"), "refresh-example");
  assert.throws(() => unseal(value, "drive-b"));
});

test("Drive API adapter enforces private folders and verifies uploaded bytes", async (t) => {
  const files = new Files("mock");
  const photo = Buffer.alloc(5_500_000, 3);
  let trash = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url);
    assert.equal(path.hostname, "www.googleapis.com");
    if (path.searchParams.get("uploadType") === "resumable") {
      return new Response(null, {
        headers: { location: "https://www.googleapis.com/session" },
      });
    }
    if (path.pathname === "/session") {
      assert.deepEqual(Buffer.from(init.body as Uint8Array), photo);
      return Response.json({
        id: "large",
        md5Checksum: createHash("md5").update(photo).digest("hex"),
      });
    }
    if (path.searchParams.get("uploadType") === "multipart") {
      const body = Buffer.from(init.body as Uint8Array);
      assert.ok(body.includes("nice photo"));
      return Response.json({ id: "small", md5Checksum: "wrong" });
    }
    if (init.method === "PATCH") {
      trash = JSON.parse(String(init.body)).trashed;
      return Response.json({});
    }
    return Response.json({
      ownedByMe: true,
      shared: true,
      mimeType: "application/vnd.google-apps.folder",
    });
  });
  await assert.rejects(files.check("shared"));
  assert.equal(
    await files.upload("album", "large.jpg", "image/jpeg", photo),
    "large",
  );
  await assert.rejects(
    files.upload("album", "small.jpg", "image/jpeg", Buffer.from("nice photo")),
  );
  assert.ok(trash);
});
test("Drive move resumes after one file moved and rejects unrelated folders", async (t) => {
  const files = new Files("test");
  const parents: Record<string, string> = {
    original: "old",
    copy: "old",
    other: "foreign",
  };
  const moved: string[] = [];
  let blocked = true;
  t.mock.method(files, "request", async (path: string, init?: RequestInit) => {
    const url = new URL(path, "https://example.com/");
    const id = url.pathname.split("/").at(-1)!;
    if (id === "old" || id === "new" || id === "foreign")
      return Response.json({
        ownedByMe: true,
        mimeType: "application/vnd.google-apps.folder",
        appProperties: { album: "a" },
        parents: [id === "foreign" ? "outside" : "rootId"],
      });
    if (init?.method === "PATCH") {
      if (id === "copy" && blocked) throw Error("interrupted");
      assert.equal(url.searchParams.get("removeParents"), parents[id]);
      parents[id] = url.searchParams.get("addParents")!;
      moved.push(id);
    }
    return Response.json({
      ownedByMe: true,
      mimeType: "image/jpeg",
      parents: [parents[id]],
    });
  });
  const run = async () => {
    for (const id of ["original", "copy"])
      await files.relocate(id, "rootId", "new");
  };
  await assert.rejects(run(), /interrupted/);
  blocked = false;
  await run();
  assert.deepEqual(moved, ["original", "copy"]);
  await assert.rejects(files.relocate("other", "rootId", "new"), /outside/);
});
