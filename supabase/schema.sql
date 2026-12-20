-- Apply once in the Supabase SQL editor. Each account has one revisioned snapshot.
begin;
create table public.peso_workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 1,
  payload jsonb not null check (
    payload @> '{"version":1,"settings":{}}'::jsonb
    and not ((payload -> 'settings') ?| array['pin','privacy','theme'])
  )
);
alter table public.peso_workspaces enable row level security;
revoke all on public.peso_workspaces from public, anon, authenticated;
grant select, insert (owner_id, payload), update (payload) on public.peso_workspaces to authenticated;
create policy own_workspace on public.peso_workspaces for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create function public.advance_peso_revision() returns trigger language plpgsql
set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;
revoke execute on function public.advance_peso_revision() from public, anon, authenticated;
create trigger advance_peso_revision before update on public.peso_workspaces
  for each row execute function public.advance_peso_revision();
commit;
