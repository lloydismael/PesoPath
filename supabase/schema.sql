-- Apply once in the Supabase SQL editor. Each account has one revisioned snapshot.
begin;
create table public.peso_workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 1,
  payload jsonb not null check (
    payload @> '{"version":1,"settings":{}}'::jsonb
    and not ((payload -> 'settings') ?| array['pin','privacy','theme','palette','accent','surfaceStyle','reduceMotion'])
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

-- Existing installations: run this section separately to enable self-service deletion.
begin;
create or replace function public.peso_delete_account(expected_revision bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  caller_session uuid := (auth.jwt() ->> 'session_id')::uuid;
  cutoff timestamptz := statement_timestamp() - interval '5 minutes';
begin
  perform 1 from auth.users u where u.id = caller for update;
  if not found then raise exception 'Sign in again' using errcode = '42501'; end if;
  -- Token refresh must not count as a new OAuth or password sign-in.
  perform 1 from auth.sessions s where s.id = caller_session and s.user_id = caller
    and s.created_at between cutoff and statement_timestamp()
    and (s.not_after is null or s.not_after > statement_timestamp()) for update;
  if not found or not exists (
    select 1 from auth.mfa_amr_claims m where m.session_id = caller_session
      and m.authentication_method in ('oauth', 'password') and m.created_at between cutoff and statement_timestamp()
  ) then raise exception 'Sign in again' using errcode = '42501'; end if;
  perform 1 from public.peso_workspaces w where w.owner_id = caller and w.revision = expected_revision for update;
  if not found then return false; end if;
  -- The owner foreign key cascades to the verified workspace in this transaction.
  delete from auth.users u where u.id = caller;
  return found;
end;
$$;
revoke all on function public.peso_delete_account(bigint) from public, anon, authenticated;
grant execute on function public.peso_delete_account(bigint) to authenticated;
commit;
