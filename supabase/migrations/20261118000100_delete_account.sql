create function public.budget_delete_account() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  caller_session text := auth.jwt() ->> 'session_id';
  cutoff timestamptz := statement_timestamp() - interval '5 minutes';
begin
  if owner_id is null or caller_session is null or caller_session !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then
    raise exception 'Recent OAuth required' using errcode = '42501';
  end if;
  -- Match the lock order used by budget RPCs before cascading the owner deletion.
  perform 1 from auth.users u where u.id = owner_id for update;
  if not found then raise exception 'Recent OAuth required' using errcode = '42501'; end if;
  perform 1 from auth.sessions s where s.id = caller_session::uuid and s.user_id = owner_id
    and s.created_at between cutoff and statement_timestamp()
    and (s.not_after is null or s.not_after > statement_timestamp()) for update;
  if not found or not exists (
    select 1 from auth.mfa_amr_claims m where m.session_id = caller_session::uuid
      and m.authentication_method = 'oauth' and m.created_at between cutoff and statement_timestamp()
  ) then raise exception 'Recent OAuth required' using errcode = '42501'; end if;
  delete from auth.users u where u.id = owner_id;
  return found;
end;
$$;
revoke all on function public.budget_delete_account() from public, anon, authenticated;
grant execute on function public.budget_delete_account() to authenticated;
