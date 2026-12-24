begin;
-- Upgrade the original album in place. Existing JPEGs stay readable.
create table public.families(
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(trim(name)) between 1 and 80),
 created_at timestamptz not null default now()
);
insert into public.families(id,name) values('00000000-0000-4000-8000-000000000001','Our Family');
alter table public.family_whitelist drop constraint family_whitelist_pkey,
 drop constraint family_whitelist_role_check,
 add column family_id uuid not null default '00000000-0000-4000-8000-000000000001' references public.families,
 add column expires_at timestamptz,
 add primary key(family_id,email),
 add check(role in ('owner','admin','member'));
update public.family_whitelist set role='owner' where email=(select email from public.family_whitelist where role='admin' order by created_at,email limit 1);
create unique index one_owner on public.family_whitelist(family_id) where role='owner';
alter table public.albums drop constraint albums_title_key,
 add column family_id uuid not null default '00000000-0000-4000-8000-000000000001' references public.families,
 add unique(family_id,title),add unique(family_id,id);
alter table public.photos add column family_id uuid not null default '00000000-0000-4000-8000-000000000001',
 add constraint photo_family foreign key(family_id,album_id) references public.albums(family_id,id) on delete cascade,
 drop constraint photos_album_id_fkey,add unique(family_id,id);
alter table public.comments add column family_id uuid not null default '00000000-0000-4000-8000-000000000001',
 add foreign key(family_id,photo_id) references public.photos(family_id,id) on delete cascade,
 drop constraint comments_photo_id_fkey;
alter table public.family_whitelist alter column family_id drop default;
alter table public.albums alter column family_id drop default;
alter table public.photos alter column family_id drop default;
alter table public.comments alter column family_id drop default;
create index family_emails on public.family_whitelist(email);
create index family_feed on public.photos(family_id,created_at desc);
create table public.drives(
 id uuid primary key default gen_random_uuid(),
 family_id uuid not null references public.families,
 manager text not null, account text not null, root text not null,
 folder text not null, secret text, backed_up timestamptz,
 active boolean not null default false, unique(family_id,active),
 foreign key(family_id,manager) references public.family_whitelist(family_id,email) on delete cascade
);
create table public.drive_files(
 drive_id uuid references public.drives on delete cascade,
 photo_id uuid references public.photos on delete cascade,
 original text not null, shared_copy text not null, mime text not null,
 primary key(drive_id,photo_id)
);
create table public.drive_trash(
 drive_id uuid not null, file_id text not null, primary key(drive_id,file_id)
);
create function public.enqueue_drive_trash() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.drive_trash values(old.drive_id,old.original),(old.drive_id,old.shared_copy) on conflict do nothing;
 return old;
end $$;
create trigger drive_cleanup before delete on public.drive_files for each row execute function public.enqueue_drive_trash();
alter table public.drives enable row level security;
alter table public.drive_files enable row level security;
alter table public.drive_trash enable row level security;
alter table public.families enable row level security;
revoke all on public.drives,public.drive_files,public.drive_trash,public.families from public,anon,authenticated;
grant all on public.drives,public.drive_files,public.drive_trash,public.families,public.family_whitelist,public.albums,public.photos,public.comments,public.profiles to service_role;
grant select on public.families to authenticated;

create function public.verified_email() returns text language sql stable security definer set search_path='' as $$
 select lower(u.email) from auth.users u join auth.identities i on i.user_id=u.id and i.provider='google'
 where u.id=auth.uid() and u.email_confirmed_at is not null and lower(i.identity_data->>'email')=lower(u.email)
 and i.identity_data->>'email_verified'='true' and u.raw_app_meta_data->>'provider'='google' limit 1
$$;
-- The login gate includes unexpired invitations. Only accepted members get content.
create or replace function public.family_role() returns text language sql stable security definer set search_path='' as $$
 select 'eligible'::text from public.family_whitelist where email=public.verified_email() and (expires_at is null or expires_at>now()) limit 1
$$;
create function public.space_role(space uuid) returns text language sql stable security definer set search_path='' as $$
 select role from public.family_whitelist where email=public.verified_email() and family_id=space and expires_at is null
$$;
create function public.my_spaces() returns table(id uuid,name text,role text,expires_at timestamptz) language sql stable security definer set search_path='' as $$
 select f.id,f.name,w.role,w.expires_at from public.family_whitelist w join public.families f on w.family_id=f.id
 where w.email=public.verified_email() and (w.expires_at is null or w.expires_at>now()) order by f.created_at,f.id
$$;
create function public.create_space(title text) returns uuid language plpgsql security definer set search_path='' as $$
declare space uuid;
begin
 if not exists(select 1 from public.my_spaces() where expires_at is null) then raise exception 'Invitation required';end if;
 insert into public.families(name) values(trim(title)) returning id into space;
 insert into public.family_whitelist(email,role,family_id) values(public.verified_email(),'owner',space);
 insert into public.albums(title,family_id) values('Family moments',space);
 return space;
