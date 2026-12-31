import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { processPhoto } from "../lib/image";
import { PGlite } from "@electric-sql/pglite";

test("images are validated, resized and stripped of EXIF", async () => {
  const input = await sharp({
    create: { width: 1100, height: 500, channels: 3, background: "orange" },
  })
    .withExif({
      IFD0: { Make: "Apple", Model: "iPhone 15" },
      IFD2: { DateTimeOriginal: "2023:04:20 11:22:33" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "40/1 25/1 0/1",
        GPSLongitudeRef: "W",
        GPSLongitude: "73/1 35/1 0/1",
      },
    })
    .jpeg()
    .toBuffer();
  const { full, thumb, taken_at, info } = await processPhoto(
    input,
    "image/jpeg",
  );
  assert.deepEqual(info, {
    time: "11:22:33",
    location: "40.416667, -73.583333",
    camera: "Apple iPhone 15",
    resolution: "1100 × 500",
  });
  assert.equal(taken_at, "2023-04-20T11:22:33");
  assert.equal((await sharp(full).metadata()).width, 1100);
  assert.equal((await sharp(thumb).metadata()).width, 480);
  for (const b of [full, thumb])
    assert.equal((await sharp(b).metadata()).exif, undefined);
  await assert.rejects(processPhoto(input, "image/png"));
  await assert.rejects(processPhoto(input, "image/gif"));
  await assert.rejects(processPhoto(Buffer.from("bad"), "image/jpeg"));
});
test("PostgreSQL enforces membership, ownership, revocation and cleanup", async () => {
  const db = new PGlite();
  const uid = (n: number) => "00000000-0000-0000-0000-00000000000" + n;
  const as = async (n: number) =>
    db.exec(`reset role;set request.uid='${uid(n)}';set role authenticated;`);
  const count = async (table: string) =>
    (await db.query("select * from " + table)).rows.length;
  try {
    await db.exec(`create role authenticated;create role anon;create role service_role bypassrls;
 create schema auth;create schema storage;grant usage on schema auth,storage to authenticated;
 create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
 create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('email',right(auth.uid()::text,1)||'@test.com')$$;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
 create table auth.identities(user_id uuid,provider text,identity_data jsonb);
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text);
 alter table storage.objects enable row level security;
 grant all on storage.objects to authenticated;
 create policy permissive on storage.objects for all using(true);
 insert into storage.objects values('family-photos');`);
    await db.exec(readFileSync("supabase/migrations/001_family.sql", "utf8"));
    for (const i of [1, 2, 3])
      await db.exec(`insert into auth.users values('${uid(i)}','${i}@test.com',now(),'{"provider":"google"}');
 insert into auth.identities values('${uid(i)}','google','{"email":"${i}@test.com","email_verified":true}');`);
    await db.exec(
      "insert into family_whitelist(email,role,invited_by) values('1@test.com','admin',null)",
    );
    await as(1);
    await db.exec(
      "insert into family_whitelist(email) values('2@test.com');insert into profiles(display_name,relationship) values('A','Dad')",
    );
    await as(3);
    assert.equal(await count("albums"), 0);
    await as(2);
    assert.equal(await count("family_whitelist"), 0);
    assert.equal(await count("storage.objects"), 0);
    await assert.rejects(db.exec("insert into albums(title) values('Denied')"));
    await assert.rejects(
      db.exec(
        "insert into family_whitelist(email,role) values('3@test.com','admin')",
      ),
    );
    await db.exec(
      `insert into profiles(display_name,relationship) values('B','Son');reset role;insert into photos(album_id,uploader_id) select albums.id,profiles.id from albums,profiles;set role authenticated;`,
    );
    assert.equal(await count("photos"), 2);
    await db.exec(
      "insert into comments(body,photo_id) select 'Hi',id from photos;delete from photos",
    );
    assert.equal(await count("photos"), 1);
    await as(1);
    await db.exec("delete from family_whitelist where email='2@test.com'");
    await as(2);
    assert.equal(await count("photos"), 0);
    await as(1);
    await db.exec("delete from albums;reset role");
    assert.equal(await count("photo_cleanup"), 2);
    assert.equal(await count("comments"), 0);
    await db.exec(readFileSync("supabase/migrations/002_spaces.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/003_safety.sql", "utf8"));
    await as(1);
    await assert.rejects(db.exec("select * from album_links"));
    await assert.rejects(db.exec("select consume_budget('test',1,60)"));
    await db.exec("reset role; set role service_role");
    for (const expected of [true, false])
      assert.equal(
        (
          await db.query<{ ok: boolean }>(
            "select consume_budget('test',1,60) as ok",
          )
        ).rows[0].ok,
        expected,
      );
    await db.exec("reset role");
    const legacy = uid(9);
    await db.exec(
      `insert into albums(title,family_id) select 'Legacy',id from families; insert into photos(id,family_id,album_id,uploader_id) select '${legacy}',family_id,id,'${uid(1)}' from albums limit 1`,
    );
    await db.exec(readFileSync("supabase/migrations/004_memories.sql", "utf8"));
    await db.exec(
      readFileSync("supabase/migrations/005_album_contributors.sql", "utf8"),
    );
    await db.exec(readFileSync("supabase/migrations/006_organize.sql", "utf8"));
    await db.exec(
      readFileSync("supabase/migrations/007_nested_albums.sql", "utf8"),
    );
    await db.exec(readFileSync("supabase/migrations/008_video.sql", "utf8"));
    await db.exec(
      readFileSync("supabase/migrations/009_streaming.sql", "utf8"),
    );
    await db.exec(
      readFileSync("supabase/migrations/010_optional_memories.sql", "utf8"),
    );
    await db.exec(
      readFileSync("supabase/migrations/011_album_memories.sql", "utf8"),
    );
    const first = "00000000-0000-4000-8000-000000000001";
    await as(1);
    assert.equal(
      await count("photos where caption='' and album_added_at=created_at"),
      1,
    );
    await db.exec(`select rotate_photo('${first}','${legacy}',90)`);
    await db.exec("update photos set caption=''");
    assert.equal(
      await count("albums where title='Legacy' and memory is null"),
      1,
    );
    await db.exec(
      "update albums set memory='First reunion' where title='Legacy'",
    );
    await assert.rejects(
      db.exec("update albums set memory=null where title='Legacy'"),
    );
    await assert.rejects(
      db.exec("update albums set memory=repeat('x',2001) where title='Legacy'"),
    );
    await db.exec(`delete from albums where title='Legacy'`);
    const second = (
      await db.query<{ id: string }>("select create_space('Other') as id")
    ).rows[0].id;
    await assert.rejects(
      db.exec(
        `insert into albums(family_id,title) values('${first}','Missing')`,
      ),
    );
    await assert.rejects(
      db.exec(
        `insert into albums(family_id,title,memory) values('${first}','Empty','   ')`,
      ),
    );
    await db.exec(`insert into albums(family_id,title,memory) values('${first}','Private','Our first trip');
    insert into family_whitelist(family_id,email,role,expires_at) values('${second}','2@test.com','admin',now()+interval '1 day')`);
    await as(2);
    assert.equal(await count("albums"), 0);
    await assert.rejects(db.exec("select create_space('Pending')"));
    await db.exec(`select answer_invite('${second}',true)`);
    assert.equal(await count("albums"), 1);
    await assert.rejects(
      db.exec(
        `insert into albums(family_id,title,memory) values('${first}','Denied','A trip')`,
      ),
    );
    await assert.rejects(db.exec("select * from drives"));
    await db.exec("delete from family_whitelist where role='owner'");
    assert.equal(await count("family_whitelist"), 2);
    await db.exec(`reset role;
      insert into drives(id,family_id,manager,account,root,folder,secret,active) values
      ('${uid(4)}','${second}','1@test.com','old','root','test','token',true),
      ('${uid(5)}','${second}','2@test.com','new','folder','test','other',false);
      set role service_role;
      select publish_dated_memory('${second}','${uid(4)}','${uid(6)}',(select id from albums where family_id='${second}'),'${uid(1)}','','2024-12-23 11:12:13','a','b','image/jpeg','1985-01-14');reset role`);
    await as(1);
    assert.equal(
      (
        await db.query<{ d: string }>(
          "select memory_date::text as d from photos",
        )
      ).rows[0].d,
      "1985-01-14",
    );
    assert.equal(await count("photos where caption=''"), 1);
    await assert.rejects(db.exec("update photos set caption=repeat('x',501)"));
    await db.exec(
      "update photos set caption='Family lunch',memory_date='1984-02-29'",
    );
    assert.equal(
      (await db.query<{ t: string }>("select taken_at::text as t from photos"))
        .rows[0].t,
      "2024-12-23 11:12:13",
    );
    assert.equal(await count("photos where caption='Family lunch'"), 1);
    await db.exec("update photos set caption=''");
    assert.equal(
      await count("photos where caption='' and memory_date='1984-02-29'"),
      1,
    );
    await db.exec("reset role");
    await assert.rejects(
      db.exec(`select finish_transfer('${second}','${uid(5)}','2@test.com')`),
    );
    await db.exec(`insert into drive_files values('${uid(5)}','${uid(6)}','copy','copied','image/jpeg');
     select finish_transfer('${second}','${uid(5)}','2@test.com')`);
    assert.equal(await count("drive_trash"), 0);
    await as(2);
    assert.equal(
      (await db.query<{ role: string }>(`select space_role('${second}') role`))
        .rows[0].role,
      "owner",
    );
    await db.exec("delete from photos; reset role");
    assert.equal(await count("drive_trash"), 2);
    await as(1);
    await db.exec("select create_space('third');select create_space('fourth')");
    await assert.rejects(
      db.exec("select create_space('extra')"),
      /try again later/,
    );
    await checkContributors(db, first, second, as, count, uid);
    await checkNestedAlbums(db, first, second, as, count, uid);
  } finally {
    await db.close();
  }
});

