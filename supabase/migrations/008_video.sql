begin;
alter table public.photos add column is_video boolean not null default false,
  add constraint video_orientation check (not is_video or rotation = 0);

-- Publish the type in the same transaction as the private Drive references.
create function public.mark_video() returns trigger language plpgsql
set search_path='' as $$
begin
  update public.photos set is_video=true where id=new.photo_id and not is_video;
  return new;
end $$;
create trigger mark_video after insert on public.drive_files
  for each row when (new.mime like 'video/%') execute function public.mark_video();

update storage.buckets set allowed_mime_types=array['image/jpeg','image/png','image/webp','image/heic',
  'video/mp4','video/quicktime','video/webm','video/x-matroska','video/x-msvideo','video/3gpp','video/x-m4v']
  where id='family-photos';
commit;
