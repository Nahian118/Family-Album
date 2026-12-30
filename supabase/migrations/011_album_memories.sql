begin;

-- Existing albums and the starter album created by create_space can stay
-- empty until an owner or admin edits them. Uploads never update this field.
alter table public.albums add column memory text
  check (length(memory) <= 2000 and memory ~ '[^[:space:]]');
grant insert(memory), update(memory) on public.albums to authenticated;

-- Keep the existing owner/admin policies in force alongside these checks.
create policy album_memory_on_create on public.albums as restrictive
  for insert to authenticated with check (memory is not null);
create policy album_memory_on_edit on public.albums as restrictive
  for update to authenticated using (true) with check (memory is not null);

notify pgrst, 'reload schema';
commit;