end $$;
create function public.answer_invite(space uuid,accepted boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if accepted then
 update public.family_whitelist set expires_at=null where family_id=space and email=public.verified_email() and expires_at>now();
 else
 delete from public.family_whitelist where family_id=space and email=public.verified_email() and expires_at is not null;
 end if;
 return found;
end $$;
revoke all on function public.verified_email(), public.space_role(uuid), public.my_spaces(), public.create_space(text),public.answer_invite(uuid,boolean) from public;
grant execute on function public.verified_email(), public.space_role(uuid), public.my_spaces(), public.create_space(text),public.answer_invite(uuid,boolean) to authenticated;

drop policy invites_read on public.family_whitelist;
drop policy invites_add on public.family_whitelist;
drop policy invites_remove on public.family_whitelist;
drop policy profiles_read on public.profiles;
drop policy albums_read on public.albums;
drop policy albums_add on public.albums;
drop policy albums_remove on public.albums;
drop policy photos_read on public.photos;
drop policy photos_edit on public.photos;
drop policy photos_remove on public.photos;
drop policy comments_read on public.comments;
drop policy comments_add on public.comments;
grant insert(family_id,expires_at) on public.family_whitelist to authenticated;
grant insert(family_id) on public.albums,public.comments to authenticated;
create policy family_read on public.families for select to authenticated using(public.space_role(id) is not null);
create policy invites_read on public.family_whitelist for select to authenticated using(public.space_role(family_id) in ('owner','admin'));
create policy invites_add on public.family_whitelist for insert to authenticated with check(
 invited_by=auth.uid() and role in ('member','admin') and expires_at>now() and expires_at<=now()+interval '8 days'
 and (public.space_role(family_id)='owner' or (public.space_role(family_id)='admin' and role='member')));
create policy invites_remove on public.family_whitelist for delete to authenticated using(role<>'owner' and email<>public.verified_email() and
 (public.space_role(family_id)='owner' or (public.space_role(family_id)='admin' and role='member')));
create policy profiles_read on public.profiles for select to authenticated using(id=auth.uid() or
 exists(select 1 from public.photos where uploader_id=profiles.id) or exists(select 1 from public.comments where author_id=profiles.id));
create policy albums_read on public.albums for select to authenticated using(public.space_role(family_id) is not null);
create policy albums_add on public.albums for insert to authenticated with check(public.space_role(family_id) in ('owner','admin'));
create policy albums_remove on public.albums for delete to authenticated using(public.space_role(family_id) in ('owner','admin'));
create policy photos_read on public.photos for select to authenticated using(public.space_role(family_id) is not null);
create policy photos_edit on public.photos for update to authenticated using(public.space_role(family_id) in ('owner','admin') or (public.space_role(family_id)='member' and uploader_id=auth.uid()));
create policy photos_remove on public.photos for delete to authenticated using(public.space_role(family_id) in ('owner','admin') or (public.space_role(family_id)='member' and uploader_id=auth.uid()));
create policy comments_read on public.comments for select to authenticated using(public.space_role(family_id) is not null);
create policy comments_add on public.comments for insert to authenticated with check(public.space_role(family_id) is not null and author_id=auth.uid());

-- Publish an upload atomically with its Drive references. Reject a concurrent switch.
create function public.publish_memory(space uuid,drive uuid,photo uuid,album uuid,person uuid,description text,taken timestamp,original_id text,copy_id text,kind text)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.families where id=space for update;
 if not exists(select 1 from public.drives where family_id=space and id=drive and active and secret is not null)
 or not exists(select 1 from public.family_whitelist w join auth.users u on w.email=lower(u.email) where u.id=person and w.family_id=space and w.expires_at is null)
 then raise exception 'Access changed';end if;
 insert into public.photos(id,family_id,album_id,uploader_id,caption,taken_at) values(photo,space,album,person,description,taken);
 insert into public.drive_files values(drive,photo,original_id,copy_id,kind);
end $$;
create function public.finish_transfer(space uuid,destination uuid,actor text)
returns void language plpgsql security definer set search_path='' as $$
declare former uuid;
begin
 perform 1 from public.families where id=space for update;
 select id into former from public.drives where family_id=space and active;
 if not exists(select 1 from public.drives where id=destination and family_id=space and not active and manager=actor and secret is not null)
 or not exists(select 1 from public.family_whitelist where family_id=space and email=actor and role='admin' and expires_at is null)
 or exists(select 1 from public.photos p where p.family_id=space and not exists(select 1 from public.drive_files d where d.photo_id=p.id and d.drive_id=destination))
 then raise exception 'Transfer incomplete';end if;
 update public.family_whitelist set role='admin' where family_id=space and role='owner';
 update public.family_whitelist set role='owner' where family_id=space and email=actor;
 delete from public.drives where id=former;
 delete from public.drive_trash where drive_id=former;
 update public.drives set active=true where id=destination;
end $$;
revoke all on function public.publish_memory(uuid,uuid,uuid,uuid,uuid,text,timestamp,text,text,text),public.finish_transfer(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.publish_memory(uuid,uuid,uuid,uuid,uuid,text,timestamp,text,text,text),public.finish_transfer(uuid,uuid,text) to service_role;
commit;
