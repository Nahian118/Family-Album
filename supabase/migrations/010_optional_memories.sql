begin;

-- Photos and videos share public.photos. An empty caption means no story yet.
-- Keep the existing 500-character limit, default and access policies.
drop trigger if exists photo_memory_required on public.photos;
drop function if exists public.require_photo_memory();

commit;
