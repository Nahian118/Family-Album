begin;
create table public.family_whitelist (
 email text primary key check(email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
 role text not null default 'member' check(role in ('admin','member')),
 invited_by uuid default auth.uid() references auth.users on delete set null,
 created_at timestamptz not null default now()
);
create table public.profiles (
 id uuid primary key default auth.uid() references auth.users on delete cascade,
 display_name text not null check(length(trim(display_name)) between 1 and 60),
 relationship text not null check(length(trim(relationship)) between 1 and 60)
);
create table public.albums (
 id uuid primary key default gen_random_uuid(),
 title text unique not null check(length(trim(title)) between 1 and 100),
 created_at timestamptz not null default now()
);
create table public.photos (
 id uuid primary key default gen_random_uuid(),
 album_id uuid not null references public.albums on delete cascade,
 uploader_id uuid not null default auth.uid() references public.profiles,
 caption text not null default '' check(length(caption)<=500),
 taken_at timestamp,
 created_at timestamptz not null default now()
);
create index photos_timeline on public.photos(created_at desc,id);
create index photos_album on public.photos(album_id);
create table public.comments (
 id uuid primary key default gen_random_uuid(),
 photo_id uuid not null references public.photos on delete cascade,
 author_id uuid not null default auth.uid() references public.profiles,
 body text not null check(length(trim(body)) between 1 and 1500),
 created_at timestamptz not null default now()
);
create index comments_photo on public.comments(photo_id,created_at);

-- Read the current verified identity, even if an access token predates a removal.
create function public.family_role() returns text language sql stable security definer set search_path='' as $$
 select w.role from public.family_whitelist w
 join auth.users u on lower(u.email)=w.email
 join auth.identities i on i.user_id=u.id and i.provider='google'
 where u.id=auth.uid() and u.email_confirmed_at is not null
 and lower(i.identity_data->>'email')=w.email
 and i.identity_data->>'email_verified'='true'
 and u.raw_app_meta_data->>'provider'='google'
 limit 1
$$;
revoke all on function public.family_role() from public;
grant execute on function public.family_role() to authenticated;

alter table public.family_whitelist enable row level security;
alter table public.profiles enable row level security;
alter table public.albums enable row level security;
alter table public.photos enable row level security;
alter table public.comments enable row level security;
revoke all on public.family_whitelist,public.profiles,public.albums,public.photos,public.comments from public,anon,authenticated;
grant select,insert(email,role),delete on public.family_whitelist to authenticated;
grant select,insert(display_name,relationship) on public.profiles to authenticated;
grant select,insert(title),delete on public.albums to authenticated;
grant select,delete,update(caption) on public.photos to authenticated;
grant select,insert(photo_id,body) on public.comments to authenticated;
grant select,insert on public.photos to service_role;

create policy invites_read on public.family_whitelist for select to authenticated using ((select public.family_role())='admin');
create policy invites_add on public.family_whitelist for insert to authenticated with check ((select public.family_role())='admin' and invited_by=auth.uid());
create policy invites_remove on public.family_whitelist for delete to authenticated using ((select public.family_role())='admin' and email<>lower(auth.jwt()->>'email'));
create policy profiles_read on public.profiles for select to authenticated using ((select public.family_role()) is not null);
create policy profiles_add on public.profiles for insert to authenticated with check ((select public.family_role()) is not null and id=auth.uid());
create policy albums_read on public.albums for select to authenticated using ((select public.family_role()) is not null);
create policy albums_add on public.albums for insert to authenticated with check ((select public.family_role())='admin');
create policy albums_remove on public.albums for delete to authenticated using ((select public.family_role())='admin');
create policy photos_read on public.photos for select to authenticated using ((select public.family_role()) is not null);
-- Only the processing server inserts photos, preventing forged object references.
create policy photos_edit on public.photos for update to authenticated using
 ((select public.family_role())='admin' or ((select public.family_role())='member' and uploader_id=auth.uid()));
create policy photos_remove on public.photos for delete to authenticated using
 ((select public.family_role())='admin' or ((select public.family_role())='member' and uploader_id=auth.uid()));
create policy comments_read on public.comments for select to authenticated using ((select public.family_role()) is not null);
create policy comments_add on public.comments for insert to authenticated with check ((select public.family_role()) is not null and author_id=auth.uid());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('family-photos','family-photos',false,52428800,array['image/jpeg','image/png','image/webp','image/heic'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
-- Covers SELECT, INSERT, UPDATE and DELETE even if another permissive policy exists.
create policy family_server_only on storage.objects as restrictive for all to anon,authenticated
using(bucket_id <> 'family-photos') with check(bucket_id <> 'family-photos');

-- Cascade deletions also enqueue storage cleanup. Only the server can drain this.
create table public.photo_cleanup(id uuid primary key);
alter table public.photo_cleanup enable row level security;
revoke all on public.photo_cleanup from public,anon,authenticated;
grant select,delete on public.photo_cleanup to service_role;
create function public.queue_cleanup() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.photo_cleanup values(old.id) on conflict do nothing;
 return old;
end $$;
revoke all on function public.queue_cleanup() from public;
create trigger cleanup after delete on public.photos for each row execute function public.queue_cleanup();
insert into public.albums(title) values ('Family moments');
commit;
