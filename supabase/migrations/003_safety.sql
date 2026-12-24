begin;
create table public.album_links (
 album_id uuid primary key references public.albums(id) on delete cascade,
 token text not null,
 passhash text,
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz,
 future boolean not null default false,
 downloads boolean not null default false
);
create table public.request_windows (
 subject text primary key,
 resets timestamptz not null,
 hits integer not null
);
alter table public.album_links enable row level security;
alter table public.request_windows enable row level security;
revoke all on public.album_links, public.request_windows from public, anon, authenticated;
grant all on public.album_links, public.request_windows, public.photo_cleanup to service_role;
alter table public.drives add column failed_at timestamptz, add column attempted_at timestamptz;
create index request_expiry on public.request_windows(resets);
create index album_feed on public.photos(family_id, album_id, created_at desc, id);
create index timeline_feed on public.photos(family_id, created_at desc, id);

create function public.consume_budget(bucket text, ceiling integer, seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare used integer;
begin
 insert into public.request_windows as w values(bucket, now()+make_interval(secs=>seconds),1)
 on conflict(subject) do update set
 hits=case when w.resets<=now() then 1 else w.hits+1 end,
 resets=case when w.resets<=now() then excluded.resets else w.resets end
 where w.resets<=now() or w.hits<ceiling
 returning hits into used;
 return used is not null;
end $$;
revoke all on function public.consume_budget(text,integer,integer) from public,anon,authenticated;
grant execute on function public.consume_budget(text,integer,integer) to service_role;

-- Apply limits to direct authenticated inserts as well as the Next.js API.
create function public.limit_creation() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not public.consume_budget(
   tg_table_name||':'||auth.uid()::text,tg_argv[0]::integer,tg_argv[1]::integer
 ) then raise sqlstate 'PT429' using message='Please try again later'; end if;
 return new;
end $$;
revoke all on function public.limit_creation() from public,anon,authenticated;
create trigger limit_comments before insert on public.comments for each row execute function public.limit_creation('30','60');
create trigger limit_invites before insert on public.family_whitelist for each row when (new.role <> 'owner') execute function public.limit_creation('20','3600');
create trigger limit_families before insert on public.families for each row execute function public.limit_creation('3','86400');
commit;
