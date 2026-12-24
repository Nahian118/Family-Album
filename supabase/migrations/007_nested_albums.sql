begin;

-- Allow albums to belong to a parent (mother) album within the same family.
alter table public.albums
  add column parent_id uuid,
  add check (parent_id <> id),
  add constraint albums_parent_fkey
    foreign key (family_id, parent_id)
    references public.albums(family_id, id)
    on delete cascade;

-- Scope album title uniqueness to each parent level so different mother albums
-- can share event names like "Eid" or "Birthday".
alter table public.albums drop constraint if exists albums_family_id_title_key;
create unique index albums_root_title
  on public.albums(family_id, title)
  where parent_id is null;
create unique index albums_child_title
  on public.albums(family_id, parent_id, title)
  where parent_id is not null;
create index albums_parent on public.albums(family_id, parent_id);

-- Prevent cycles and excessively deep nesting.
create function public.prevent_album_cycle() returns trigger
language plpgsql set search_path='' as $$
declare
  cursor_id uuid := new.parent_id;
  depth integer := 0;
begin
  -- Serialize competing parent changes so two moves cannot form a cycle.
  perform pg_advisory_xact_lock(hashtextextended(new.family_id::text, 7));
  while cursor_id is not null loop
    if cursor_id = new.id then
      raise exception 'An album cannot be placed inside itself' using errcode='23514';
    end if;
    depth := depth + 1;
    if depth > 20 then
      raise exception 'Album nesting is too deep' using errcode='23514';
    end if;
    select parent_id into cursor_id
      from public.albums
      where family_id = new.family_id and id = cursor_id;
  end loop;
  if tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id then
    if exists (
      with recursive subtree(id, level) as (
        select new.id, depth
        union all
        select a.id, s.level + 1
        from subtree s join public.albums a on a.parent_id = s.id
        where a.family_id = new.family_id and s.level <= 20
      )
      select from subtree where level > 20
    ) then
      raise exception 'Album nesting is too deep' using errcode='23514';
    end if;
  end if;
  return new;
end $$;

create trigger check_album_cycle
  after insert or update of parent_id on public.albums
  for each row when (new.parent_id is not null)
  execute function public.prevent_album_cycle();

grant insert(parent_id), update(title, parent_id) on public.albums to authenticated;
create policy albums_edit on public.albums for update to authenticated
  using (public.space_role(family_id) in ('owner','admin'))
  with check (public.space_role(family_id) in ('owner','admin'));

notify pgrst, 'reload schema';
commit;
