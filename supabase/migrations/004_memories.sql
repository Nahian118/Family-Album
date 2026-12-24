begin;

-- Keep the camera timestamp intact when relatives date a scanned photo.
alter table public.photos add column if not exists memory_date date;
grant update(memory_date) on public.photos to authenticated;
-- Allow historical uncaptioned photos to stay until someone edits them.
alter table public.photos drop constraint if exists photo_memory_required;
alter table public.photos add constraint photo_memory_required
  check (caption ~ '[^[:space:]]') not valid;

create or replace function public.publish_dated_memory(
  space uuid, drive uuid, photo uuid, album uuid, person uuid,
  description text, taken timestamp, original_id text, copy_id text,
  kind text, written_date date
) returns void language plpgsql security invoker set search_path='' as $$
begin
  perform public.publish_memory(space, drive, photo, album, person,
    description, taken, original_id, copy_id, kind);
  if written_date is not null then
    update public.photos set memory_date = written_date
      where id = photo and family_id = space;
  end if;
end $$;
revoke all on function public.publish_dated_memory(uuid,uuid,uuid,uuid,uuid,text,timestamp,text,text,text,date)
  from public,anon,authenticated;
grant execute on function public.publish_dated_memory(uuid,uuid,uuid,uuid,uuid,text,timestamp,text,text,text,date)
  to service_role;
notify pgrst, 'reload schema';
commit;