async function checkContributors(
  db: PGlite,
  first: string,
  second: string,
  as: (n: number) => Promise<unknown>,
  count: (name: string) => Promise<number>,
  uid: (n: number) => string,
) {
  const [a, b, c] = ["a", "b", "c"].map(
    (x) => "00000000-0000-4000-8000-00000000000" + x,
  );
  const invite = (ids: string[], prior = "new", email = "3@test.com") =>
    db.exec(
      `select set_album_access('${first}','${email}',array[${ids.map((id) => "'" + id + "'").join(",")}]::uuid[],'${prior}')`,
    );
  const publish = (album: string, n: number, i: number) =>
    db.exec(
      `reset role; set role service_role; select publish_memory('${first}','${uid(8)}','${uid(i)}','${album}','${uid(n)}','Story',null,'original','shared','image/jpeg');reset role`,
    );
  const accept = () => db.exec(`select answer_invite('${first}',true)`);
  await as(1);
  await db.exec(`reset role;insert into albums(id,family_id,title) values('${a}','${first}','A'),('${b}','${first}','B'),('${c}','${first}','C');
 reset role;insert into drives(id,family_id,manager,account,root,folder,secret,active) values('${uid(8)}','${first}','1@test.com','owner','root','first','secret',true)`);
  const other = (
    await db.query<{ id: string }>(
      `select id from albums where family_id='${second}' limit 1`,
    )
  ).rows[0].id;
  await publish(a, 1, 1);
  await publish(c, 1, 2);
  await as(1);
  await db.exec(
    `insert into comments(family_id,photo_id,body) values('${first}','${uid(1)}','private')`,
  );
  const rotate = (d: number) =>
    db.exec(`select rotate_photo('${first}','${uid(1)}',${d})`);
  const move = (from: string, to: string, guests = false) =>
    db.exec(
      `select move_photo('${first}','${uid(1)}','${from}','${to}',${guests})`,
    );
  await rotate(-90);
  assert.equal(await count("photos where rotation=270"), 1);
  await rotate(90);
  await assert.rejects(rotate(45));
  await assert.rejects(move(a, other));
  await db.exec(
    `reset role;insert into album_links(album_id,token,future) values('${b}','test',true)`,
  );
  await as(1);
  await assert.rejects(move(a, b), /Confirm guest/);
  await move(a, b, true);
  assert.equal(
    await count(`photos where album_id='${b}' and drive_sync_pending`),
    1,
  );
  assert.equal(await count("comments"), 1);
  await assert.rejects(move(b, a));
  await db.exec("reset role;update photos set drive_sync_pending=false");
  await as(1);
  await move(b, a);
  await db.exec("reset role;update photos set drive_sync_pending=false");
  await as(1);
  await assert.rejects(invite([]));
  await assert.rejects(invite([a, other]));
  await assert.rejects(invite([a], "member", "1@test.com"));
  await assert.rejects(
    db.exec(
      `select set_album_access('${first}','3@test.com',array['${a}']::uuid[],'new',array[now()-interval '1 day'])`,
    ),
  );
  await db.exec(
    `select set_album_access('${first}','3@test.com',array['${a}','${b}']::uuid[],'new',array[null,now()+interval '2 days'])`,
  );
  await as(3);
  assert.equal(await count("albums"), 0);
  assert.equal(await count("album_grants"), 0);
  assert.equal(await count("my_album_access() where valid_until is null"), 1);
  assert.equal(
    await count("my_album_access() where valid_until is not null"),
    1,
  );
  await db.exec(
    "insert into profiles(display_name,relationship) values('Pat','Cousin')",
  );
  await accept();
  await assert.rejects(rotate(90));
  await assert.rejects(move(a, b, true));
  await assert.rejects(db.exec("update photos set rotation=90"));
  assert.equal(await count("albums"), 2);
  assert.equal(await count("album_grants"), 2);
  assert.equal(await count("photos"), 1);
  assert.equal(await count("comments"), 0);
  assert.equal(await count("family_whitelist"), 0);
  await assert.rejects(
    db.exec(
      `insert into comments(family_id,photo_id,body) values('${first}','${uid(1)}','No')`,
    ),
  );
  await assert.rejects(invite([a], "contributor", "2@test.com"));
  await assert.rejects(db.exec("select create_space('Unsupported')"));
  await assert.rejects(db.exec("delete from album_grants"));
  await db.exec("delete from albums;delete from photos");
  assert.equal(await count("albums"), 2);
  assert.equal(await count("photos"), 1);
  await assert.rejects(publish(c, 3, 3), /Album access/);
  await publish(a, 3, 3);
  await publish(b, 3, 4);
  await as(3);
  await db.exec(
    `update photos set caption='Updated';delete from photos where album_id='${b}'`,
  );
  assert.equal(await count("photos where caption='Updated'"), 1);
  assert.equal(await count("photos"), 2);
  await db.exec(
    `reset role;update album_grants set valid_until=now()-interval '1 minute' where album_id='${b}'`,
  );
  await as(3);
  assert.equal(await count("albums"), 1);
  await as(1);
  await invite([b], "contributor");
  await as(3);
  assert.equal(await count("photos"), 0);
  await assert.rejects(publish(a, 3, 5), /Album access/);
  await as(1);
  await invite([a, b], "contributor");
  await publish(a, 3, 5);
  await as(3);
  await db.exec("delete from photos");
  assert.equal(await count("photos"), 2);
  await as(1);
  await db.exec(
    `delete from family_whitelist where family_id='${first}' and email='3@test.com'`,
  );
  await as(3);
  assert.equal(await count("albums"), 0);
  await as(1);
  await db.exec(
    `insert into family_whitelist(family_id,email,expires_at) values('${first}','3@test.com',now()+interval '1 day')`,
  );
  await as(3);
  await accept();
  await assert.rejects(rotate(90));
  await assert.rejects(move(a, b, true));
  assert.equal(await count("albums"), 4);
  await as(1);
  await invite([a], "member");
  await as(3);
  assert.equal(await count("albums"), 1);
  await db.exec("delete from photos");
  assert.equal(await count("photos"), 2);
  await db.exec(
    `reset role;update album_grants set valid_until=now()-interval '1 minute'`,
  );
  await as(3);
  assert.equal(await count("my_spaces()"), 0);
  assert.equal(await count("photos"), 0);
  await as(1);
  await invite([a], "contributor");
  await as(1);
  await db.exec(`delete from albums where id='${a}'`);
  await as(3);
  assert.equal(await count("my_spaces()"), 0);
}

