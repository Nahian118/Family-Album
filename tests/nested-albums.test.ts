import assert from "node:assert/strict";
import test from "node:test";
import {
  albumAncestors,
  albumChain,
  albumChildren,
  albumDescendants,
  albumPath,
  albumStats,
  treeOrderAlbums,
} from "../lib/albums";
import { Files } from "../lib/drive";
import { pictures } from "../lib/export";

const albums = [
  {
    id: "m1",
    title: "Cousins Side",
    parent_id: null,
    cover: [],
    stats: [{ count: 0 }],
  },
  {
    id: "c1",
    title: "Eid 2026",
    parent_id: "m1",
    cover: [{ id: "p1", rotation: 0 }],
    stats: [{ count: 3 }],
  },
  {
    id: "g1",
    title: "Dinner",
    parent_id: "c1",
    cover: [{ id: "p2", rotation: 90 }],
    stats: [{ count: 2 }],
  },
  {
    id: "m2",
    title: "Reunion",
    parent_id: null,
    cover: [],
    stats: [{ count: 0 }],
  },
];

test("album tree helpers compute paths, descendants, rollup stats and partial contributor trees", () => {
  assert.deepEqual(
    albumChain(albums, "g1").map((a) => a.id),
    ["m1", "c1", "g1"],
  );
  assert.deepEqual(
    albumAncestors(albums, "g1").map((a) => a.id),
    ["m1", "c1"],
  );
  assert.equal(albumPath(albums, "g1"), "Cousins Side / Eid 2026 / Dinner");
  assert.deepEqual(
    albumChildren(albums, "").map((a) => a.id),
    ["m1", "m2"],
  );
  assert.deepEqual(
    albumChildren(albums, "m1").map((a) => a.id),
    ["c1"],
  );
  assert.deepEqual([...albumDescendants(albums, "m1")], ["c1", "g1"]);
  assert.deepEqual(
    treeOrderAlbums(albums).map((x) => [x.album.id, x.depth, x.path]),
    [
      ["m1", 0, "Cousins Side"],
      ["c1", 1, "Cousins Side / Eid 2026"],
      ["g1", 2, "Cousins Side / Eid 2026 / Dinner"],
      ["m2", 0, "Reunion"],
    ],
  );
  // Mother album with 0 direct photos rolls up total photos and inherits descendant cover.
  assert.deepEqual(albumStats(albums, "m1"), {
    directPhotos: 0,
    totalPhotos: 5,
    childCount: 1,
    cover: { id: "p1", rotation: 0 },
  });
  // Contributor who only sees a child album treats it as a top-level shelf item.
  const partial = albums.filter((a) => a.id === "c1" || a.id === "g1");
  assert.deepEqual(
    albumChildren(partial, "").map((a) => a.id),
    ["c1"],
  );
});

test("Drive nests child album folders and relocates photos from nested folders", async (t) => {
  type Folder = {
    id: string;
    name: string;
    parents: string[];
    appProperties: Record<string, string>;
    mimeType?: string;
  };
  const folders = new Map<string, Folder>();
  folders.set("container", {
    id: "container",
    name: "Family Albums",
    parents: ["root"],
    appProperties: { collection: "family-albums-v1" },
  });
  folders.set("rootId", {
    id: "rootId",
    name: "Our Family",
    parents: ["container"],
    appProperties: { archive: "conn" },
  });
  let seq = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      const params = url.searchParams;
      const id = url.pathname.split("/").at(-1)!;
      if (init.method === "POST") {
        const body = JSON.parse(String(init.body));
        const item = { ...body, id: "d" + ++seq };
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
              f.appProperties?.[prop] === value &&
              (!parent || f.parents[0] === parent),
          ),
        });
      }
      const item = folders.get(id);
      if (!item) return new Response(null, { status: 404 });
      if (init.method === "PATCH") {
        if (params.has("addParents")) {
          item.parents = [params.get("addParents")!];
        } else {
          const patch = JSON.parse(String(init.body));
          if (patch.name) item.name = patch.name;
        }
      }
      return Response.json({
        ...item,
        ownedByMe: true,
        mimeType: item.mimeType || "application/vnd.google-apps.folder",
      });
    },
  );
  const drive = new Files("token");
  const childFolder = await drive.albumFolder("rootId", [
    { id: "m1", title: "Cousins Side" },
    { id: "c1", title: "Eid 2026" },
  ]);
  const motherFolder = [...folders.values()].find(
    (f) => f.appProperties.album === "m1",
  )!;
  assert.deepEqual(motherFolder.parents, ["rootId"]);
  assert.deepEqual(folders.get(childFolder)!.parents, [motherFolder.id]);

  // Moving a photo from nested childFolder to another folder succeeds.
  const targetFolder = await drive.albumFolder("rootId", [
    { id: "m2", title: "Reunion" },
  ]);
  folders.set("photo1", {
    id: "photo1",
    name: "photo.jpg",
    parents: [childFolder],
    appProperties: {},
    mimeType: "image/jpeg",
  });
  await drive.relocate("photo1", "rootId", targetFolder);
  assert.deepEqual(folders.get("photo1")!.parents, [targetFolder]);

  // Moving/renaming an album folder reparents and renames it in Drive.
  await drive.moveAlbumFolder("rootId", "c1", "Eid Celebration", []);
  assert.deepEqual(folders.get(childFolder)!.parents, ["rootId"]);
  assert.equal(folders.get(childFolder)!.name, "Eid Celebration");
});

test("ZIP archive export preserves nested album folders", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { "content-type": "image/jpeg" },
    });
  });
  const manifest = {
    albums: [
      { id: "m1", title: "Cousins Side", parent_id: null },
      { id: "c1", title: "Eid 2026", parent_id: "m1" },
    ],
    files: [{ photo_id: "p1", mime: "image/png" }],
  };
  const items = [];
  for await (const item of pictures(
    (async function* () {
      yield {
        id: "p1",
        album_id: "c1",
        uploader_id: "u1",
        caption: "Memory",
        taken_at: null,
        created_at: "2026-01-01",
        profiles: { display_name: "A", relationship: "B" },
      };
    })(),
    () => {},
    manifest,
  )) {
    items.push(item.name);
  }
  assert.deepEqual(items, ["Cousins Side/Eid 2026/p1.png"]);
});
