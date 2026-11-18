create schema budget_private;
revoke all on schema budget_private from public, anon, authenticated;

create table budget_private.workspaces (
  owner uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0 check (revision between 0 and 9007199254740991)
);
create table budget_private.heads (
  owner uuid not null references budget_private.workspaces(owner) on delete cascade,
  kind text not null,
  record_id text not null,
  revision bigint not null,
  data jsonb not null,
  primary key (owner, kind, record_id)
);
create table budget_private.batches (
  owner uuid not null references budget_private.workspaces(owner) on delete cascade,
  revision bigint not null,
  batch_id uuid not null,
  request_hash bytea not null,
  records jsonb not null,
  primary key (owner, revision),
  unique (owner, batch_id)
);
alter table budget_private.workspaces enable row level security;
alter table budget_private.heads enable row level security;
alter table budget_private.batches enable row level security;
revoke all on all tables in schema budget_private from public, anon, authenticated;

create function budget_private.valid_id(value text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(value ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' and value not in (
    'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString'
  ), false);
$$;

create function budget_private.require_owner() returns uuid
language plpgsql set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  session_id text := auth.jwt() ->> 'session_id';
begin
  if owner_id is null or session_id is null or session_id !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then
    raise exception 'No active session' using errcode = '42501';
  end if;
  -- These locks serialize writes with removal of the user or session.
  perform 1 from auth.users u where u.id = owner_id for key share;
  if not found then raise exception 'No active session' using errcode = '42501'; end if;
  perform 1 from auth.sessions s where s.id = session_id::uuid and s.user_id = owner_id
    and (s.not_after is null or s.not_after > statement_timestamp()) for key share;
  if not found then raise exception 'No active session' using errcode = '42501'; end if;
  return owner_id;
end;
$$;

