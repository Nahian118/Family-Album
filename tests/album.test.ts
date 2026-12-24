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
      IFD2: { DateTimeOriginal: "2023:04:20 11:22:33" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 25/1 0/1" },
    })
    .jpeg()
    .toBuffer();
  const { full, thumb, taken_at } = await processPhoto(input, "image/jpeg");
  assert.equal(taken_at, "2023-04-20T11:22:33");
  assert.equal((await sharp(full).metadata()).width, 1100);
  assert.equal((await sharp(thumb).metadata()).width, 720);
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
    await db.exec(readFileSync("supabase/migrations/004_memories.sql", "utf8"));
    const first = "00000000-0000-4000-8000-000000000001";
    await as(1);
    const second = (
      await db.query<{ id: string }>("select create_space('Other') as id")
    ).rows[0].id;
    await db.exec(`insert into albums(family_id,title) values('${first}','Private');
    insert into family_whitelist(family_id,email,role,expires_at) values('${second}','2@test.com','admin',now()+interval '1 day')`);
    await as(2);
    assert.equal(await count("albums"), 0);
    await assert.rejects(db.exec("select create_space('Pending')"));
    await db.exec(`select answer_invite('${second}',true)`);
    assert.equal(await count("albums"), 1);
    await assert.rejects(
      db.exec(
        `insert into albums(family_id,title) values('${first}','Denied')`,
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
      select publish_dated_memory('${second}','${uid(4)}','${uid(6)}',(select id from albums where family_id='${second}'),'${uid(1)}','photo','2024-12-23 11:12:13','a','b','image/jpeg','1985-01-14');reset role`);
    await as(1);
    assert.equal(
      (
        await db.query<{ d: string }>(
          "select memory_date::text as d from photos",
        )
      ).rows[0].d,
      "1985-01-14",
    );
    await assert.rejects(db.exec("update photos set caption='   '"));
    await db.exec(
      "update photos set caption='Family lunch',memory_date='1984-02-29'",
    );
    assert.equal(
      (await db.query<{ t: string }>("select taken_at::text as t from photos"))
        .rows[0].t,
      "2024-12-23 11:12:13",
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
  } finally {
    await db.close();
  }
});
