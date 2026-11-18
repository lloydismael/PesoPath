const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const a = '10000000-0000-4000-8000-000000000001';
const b = '10000000-0000-4000-8000-000000000002';
const sa = '20000000-0000-4000-8000-000000000001';
const sb = '20000000-0000-4000-8000-000000000002';
const migrationPath = resolve(__dirname, '..', 'supabase', 'migrations', '20261118000000_budget_sync.sql');
const fixture = `
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create table auth.sessions (id uuid primary key, user_id uuid references auth.users on delete cascade, not_after timestamptz, created_at timestamptz default now(), refreshed_at timestamp);
  create table auth.mfa_amr_claims (session_id uuid references auth.sessions on delete cascade, authentication_method text, created_at timestamptz default now());
  insert into auth.users values ('${a}'), ('${b}');
  insert into auth.sessions (id, user_id) values ('${sa}', '${a}'), ('${sb}', '${b}');
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
`;
const change = (kind, id, data, expectedRev = 0) => ({ kind, id, data, expectedRev });
const batch = (n, changes) => ({ id: `33000000-0000-4000-8000-${String(n).padStart(12, '0')}`, changes });
const account = (name = 'Wallet') => ({ name, opening: 1000, type: 'cash' });
const debt = (balance) => ({ name: 'Personal loan', type: 'personal_loan', balance, apr: 0, minPayment: 100, dueDay: 4 });
const payment = { type: 'expense', amount: 100, date: '2024-02-29', accountId: 'wallet', debtId: 'loan', note: 'Payment' };

async function login(db, owner, sessionId) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: owner, session_id: sessionId, role: owner ? 'authenticated' : 'anon' })]);
  await db.exec(owner ? 'set role authenticated' : 'set role anon');
}

async function rpc(db, sql, args = []) {
  return (await db.query(`select ${sql} as result`, args)).rows[0].result;
}

async function run(name, fn) {
  await test(name, async () => {
    const db = new PGlite();
    try {
      await db.exec(fixture);
      const sql = readFileSync(migrationPath, 'utf8');
      await db.exec(sql);
      if (name.startsWith('deletion')) await db.exec(readFileSync(resolve(__dirname, '..', 'supabase', 'migrations', '20261118000100_delete_account.sql'), 'utf8'));
      await login(db, a, sa);
      await fn(db);
    } finally { await db.close(); }
  });
}