create function budget_private.valid_value(value jsonb, rule text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  scalar text := value #>> '{}';
  val_type text := jsonb_typeof(value);
  n numeric;
  item jsonb;
  entry record;
begin
  if value is null then return false; end if;
  if rule = 'link' and (val_type = 'null' or (val_type = 'string' and scalar = '')) then return true; end if;
  if rule = 'nullableBool' and val_type = 'null' then return true; end if;
  if rule in ('bool', 'nullableBool') then return val_type = 'boolean'; end if;
  if rule in ('money', 'signed', 'day', 'terms', 'paidTerms', 'timestamp') then
    if val_type <> 'number' then return false; end if;
    n := scalar::numeric;
    return case rule
      when 'money' then n between 0 and 1e12
      when 'signed' then n between -1e12 and 1e12
      when 'day' then n between 1 and 31 and n = trunc(n)
      when 'terms' then n between 1 and 120 and n = trunc(n)
      when 'paidTerms' then n between 0 and 120 and n = trunc(n)
      else n between 0 and 9007199254740991 and n = trunc(n)
    end;
  end if;
  if rule in ('order', 'paydays') then
    if val_type <> 'array' then return false; end if;
    if rule = 'paydays' and jsonb_array_length(value) not between 1 and 31 then return false; end if;
    if rule = 'order' and jsonb_array_length(value) > 2000 then return false; end if;
    for item in select v from jsonb_array_elements(value) as elems(v) loop
      if not budget_private.valid_value(item, case rule when 'order' then 'id' else 'day' end) then return false; end if;
    end loop;
    return true;
  end if;
  if rule = 'history' then
    if val_type <> 'object' or (select count(*) from jsonb_object_keys(value)) > 2000 then return false; end if;
    for entry in select * from jsonb_each(value) loop
      if not budget_private.valid_value(to_jsonb(entry.key), 'month') or jsonb_typeof(entry.value) <> 'boolean' then return false; end if;
    end loop;
    return true;
  end if;
  if val_type <> 'string' then return false; end if;
  if left(rule, 1) = ':' then return scalar = any(string_to_array(substr(rule, 2), '|')); end if;
  if rule in ('id', 'link') then return budget_private.valid_id(scalar); end if;
  if rule in ('32', '64', '256', '4000') then
    return length(scalar) + (select count(*) from regexp_matches(scalar, '[\U00010000-\U0010FFFF]', 'g')) <= rule::integer;
  end if;
  if rule = 'color' then return scalar ~ '^#[A-Fa-f0-9]{6}$'; end if;
  if rule = 'month' then return scalar ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'; end if;
  if rule = 'deadline' and scalar = '' then return true; end if;
  if rule in ('date', 'deadline') and scalar ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then
    begin
      perform make_date(substr(scalar, 1, 4)::integer, substr(scalar, 6, 2)::integer, substr(scalar, 9, 2)::integer);
      return true;
    exception when datetime_field_overflow then return false;
    end;
  end if;
  return false;
end;
$$;

create function budget_private.valid_record(kind text, record_id text, data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  schema_rules jsonb;
  entry record;
  rule text;
begin
  if not budget_private.valid_id(record_id) or kind not in ('accounts', 'categories', 'transactions', 'debts', 'installments', 'goals', 'bills', 'wishlist', 'budgets', 'settings') then return false; end if;
  if kind = 'settings' then
    rule := case record_id
      when 'currency' then '32' when 'monthlyIncome' then 'signed' when 'paydays' then 'paydays'
      when 'strategy' then ':avalanche|snowball|custom' when 'customOrder' then 'order' when 'extra' then 'signed'
      when 'starterEF' then 'signed' when 'rollover' then 'bool' else null end;
    return rule is not null and (data = 'null'::jsonb or budget_private.valid_value(data, rule));
  end if;
  if data = 'null'::jsonb then return true; end if;
  if kind = 'budgets' then return budget_private.valid_value(data, 'money'); end if;
  if jsonb_typeof(data) <> 'object' then return false; end if;
  schema_rules := case kind
    when 'accounts' then '{"name":"256","type":":bank|ewallet|cash|other","opening":"signed"}'
    when 'categories' then '{"name":"256","icon":"64","color":"color","group":":needs|wants|savings|income"}'
    when 'transactions' then '{"type":":income|expense|transfer","date":"date","amount":"money","note":"?4000","accountId":"?link","toAccountId":"?link","categoryId":"?link","debtId":"?id","goalId":"?id","installmentId":"?id","instTerms":"?terms","billId":"?id","billMonth":"?month"}'
    when 'debts' then '{"name":"256","type":":credit_card|bnpl|personal_loan|salary_loan|car_loan|housing|informal|other","balance":"money","apr":"money","minPayment":"money","dueDay":"day","original":"?money","overdue":"?bool"}'
    when 'installments' then '{"name":"256","icon":"64","provider":"256","principal":"money","monthly":"money","terms":"terms","paidTerms":"paidTerms","dueDay":"day","start":"month","accountId":"?link"}'
    when 'goals' then '{"name":"256","icon":"64","target":"money","saved":"money","deadline":"deadline","emergency":"bool"}'
    when 'bills' then '{"name":"256","amount":"signed","dueDay":"day","accountId":"?link","categoryId":"?link","subscription":"?nullableBool","paid":"?history"}'
    when 'wishlist' then '{"name":"256","price":"signed","added":"timestamp"}'
  end;
  if exists (select 1 from jsonb_object_keys(data) as keys(k) where not schema_rules ? k) then return false; end if;
  for entry in select * from jsonb_each_text(schema_rules) loop
    if left(entry.value, 1) = '?' then
      if not data ? entry.key then continue; end if;
      rule := substr(entry.value, 2);
    else rule := entry.value;
    end if;
    if not budget_private.valid_value(data -> entry.key, rule) then return false; end if;
  end loop;
  if kind = 'installments' then return (data->>'paidTerms')::integer <= (data->>'terms')::integer; end if;
  if kind = 'transactions' and ((data ? 'billId') <> (data ? 'billMonth') or (data ? 'billId' and data->>'type' <> 'expense')) then return false; end if;
  if kind = 'transactions' and data->>'type' = 'transfer' then
    return budget_private.valid_id(data->>'accountId') and budget_private.valid_id(data->>'toAccountId') and data->>'accountId' <> data->>'toAccountId';
  end if;
  return true;
end;
$$;

create function budget_private.write_batch(p_batch jsonb, create_only boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  oid uuid := budget_private.require_owner();
  batch_id uuid;
  digest bytea;
  current_rev bigint;
  previous budget_private.batches%rowtype;
  conflicts jsonb;
  committed jsonb;
begin
  if jsonb_typeof(p_batch) is distinct from 'object' or not (p_batch ?& array['id', 'changes'])
    or (select count(*) from jsonb_object_keys(p_batch)) <> 2
    or octet_length(p_batch::text) > 2097152
    or (p_batch->>'id') is null or (p_batch->>'id') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    or jsonb_typeof(p_batch->'changes') is distinct from 'array' then
    raise exception 'Invalid budget batch' using errcode = '22023';
  end if;
  if jsonb_array_length(p_batch->'changes') > 2000 or (not create_only and jsonb_array_length(p_batch->'changes') = 0) then
    raise exception 'Invalid budget batch' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_batch->'changes') v where
    case when jsonb_typeof(v) <> 'object' then true else
      not (v ?& array['kind','id','data','expectedRev']) or (select count(*) from jsonb_object_keys(v)) <> 4
      or jsonb_typeof(v->'id') <> 'string' or jsonb_typeof(v->'kind') <> 'string'
      or not budget_private.valid_record(v->>'kind', v->>'id', v->'data')
      or jsonb_typeof(v->'expectedRev') <> 'number' or (v->>'expectedRev') !~ '^[0-9]{1,16}$'
      or (v->>'expectedRev')::numeric > 9007199254740991
      or (create_only and ((v->>'expectedRev') <> '0' or v->'data' = 'null'::jsonb)) end)
    or exists (select 1 from jsonb_array_elements(p_batch->'changes') v group by v->>'kind', v->>'id' having count(*) > 1) then
    raise exception 'Invalid budget records' using errcode = '22023';
  end if;
  batch_id := (p_batch->>'id')::uuid;
  digest := sha256(convert_to(p_batch::text, 'UTF8'));
  if create_only then insert into budget_private.workspaces(owner) values (oid) on conflict do nothing; end if;
  select w.revision into current_rev from budget_private.workspaces w where w.owner = oid for update;
  if not found then raise exception 'Budget not activated' using errcode = '22023'; end if;
  select b.* into previous from budget_private.batches b where b.owner = oid and b.batch_id = (p_batch->>'id')::uuid;
  if found then
    if previous.request_hash <> digest then raise exception 'Batch ID reused' using errcode = '22023'; end if;
    return jsonb_build_object('id', batch_id, 'rev', previous.revision);
  end if;
  if create_only and current_rev > 0 then return '{"code":"exists"}'::jsonb; end if;

  with changes as materialized (
    select v->>'kind' as kind, v->>'id' as record_id, v->'data' as data, (v->>'expectedRev')::bigint as expected_rev
    from jsonb_array_elements(p_batch->'changes') v
  ), stale as (
    select c.kind, c.record_id from changes c left join budget_private.heads h
      on h.owner = oid and h.kind = c.kind and h.record_id = c.record_id
    where c.expected_rev <> coalesce(h.revision, 0)
      or (h.data = 'null'::jsonb and c.data <> 'null'::jsonb)
  ), references_changed as (
    select ref.target_kind as kind, ref.target_id as record_id from changes c
    left join budget_private.heads prior on prior.owner = oid and prior.kind = c.kind and prior.record_id = c.record_id
    cross join lateral (values
      ('accounts', c.data->>'accountId', prior.data->>'accountId'), ('accounts', c.data->>'toAccountId', prior.data->>'toAccountId'),
      ('categories', c.data->>'categoryId', prior.data->>'categoryId'),
      ('categories', case when c.kind = 'budgets' then c.record_id end, case when c.kind = 'budgets' and prior.data <> 'null'::jsonb then c.record_id end),
      ('debts', c.data->>'debtId', prior.data->>'debtId'), ('goals', c.data->>'goalId', prior.data->>'goalId'),
      ('installments', c.data->>'installmentId', prior.data->>'installmentId'), ('bills', c.data->>'billId', prior.data->>'billId')
    ) ref(target_kind, target_id, prior_id)
    left join changes target on target.kind = ref.target_kind and target.record_id = ref.target_id
    left join budget_private.heads head on head.owner = oid and head.kind = ref.target_kind and head.record_id = ref.target_id
    where not create_only and c.data <> 'null'::jsonb and nullif(ref.target_id, '') is not null and ref.target_id is distinct from ref.prior_id
      and coalesce(target.data, head.data, 'null'::jsonb) = 'null'::jsonb
  ), deleting_in_use as (
    select c.kind, c.record_id from changes c join budget_private.heads h on h.owner = oid and (
      (c.kind = 'accounts' and h.kind = 'transactions' and c.record_id in (h.data->>'accountId', h.data->>'toAccountId'))
      or (c.kind = 'categories' and ((h.kind = 'transactions' and h.data->>'categoryId' = c.record_id) or (h.kind = 'budgets' and h.record_id = c.record_id)))
    ) left join changes replacement on replacement.kind = h.kind and replacement.record_id = h.record_id
    where c.data = 'null'::jsonb and coalesce(replacement.data, h.data) <> 'null'::jsonb
      and case c.kind when 'accounts' then c.record_id in (coalesce(replacement.data, h.data)->>'accountId', coalesce(replacement.data, h.data)->>'toAccountId')
        else h.kind = 'budgets' or coalesce(replacement.data, h.data)->>'categoryId' = c.record_id end
  ) select jsonb_agg(jsonb_build_object('kind', issues.kind, 'id', issues.record_id) order by issues.kind, issues.record_id) into conflicts
  from (select * from stale union select * from references_changed union select * from deleting_in_use) issues;
  if conflicts is not null then return jsonb_build_object('code', 'conflict', 'keys', conflicts); end if;

  current_rev := current_rev + 1;
  insert into budget_private.heads (owner, kind, record_id, revision, data)
  select oid, v->>'kind', v->>'id', current_rev, v->'data' from jsonb_array_elements(p_batch->'changes') v
  on conflict (owner, kind, record_id) do update set revision = excluded.revision, data = excluded.data;
  select coalesce(jsonb_agg(jsonb_build_object('kind', v->>'kind', 'id', v->>'id', 'data', v->'data', 'rev', current_rev) order by ord), '[]'::jsonb)
    into committed from jsonb_array_elements(p_batch->'changes') with ordinality as changes(v,ord);
  insert into budget_private.batches(owner, revision, batch_id, request_hash, records) values (oid, current_rev, batch_id, digest, committed);
  update budget_private.workspaces set revision = current_rev where owner = oid;
  return jsonb_build_object('id', batch_id, 'rev', current_rev);
end;
$$;

create function public.budget_create(p_batch jsonb) returns jsonb
language sql security definer set search_path = '' as $$ select budget_private.write_batch(p_batch, true) $$;
create function public.budget_apply(p_batch jsonb) returns jsonb
language sql security definer set search_path = '' as $$ select budget_private.write_batch(p_batch, false) $$;
create function public.budget_bootstrap() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  oid uuid := budget_private.require_owner();
  head bigint;
begin
  select revision into head from budget_private.workspaces where owner = oid;
  return jsonb_build_object('hasWorkspace', found, 'revision', coalesce(head, 0));
end;
$$;

create function public.budget_pull(p_after bigint, p_through bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  oid uuid := budget_private.require_owner();
  head bigint;
  ceiling bigint;
  result jsonb;
begin
  select revision into head from budget_private.workspaces where owner = oid;
  ceiling := coalesce(p_through, head);
  if head is null or p_after is null or p_after < 0 or p_after > ceiling or ceiling > head then
    raise exception 'Invalid budget cursor' using errcode = '22023';
  end if;
  with candidates as materialized (
    select b.revision, b.records from budget_private.batches b
    where b.owner = oid and b.revision > p_after and b.revision <= ceiling order by b.revision limit 50
  ), ordered as (
    select *, sum(octet_length(records::text)) over (order by revision) as bytes, row_number() over (order by revision) as n from candidates
  ) select jsonb_build_object('batches', coalesce(jsonb_agg(jsonb_build_object('rev', revision, 'records', records) order by revision), '[]'::jsonb),
    'hasMore', coalesce(max(revision), p_after) < ceiling) into result from ordered where n = 1 or bytes <= 4194304;
  return result;
end;
$$;

revoke all on all functions in schema budget_private from public, anon, authenticated;
revoke all on function public.budget_create(jsonb), public.budget_apply(jsonb), public.budget_bootstrap(), public.budget_pull(bigint, bigint) from public, anon, authenticated;
grant execute on function public.budget_create(jsonb), public.budget_apply(jsonb), public.budget_bootstrap(), public.budget_pull(bigint, bigint) to authenticated;
