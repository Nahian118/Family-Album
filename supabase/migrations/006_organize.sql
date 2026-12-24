begin;

-- 004's NOT VALID check also fires on unrelated updates to legacy photos.
-- Enforce the same rule on inserts and explicit caption changes only.
create function public.require_photo_memory() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.caption !~ '[^[:space:]]' then
    raise exception 'Write a memory for this photo' using errcode='23514';
  end if;
  return new;
end $$;
create trigger photo_memory_required before insert or update of caption on public.photos
  for each row execute function public.require_photo_memory();
alter table public.photos drop constraint photo_memory_required;

alter table public.photos
  add column rotation smallint not null default 0 check (rotation in (0,90,180,270)),
  add column album_added_at timestamptz,
  add column drive_sync_pending boolean not null default false;
-- Preserve the original upload time for existing guest links.
update public.photos set album_added_at=created_at where album_added_at is null;
alter table public.photos alter column album_added_at set default now(),
  alter column album_added_at set not null;

-- No direct UPDATE grants on album_id, rotation or the sync flag.
create function public.rotate_photo(space uuid, photo uuid, degrees integer)
returns integer language plpgsql security definer set search_path='' as $$
declare result integer;
begin
  if coalesce(public.space_role(space),'') not in ('owner','admin')
     or degrees is null or degrees not in (-90,90) then
    raise exception 'Rotation not permitted';
  end if;
  update public.photos set rotation=(rotation+degrees+360)%360
    where id=photo and family_id=space returning rotation into strict result;
  return result;
end $$;

create function public.move_photo(space uuid, photo uuid, source uuid, destination uuid, allow_guests boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare sync_needed boolean;
begin
  if coalesce(public.space_role(space),'') not in ('owner','admin')
     or source=destination or not exists (
       select from public.albums where family_id=space and id=destination
     ) then raise exception 'Move not permitted'; end if;
  if exists(select from public.drives where family_id=space and not active)
    then raise exception 'Finish or cancel the ownership transfer first'; end if;
  if allow_guests is not true and exists (
    select from public.album_links where album_id=destination and future
    and (expires_at is null or expires_at>now())
  ) then raise exception 'Confirm guest access'; end if;
  select exists(select from public.drive_files f join public.drives d on d.id=f.drive_id
    where d.active and d.family_id=space and f.photo_id=photo) into sync_needed;
  update public.photos set album_id=destination,album_added_at=clock_timestamp(),
    contribution_id=null,drive_sync_pending=sync_needed
    where family_id=space and id=photo and album_id=source and not drive_sync_pending;
  if not found then raise exception 'Photo changed or awaiting sync'; end if;
  return sync_needed;
end $$;

revoke all on function public.rotate_photo(uuid,uuid,integer),public.move_photo(uuid,uuid,uuid,uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.rotate_photo(uuid,uuid,integer),public.move_photo(uuid,uuid,uuid,uuid,boolean)
  to authenticated;
notify pgrst,'reload schema';
commit;
