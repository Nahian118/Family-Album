begin;

alter table public.family_whitelist drop constraint family_whitelist_role_check,
  add constraint family_whitelist_role_check check (role in ('owner','admin','member','contributor'));

create table public.album_grants (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  email text not null,
  album_id uuid not null,
  created_at timestamptz not null default now(),
  valid_until timestamptz, -- NULL means Lifetime, revocable by an admin.
  unique(family_id,email,album_id),
  foreign key(family_id,email) references public.family_whitelist(family_id,email) on delete cascade,
  foreign key(family_id,album_id) references public.albums(family_id,id) on delete cascade
);
create index album_grants_album on public.album_grants(album_id);
alter table public.album_grants enable row level security;
revoke all on public.album_grants from public,anon,authenticated;
grant select on public.album_grants to authenticated;
grant all on public.album_grants to service_role;
create policy grant_visibility on public.album_grants for select to authenticated using (
  public.space_role(family_id) in ('owner','admin') or
  (email=public.verified_email() and public.space_role(family_id)='contributor' and (valid_until is null or valid_until>now()))
);

-- The acceptance deadline and the access deadlines are independent.
create function public.has_live_grant(space uuid, recipient text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.album_grants where family_id=space and email=recipient
   and (valid_until is null or valid_until>now()))
$$;
revoke all on function public.has_live_grant(uuid,text) from public,anon,authenticated;
create or replace function public.family_role() returns text language sql stable security definer set search_path='' as $$
 select 'eligible'::text from public.family_whitelist where email=public.verified_email()
   and (expires_at is null or expires_at>now())
   and (role<>'contributor' or public.has_live_grant(family_id,email)) limit 1
$$;
create or replace function public.space_role(space uuid) returns text language sql stable security definer set search_path='' as $$
 select role from public.family_whitelist where email=public.verified_email() and family_id=space and expires_at is null
   and (role<>'contributor' or public.has_live_grant(family_id,email))