(async () => {
  await run('denies guest calls, direct table access and another owner’s budget', async (db) => {
    await rpc(db, 'budget_create($1)', [batch(1, [change('accounts', 'wallet', account())])]);
    await assert.rejects(db.query('select * from budget_private.workspaces'), { code: '42501' });
    await login(db, b, sb);
    assert.deepEqual(await rpc(db, 'budget_bootstrap()'), { hasWorkspace: false, revision: 0 });
    await assert.rejects(rpc(db, 'budget_pull(0)'), { code: '22023' });
    await rpc(db, 'budget_create($1)', [batch(1, [change('accounts', 'wallet', account('Cash box'))])]);
    assert.equal((await rpc(db, 'budget_pull(0)')).batches[0].records[0].data.name, 'Cash box');
    await login(db, a, sa);
    assert.equal((await rpc(db, 'budget_pull(0)')).batches[0].records[0].data.name, 'Wallet');
    await login(db, null, null);
    await assert.rejects(rpc(db, 'budget_bootstrap()'), { code: '42501' });
    await assert.rejects(rpc(db, 'budget_create($1)', [batch(3, [])]), { code: '42501' });
  });

  await run('deletion requires a fresh OAuth session belonging to the verified caller and removes only their records', async (db) => {
    const saved = batch(1, [change('accounts', 'wallet', account())]);
    await rpc(db, 'budget_create($1)', [saved]);
    await login(db, b, sb);
    await rpc(db, 'budget_create($1)', [saved]);
    await db.exec(`reset role;
      update auth.sessions set created_at = now() - interval '10 minutes', refreshed_at = now() where id = '${sa}';
      insert into auth.mfa_amr_claims (session_id, authentication_method, created_at) values ('${sa}', 'oauth', now() - interval '10 minutes'), ('${sb}', 'password', now());`);
    await login(db, null, null);
    await assert.rejects(rpc(db, 'budget_delete_account()'), { code: '42501' });
    await login(db, a, sb);
    await assert.rejects(rpc(db, 'budget_delete_account()'), { code: '42501' });
    await login(db, b, sb);
    await assert.rejects(rpc(db, 'budget_delete_account()'), { code: '42501' });
    await login(db, a, sa);
    await assert.rejects(rpc(db, 'budget_delete_account()'), { code: '42501' });
    await db.exec(`reset role;
      update auth.sessions set created_at = now() where id = '${sa}';
      update auth.mfa_amr_claims set created_at = now() where session_id = '${sa}';`);
    await login(db, a, sa);
    assert.equal(await rpc(db, 'budget_delete_account()'), true);
    await assert.rejects(rpc(db, 'budget_bootstrap()'), { code: '42501' });
    await assert.rejects(rpc(db, 'budget_create($1)', [saved]), { code: '42501' });
    await login(db, b, sb);
    assert.equal((await rpc(db, 'budget_bootstrap()')).hasWorkspace, true);
    await db.exec('reset role');
    for (const table of ['workspaces', 'heads', 'batches']) {
      assert.equal((await db.query(`select count(*)::int as n from budget_private.${table} where owner = $1`, [a])).rows[0].n, 0);
    }
  });

  await run('replays the exact create once and refuses changed receipts or a second create', async (db) => {
    const first = batch(1, [change('accounts', 'wallet', account())]);
    const receipt = { id: first.id, rev: 1 };
    assert.deepEqual(await rpc(db, 'budget_create($1)', [first]), receipt);
    assert.deepEqual(await rpc(db, 'budget_create($1)', [first]), receipt);
    await assert.rejects(rpc(db, 'budget_create($1)', [{ ...first, changes: [change('accounts', 'wallet', account('Renamed'))] }]), { code: '22023' });
    assert.deepEqual(await rpc(db, 'budget_create($1)', [batch(2, [change('accounts', 'wallet2', account())])]), { code: 'exists' });
    assert.equal((await rpc(db, 'budget_pull(0)')).batches.length, 1);
  });

  await run('does not activate invalid or oversize imports', async (db) => {
    for (const changes of [
      [change('accounts', 'wallet', { ...account(), pin: '0000' })],
      [change('transactions', 'tx', { ...payment, date: '2025-02-29' })],
      Array.from({ length: 2001 }, (_, i) => change('accounts', `wallet${i}`, account())),
      [change('accounts', 'wallet', account(), 2)],
    ]) {
      await assert.rejects(rpc(db, 'budget_create($1)', [batch(1, changes)]), { code: '22023' });
      assert.deepEqual(await rpc(db, 'budget_bootstrap()'), { hasWorkspace: false, revision: 0 });
    }
  });

  await run('conflicting payments do not partially save and stale edits cannot resurrect deleted rows', async (db) => {
    await rpc(db, 'budget_create($1)', [batch(1, [change('accounts', 'wallet', account()), change('debts', 'loan', debt(1000))])]);
    const paid = batch(2, [change('debts', 'loan', debt(900), 1), change('transactions', 'pay1', payment)]);
    await rpc(db, 'budget_apply($1)', [paid]);
    assert.deepEqual(await rpc(db, 'budget_apply($1)', [paid]), { id: paid.id, rev: 2 });
    assert.deepEqual(await rpc(db, 'budget_apply($1)', [batch(3, [change('debts', 'loan', debt(900), 1), change('transactions', 'pay2', payment)])]), { code: 'conflict', keys: [{ kind: 'debts', id: 'loan' }] });
    await rpc(db, 'budget_apply($1)', [batch(4, [change('debts', 'loan', null, 2)])]);
    assert.deepEqual(await rpc(db, 'budget_apply($1)', [batch(5, [change('debts', 'loan', debt(900), 2)])]), { code: 'conflict', keys: [{ kind: 'debts', id: 'loan' }] });
    assert.deepEqual(await rpc(db, 'budget_apply($1)', [batch(6, [change('transactions', 'pay3', payment)])]), { code: 'conflict', keys: [{ kind: 'debts', id: 'loan' }] });
    const pulled = (await rpc(db, 'budget_pull(0)')).batches;
    assert.deepEqual(pulled.map(({ rev }) => rev), [1, 2, 3]);
    assert.deepEqual(pulled[1].records.map(({ id }) => id), ['loan', 'pay1']);
  });

  await run('never splits committed pages and excludes revisions after the snapshot', async (db) => {
    await rpc(db, 'budget_create($1)', [batch(1, [change('accounts', 'wallet', account()), change('debts', 'loan', debt(1000))])]);
    for (let n = 2; n <= 51; n++) await rpc(db, 'budget_apply($1)', [batch(n, [change('accounts', 'wallet', account(`Wallet ${n}`), n - 1), change('debts', 'loan', debt(1000 + n), n - 1)])]);
    const first = await rpc(db, 'budget_pull(0)');
    assert.equal(first.batches.length, 50);
    assert.equal(first.batches[49].records.length, 2);
    assert.equal(first.hasMore, true);
    const last = await rpc(db, 'budget_pull(50)');
    assert.equal(last.batches[0].rev, 51);
    assert.equal(last.hasMore, false);
    assert.deepEqual(await rpc(db, 'budget_pull(50, 50)'), { batches: [], hasMore: false });
  });

  await run('a mismatched or removed session cannot read or revive a workspace', async (db) => {
    await rpc(db, 'budget_create($1)', [batch(1, [change('accounts', 'wallet', account())])]);
    await login(db, a, sb);
    await assert.rejects(rpc(db, 'budget_bootstrap()'), { code: '42501' });
    await db.exec(`reset role; delete from auth.users where id = '${a}';`);
    await login(db, a, sa);
    await assert.rejects(rpc(db, 'budget_create($1)', [batch(2, [change('accounts', 'wallet', account())])]), { code: '42501' });
    await db.exec('reset role');
    assert.equal(Number((await db.query('select count(*) from budget_private.workspaces')).rows[0].count), 0);
  });
})().catch((error) => { console.error(error); process.exitCode = 1; });