async function checkNestedAlbums(
  db: PGlite,
  first: string,
  second: string,
  as: (n: number) => Promise<unknown>,
  count: (name: string) => Promise<number>,
  uid: (n: number) => string,
) {
  await as(1);
  const otherMother = (
    await db.query<{ id: string }>(
      `select id from albums where family_id='${second}' limit 1`,
    )
  ).rows[0].id;
  const insertAlbum = async (title: string, parentId?: string) =>
    (
      await db.query<{ id: string }>(
        parentId
          ? `insert into albums(family_id,parent_id,title,memory) values('${first}','${parentId}','${title}','A day together') returning id`
          : `insert into albums(family_id,title,memory) values('${first}','${title}','A day together') returning id`,
      )
    ).rows[0].id;
  const mother1 = await insertAlbum("Cousins Side");
  const mother2 = await insertAlbum("Parents Side");
  const child1 = await insertAlbum("Eid 2026", mother1);
  const child2 = await insertAlbum("Eid 2026", mother2);
  const grand1 = await insertAlbum("Morning Prayers", child1);
  assert.ok(child2);
  // Duplicate sibling title under the same parent or both at root must fail.
  await assert.rejects(insertAlbum("Eid 2026", mother1));
  await assert.rejects(insertAlbum("Cousins Side"));
  // Cross-family parent must fail.
  await assert.rejects(insertAlbum("Invalid", otherMother));
  // Self-parenting and cycle updates must fail.
  await assert.rejects(
    db.exec(`update albums set parent_id='${mother1}' where id='${mother1}'`),
  );
  await assert.rejects(
    db.exec(`update albums set parent_id='${grand1}' where id='${mother1}'`),
  );
  // Member cannot edit or create nested albums.
  await db.exec(
    `reset role; insert into family_whitelist(family_id,email,role) values('${first}','3@test.com','member')`,
  );
  await as(3);
  await assert.rejects(insertAlbum("Denied", mother1));
  await db.exec(
    `update albums set title='Hacked',memory='Unauthorized' where id='${child1}'`,
  );
  assert.equal(
    await count(`albums where title='Hacked' or memory='Unauthorized'`),
    0,
  );
  // Admin can rename and re-parent an album, and deleting mother cascades to children and photos.
  await as(1);
  let branch = mother2;
  for (let i = 1; i <= 19; i++)
    branch = await insertAlbum("Level " + i, branch);
  await assert.rejects(
    db.exec(`update albums set parent_id='${branch}' where id='${child1}'`),
    /nesting is too deep/,
  );
  await db.exec(
    `update albums set parent_id='${mother2}', title='Moved' where id='${child1}'`,
  );
  assert.equal(
    await count(`albums where parent_id='${mother2}' and id='${child1}'`),
    1,
  );
  await db.exec(
    `update albums set title='Eid Celebration', parent_id='${mother1}' where id='${child1}'`,
  );
  assert.equal(
    await count(`albums where id='${child1}' and title='Eid Celebration'`),
    1,
  );
  await db.exec(
    `reset role; set role service_role; insert into video_jobs(id,family_id,album_id,drive_id,person,caption,mime,bytes,fingerprint,folder,original,state)
values('${uid(7)}','${first}','${grand1}','${uid(8)}','${uid(1)}','','video/quicktime',5368709120,'hash','album','orig','queued');
select * from claim_video();
select finish_video(id,lease,'copy','small','{}',null) from video_jobs; reset role`,
  );
  await db.exec("reset role");
  assert.equal(
    await count(
      `photos where id='${uid(7)}' and is_video and adaptive and caption=''`,
    ),
    1,
  );
  assert.equal(await count("drive_trash where file_id='orig'"), 0);
  const cleanupBefore = await count("photo_cleanup");
  await as(1);
  await db.exec(`delete from albums where id='${mother1}'`);
  assert.equal(
    await count(`albums where id in ('${mother1}','${child1}','${grand1}')`),
    0,
  );
  assert.equal(await count(`photos where id='${uid(7)}'`), 0);
  await db.exec("reset role");
  assert.equal(await count("photo_cleanup"), cleanupBefore + 1);
  assert.equal(await count("drive_trash where file_id='small'"), 1);
}