$$;
create or replace function public.my_spaces() returns table(id uuid,name text,role text,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select f.id,f.name,w.role,w.expires_at from public.families f join public.family_whitelist w on f.id=w.family_id
 where w.email=public.verified_email() and (w.expires_at is null or w.expires_at>now())
 and (w.role<>'contributor' or public.has_live_grant(w.family_id,w.email)) order by f.created_at,f.id
$$;
-- Invitation summaries reveal only the selected album titles before acceptance.
create function public.my_album_access() returns table(id uuid,family_id uuid,album_id uuid,title text,valid_until timestamptz)
language sql stable security definer set search_path='' as $$
 select g.id,g.family_id,g.album_id,a.title,g.valid_until from public.album_grants g
 join public.family_whitelist w on w.family_id=g.family_id and w.email=g.email
 join public.albums a on a.family_id=g.family_id and a.id=g.album_id
 where g.email=public.verified_email() and w.role='contributor'
 and (w.expires_at is null or w.expires_at>now()) and (g.valid_until is null or g.valid_until>now())
 order by a.title,a.id
$$;
revoke all on function public.my_album_access() from public,anon,authenticated;
grant execute on function public.my_album_access() to authenticated;

-- A historical marker, not a cascading foreign key. Re-inviting a person
-- cannot give them edit or delete rights to photos from a previous grant.
alter table public.photos add column contribution_id uuid;

-- Only this transaction can create a contributor or change their selection.
-- A stale invitation form must never change an existing membership.
create function public.set_album_access(space uuid, recipient text, selected uuid[], prior text, deadlines timestamptz[] default null)
returns void language plpgsql security definer set search_path='' as $$
declare
  target text:=lower(btrim(recipient));
  existing text;
begin
  if target is null or target=public.verified_email() or coalesce(public.space_role(space),'') not in ('owner','admin')
  then raise exception 'Admin required'; end if;
  if coalesce(cardinality(selected),0)=0 or
     (select count(*) from public.albums where family_id=space and id=any(selected))<>cardinality(selected)
  then raise exception 'Select valid family albums'; end if;

  if deadlines is not null and (cardinality(deadlines)<>cardinality(selected)
     or exists(select 1 from unnest(deadlines) d where d<=now() or not isfinite(d)))
  then raise exception 'Choose future deadlines'; end if;
  select role into existing from public.family_whitelist
    where family_id=space and email=target for update;
  if prior='new' and existing is null then
    insert into public.family_whitelist(family_id,email,role,expires_at,invited_by)
    values(space,target,'contributor',now()+interval '7 days',auth.uid());
  elsif prior=existing and existing in ('member','contributor') then
    update public.family_whitelist set role='contributor' where family_id=space and email=target;
  else
    raise exception 'Access changed or protected role';
  end if;

  insert into public.album_grants as g(family_id,email,album_id,valid_until)
    select space,target,item,deadlines[position_no::int] from unnest(selected) with ordinality s(item,position_no)
    on conflict(family_id,email,album_id) do update set
      valid_until=excluded.valid_until,
      id=case when g.valid_until<=now() then gen_random_uuid() else g.id end,
      created_at=case when g.valid_until<=now() then now() else g.created_at end;
  delete from public.album_grants where family_id=space and email=target and not (album_id=any(selected));
end $$;
revoke all on function public.set_album_access(uuid,text,uuid[],text,timestamptz[]) from public,anon,authenticated;
grant execute on function public.set_album_access(uuid,text,uuid[],text,timestamptz[]) to authenticated;

-- Deleting the last assigned album also ends the invitation or membership.
create function public.end_empty_album_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.family_whitelist w
   where w.family_id=old.family_id and w.email=old.email and w.role='contributor'
   and not exists(select 1 from public.album_grants g where g.family_id=w.family_id and g.email=w.email);
  return old;
end $$;
revoke all on function public.end_empty_album_access() from public,anon,authenticated;
create trigger end_empty_album_access after delete on public.album_grants
  for each row execute function public.end_empty_album_access();

-- Resolve permissions again inside both publish_memory and publish_dated_memory
-- transactions, including when an admin revoked access during the Drive upload.
create function public.identify_contribution() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  author text;
  membership text;
begin
  select w.email,w.role into author,membership
    from public.family_whitelist w join auth.users u on lower(u.email)=w.email
    where w.family_id=new.family_id and u.id=new.uploader_id and w.expires_at is null
    for share of w;
  if not found then raise exception 'Membership required'; end if;
  new.contribution_id:=null;
  if membership='contributor' then
    select g.id into new.contribution_id from public.album_grants g
     where g.family_id=new.family_id and g.email=author and g.album_id=new.album_id and (g.valid_until is null or g.valid_until>now()) for share;
    if not found then raise exception 'Album access required'; end if;
  end if;
  return new;
end $$;
revoke all on function public.identify_contribution() from public,anon,authenticated;
create trigger identify_contribution before insert on public.photos
  for each row execute function public.identify_contribution();

create function public.can_see_album(space uuid, target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select case public.space_role(space)
   when 'contributor' then exists(select 1 from public.album_grants
     where family_id=space and email=public.verified_email() and album_id=target and (valid_until is null or valid_until>now()))
   when 'owner' then true when 'admin' then true when 'member' then true else false end
$$;
create function public.can_change_photo(space uuid, target uuid, person uuid, marker uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select case public.space_role(space)
   when 'owner' then true when 'admin' then true
   when 'member' then person=auth.uid()
   when 'contributor' then person=auth.uid() and exists(select 1 from public.album_grants
     where id=marker and family_id=space and email=public.verified_email() and album_id=target and (valid_until is null or valid_until>now()))
   else false end
$$;
revoke all on function public.can_see_album(uuid,uuid),public.can_change_photo(uuid,uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.can_see_album(uuid,uuid),public.can_change_photo(uuid,uuid,uuid,uuid) to authenticated;

alter policy albums_read on public.albums using(public.can_see_album(family_id,id));
alter policy photos_read on public.photos using(public.can_see_album(family_id,album_id));
alter policy photos_edit on public.photos
  using(public.can_change_photo(family_id,album_id,uploader_id,contribution_id))
  with check(public.can_change_photo(family_id,album_id,uploader_id,contribution_id));
alter policy photos_remove on public.photos using(public.can_change_photo(family_id,album_id,uploader_id,contribution_id));
alter policy comments_read on public.comments using(public.space_role(family_id) in ('owner','admin','member'));
alter policy comments_add on public.comments with check(
  public.space_role(family_id) in ('owner','admin','member') and author_id=auth.uid());
alter policy invites_remove on public.family_whitelist using(
  role<>'owner' and email<>public.verified_email() and
  (public.space_role(family_id)='owner' or
   (public.space_role(family_id)='admin' and role in ('member','contributor'))));

create or replace function public.create_space(title text) returns uuid language plpgsql security definer set search_path='' as $$
declare space uuid;
begin
 if not exists(select 1 from public.my_spaces() where expires_at is null and role in ('owner','admin','member'))
 then raise exception 'Full family membership required';end if;
 insert into public.families(name) values(trim(title)) returning id into space;
 insert into public.family_whitelist(email,role,family_id) values(public.verified_email(),'owner',space);
 insert into public.albums(title,family_id) values('Family moments',space);
 return space;
end $$;

notify pgrst, 'reload schema';
commit;
