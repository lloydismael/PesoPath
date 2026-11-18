const assert = require('node:assert/strict');
const { test } = require('node:test');
const { makeSyncTransport } = require('../js/sync-transport.js');

const batch = { id: '15510f54-5134-49a9-894c-e725a977a49c', changes: [{ kind: 'budgets', id: 'cat1', data: 500, expectedRev: 0 }] };

test('preserves the first-create receipt and sends an exact cursor range on pull', async () => {
  const transport = makeSyncTransport({ rpc: async (name, args) => {
    if (name === 'budget_create') {
      assert.deepEqual(args, { p_batch: batch });
      return { data: { id: batch.id, rev: 1 }, error: null };
    }
    assert.equal(name, 'budget_pull');
    assert.deepEqual(args, { p_after: 0, p_through: 1 });
    return { data: { batches: [{ rev: 1, records: [{ kind: 'budgets', id: 'cat1', data: 500, rev: 1 }] }], hasMore: false }, error: null };
  } });
  assert.deepEqual(await transport.create(batch), { id: batch.id, rev: 1 });
  assert.equal((await transport.pull(0, 1)).batches[0].records[0].data, 500);
});

test('distinguishes first-creation races and conflicting edits from transport failure', async () => {
  const transport = makeSyncTransport({ rpc: async (name) => ({ data: name === 'budget_create' ? { code: 'exists' } : { code: 'conflict', keys: [{ kind: 'budgets', id: 'cat1' }] }, error: null }) });
  assert.deepEqual(await transport.create(batch), { code: 'exists' });
  assert.deepEqual(await transport.apply(batch), { code: 'conflict', keys: [{ kind: 'budgets', id: 'cat1' }] });
});

test('classifies unavailable transport, auth denial, invalid batches and malformed response', async () => {
  for (const [failure, code] of [[{ status: 0, error: {} }, 'network'], [{ status: 403, error: { code: '42501' } }, 'auth'], [{ status: 400, error: { code: '22023' } }, 'validation'], [{ status: 200, data: { id: 'wrong', rev: 1 } }, 'protocol']]) {
    const transport = makeSyncTransport({ rpc: async () => failure });
    await assert.rejects(transport.apply(batch), { code });
  }
});

test('rejects a pulled page that skips a commit or mixes record revisions', async () => {
  for (const page of [
    { batches: [{ rev: 2, records: [{ kind: 'budgets', id: 'cat1', data: 500, rev: 2 }] }], hasMore: false },
    { batches: [{ rev: 1, records: [{ kind: 'budgets', id: 'cat1', data: 500, rev: 2 }] }], hasMore: false },
  ]) {
    const transport = makeSyncTransport({ rpc: async () => ({ data: page, error: null }) });
    await assert.rejects(transport.pull(0), { code: 'protocol' });
  }
});
