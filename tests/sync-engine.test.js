const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSyncEngine } = require('../js/sync-engine.js');

const owner = 'owner1', epoch = 'lease1';
const record = (id, data) => ({ kind: 'budgets', id, data });
const v = (id, data, rev) => ({ ...record(id, data), rev });
const price = (journal, id) => journal.records.find((row) => row.id === id)?.data;

function fixture() {
  let journal = { cursor: 1, remote: [v('food', 100, 1), v('rent', 150, 1)], records: [record('food', 100), record('rent', 150)], pending: [], accepted: [], conflict: null };
  let lease = epoch;
  const cache = {
    read: async () => structuredClone(journal),
    async commit(user, token, apply) {
      assert.equal(user, owner);
      if (token !== lease) throw Object.assign(new Error(), { code: 'workspace' });
      const draft = structuredClone(journal);
      apply(draft);
      journal = draft;
      return structuredClone(journal);
    },
  };
  const history = [{ rev: 1, records: journal.remote }];
  const latest = (id) => history.flatMap(({ records }) => records).filter((row) => row.id === id).at(-1);
  const receipts = new Map();
  let fail = '', afterApply;
  const requests = [];
  const transport = {
    async bootstrap() { return { hasWorkspace: true, revision: history.length }; },
    async apply(batch) {
      requests.push(structuredClone(batch));
      if (fail === 'network') throw Object.assign(new Error(), { code: 'network' });
      if (receipts.has(batch.id)) return receipts.get(batch.id);
      const stale = batch.changes.find((row) => (latest(row.id)?.rev ?? 0) !== row.expectedRev);
      if (stale) return { code: 'conflict', keys: [{ kind: stale.kind, id: stale.id }] };
      const rev = history.length + 1;
      history.push({ rev, records: batch.changes.map(({ expectedRev, ...row }) => ({ ...row, rev })) });
      const ack = { id: batch.id, rev };
      receipts.set(batch.id, ack);
      afterApply?.();
      if (fail === 'drop') throw Object.assign(new Error(), { code: 'network' });
      return ack;
    },
    async pull(after, through = history.length) {
      if (fail === 'network') throw Object.assign(new Error(), { code: 'network' });
      return { batches: history.slice(after, through), hasMore: false };
    },
  };
  let id = 0;
  const start = () => createSyncEngine({ cache, transport, owner, epoch, clock: () => 1234, makeId: () => `b${++id}` });
  return { start, cache, requests, fail: (value) => { fail = value; }, onApply: (fn) => { afterApply = fn; }, invalidate: () => { lease = 'changed'; }, remote(id, amount) { const rev = history.length + 1; history.push({ rev, records: [v(id, amount, rev)] }); } };
}

test('independent edits converge without discarding offline data', async () => {
  const f = fixture(), e = f.start();
  await e.enqueue([record('food', 100)], [record('food', 105)]);
  f.remote('rent', 175);
  await e.syncOnce();
  const journal = await f.cache.read();
  assert.equal(price(journal, 'food'), 105);
  assert.equal(price(journal, 'rent'), 175);
  assert.equal(journal.pending.length, 0);
  assert.equal(journal.cursor, 3);
});

test('subsequent offline edits use a predecessor acknowledgement, not another device’s revision', async () => {
  const f = fixture(), e = f.start();
  await e.enqueue([record('food', 100)], [record('food', 105)]);
  await e.enqueue([record('food', 105)], [record('food', 110)]);
  f.onApply(() => { f.onApply(null); f.remote('food', 112); });
  await e.syncOnce();
  assert.equal(f.requests[1].changes[0].expectedRev, 2);
  const journal = await f.cache.read();
  assert.equal(price(journal, 'food'), 110);
  assert.equal(journal.pending.length, 1);
  assert(journal.conflict);
});

test('restarts after a lost acknowledgement and resends the identical batch', async () => {
  const f = fixture(), e = f.start();
  await e.enqueue([record('food', 100)], [record('food', 125)]);
  f.fail('drop');
  await assert.rejects(e.syncOnce(), { code: 'network' });
  assert.equal(price(await f.cache.read(), 'food'), 125);
  f.fail('');
  await f.start().syncOnce();
  assert.deepEqual(f.requests[0], f.requests[1]);
  assert.equal((await f.cache.read()).cursor, 2);
});

test('remote deletion conflicts keep the local edit until a successful explicit reset', async () => {
  const f = fixture(), e = f.start();
  await e.enqueue([record('food', 100)], [record('food', 200)]);
  f.remote('food', null);
  await e.syncOnce();
  f.fail('network');
  await assert.rejects(e.useCloud(), { code: 'network' });
  assert.equal(price(await f.cache.read(), 'food'), 200);
  f.fail('');
  await e.useCloud();
  const journal = await f.cache.read();
  assert.equal(price(journal, 'food'), undefined);
  assert.equal(journal.pending.length, 0);
  assert.equal(journal.conflict, null);
});

test('opening an already linked workspace retains the other view’s pending edits', async () => {
  const f = fixture();
  await f.start().useCloud();
  await f.start().enqueue([record('food', 100)], [record('food', 125)]);
  const opened = await f.start().openCloud();
  assert.equal(price(opened, 'food'), 125);
  assert.equal(opened.pending.length, 1);
});

test('a stale draft cannot overwrite a newer local edit', async () => {
  const f = fixture(), e = f.start();
  await e.enqueue([record('food', 100)], [record('food', 125)]);
  await assert.rejects(e.enqueue([record('food', 100)], [record('food', 135)]), { code: 'stale' });
  assert.equal(price(await f.cache.read(), 'food'), 125);
});

test('invalidating a workspace while a request is in flight prevents a late commit', async () => {
  const f = fixture(), e = f.start();
  await e.enqueue([record('food', 100)], [record('food', 125)]);
  f.onApply(f.invalidate);
  await assert.rejects(e.syncOnce(), { code: 'workspace' });
  assert.equal((await f.cache.read()).pending.length, 1);
  assert.equal((await f.cache.read()).cursor, 1);
});
