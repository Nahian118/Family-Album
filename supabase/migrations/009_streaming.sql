begin;
alter table public.drive_files add column low_copy text, add column playlists jsonb;
alter table public.photos add column adaptive boolean not null default false;

create or replace function public.enqueue_drive_trash() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.drive_trash values(old.drive_id,old.original),(old.drive_id,old.shared_copy) on conflict do nothing;
 if old.low_copy is not null then
   insert into public.drive_trash values(old.drive_id,old.low_copy) on conflict do nothing;
 end if;
 return old;
end $$;

create table public.video_jobs(
 id uuid primary key default gen_random_uuid(),
 family_id uuid not null references public.families on delete cascade,
 album_id uuid not null references public.albums on delete cascade,
 drive_id uuid not null references public.drives on delete cascade,
 person uuid not null references auth.users on delete cascade,
 caption text not null, memory_date date, mime text not null,
 bytes bigint not null check (bytes between 1 and 5368709120),
 fingerprint text not null, folder text not null, original text not null,
 session_token text, state text not null default 'uploading' check(state in ('uploading','queued','processing','failed')),
 attempts int not null default 0, lease uuid, updated_at timestamptz not null default now(),
 unique(album_id,person,fingerprint,drive_id)
);
alter table public.video_jobs enable row level security;
-- New video uploads go directly through Drive sessions. Staging is for photos only.
update storage.buckets set allowed_mime_types=array['image/jpeg','image/png','image/webp','image/heic'] where id='family-photos';
revoke all on public.video_jobs from public,anon,authenticated;
grant all on public.video_jobs to service_role;

create function public.claim_video() returns setof public.video_jobs language sql set search_path='' as $$
 update public.video_jobs set state='processing',lease=gen_random_uuid(),updated_at=now(),attempts=attempts+1
 where id=(select id from public.video_jobs where state='queued' or
 (state='processing' and updated_at < now()-interval '10 minutes')
 order by updated_at limit 1 for update skip locked) returning *
$$;

create function public.finish_video(job uuid, claim uuid, high_file text, low_file text, lists jsonb, taken_at timestamp)
returns void language plpgsql set search_path='' as $$
declare j public.video_jobs;
begin
 select * into strict j from public.video_jobs where id=job and lease=claim and state='processing' for update;
 perform public.publish_dated_memory(j.family_id,j.drive_id,j.id,j.album_id,j.person,j.caption,taken_at,j.original,high_file,j.mime,j.memory_date);
 update public.drive_files set low_copy=low_file, playlists=lists where photo_id=j.id and drive_id=j.drive_id;
 update public.photos set adaptive=true where id=j.id;
 delete from public.video_jobs where id=j.id;
end $$;

create function public.cleanup_video_job() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.drive_files where drive_id=old.drive_id and photo_id=old.id) then
   insert into public.drive_trash values(old.drive_id,old.original) on conflict do nothing;
 end if;
 return old;
end $$;
create trigger cleanup_video_job after delete on public.video_jobs for each row execute function public.cleanup_video_job();
revoke all on function public.claim_video(),public.finish_video(uuid,uuid,text,text,jsonb,timestamp),public.cleanup_video_job() from public,anon,authenticated;
grant execute on function public.claim_video(),public.finish_video(uuid,uuid,text,text,jsonb,timestamp) to service_role;
notify pgrst,'reload schema';
commit;
