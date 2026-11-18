const assert = require('node:assert/strict');
const { test } = require('node:test');
const { projectBudget, composeBudget, validateWireRecords, exportBudget, diffBudget } = require('../js/sync-data.js');
const Installments = require('../js/installments.js');

const localBudget = () => ({
  version: 1,
  settings: { name: 'Local greeting', currency: '₱', monthlyIncome: 45000, paydays: [15, 30], strategy: 'custom', customOrder: [], extra: 1000, starterEF: 20000, rollover: true, theme: 'dark', palette: 'orchid', accent: 'iris', surfaceStyle: 'glass', reduceMotion: true, pin: '2468', privacy: true, onboard: { demo: false, finished: true }, access_token: 'local-only' },
  accounts: [{ id: 'bank_1', type: 'bank', name: 'Savings', opening: 5000, unknownSecret: 'omit' }],
  categories: [{ id: 'install', name: 'Installments', group: 'savings', color: '#F43F5E', icon: '📦' }],
  transactions: [{ id: 'pmt-1', type: 'expense', date: '2024-02-29', amount: 2000.25, accountId: 'bank_1', categoryId: 'install', toAccountId: null, installmentId: 'plan1', instTerms: 1, note: '1 of 3' }],
  installments: [{ id: 'plan1', name: 'Phone', icon: '📱', provider: '', principal: 6000, monthly: 2000.25, terms: 3, paidTerms: 1, dueDay: 29, start: '2024-02', accountId: 'bank_1' }],
  bills: [{ id: 'net', name: 'Internet', amount: 999, dueDay: 5, accountId: 'bank_1', categoryId: null, subscription: false, paid: { '2024-02': true } }],
  budgets: { install: 4500 }, goals: [], debts: [], wishlist: [],
});

test('projects financial settings and strips unknown fields and device secrets', () => {
  const records = projectBudget(localBudget());
  assert.deepEqual(records.filter(({ kind }) => kind === 'settings').map(({ id }) => id).sort(), ['currency', 'customOrder', 'extra', 'monthlyIncome', 'paydays', 'rollover', 'starterEF', 'strategy']);
  assert.deepEqual(records.find(({ kind }) => kind === 'accounts'), { kind: 'accounts', id: 'bank_1', data: { name: 'Savings', type: 'bank', opening: 5000 } });
});

test('round-trips a linked payment, installment math, category budget and bill history', () => {
  const receivingDevice = localBudget();
  Object.assign(receivingDevice.settings, { theme: 'light', pin: '3690', privacy: false });
  const copy = composeBudget(receivingDevice, projectBudget(localBudget()));
  assert.equal(copy.transactions[0].installmentId, 'plan1');
  assert.equal(copy.transactions[0].amount, 2000.25);
  assert.equal(copy.transactions[0].note, '1 of 3');
  assert.equal(Installments.stats(copy.installments[0]).remaining, 4000.5);
  assert.deepEqual(copy.budgets, { install: 4500 });
  assert.equal(copy.bills[0].paid['2024-02'], true);
  assert.equal(copy.settings.theme, 'light');
  assert.equal(copy.settings.pin, '3690');
  assert.equal(copy.settings.privacy, false);
});

test('rejects invalid legacy dates, amounts and duplicate IDs without changing local data', () => {
  const cases = [
    (s) => { s.transactions[0].date = '2025-02-29'; },
    (s) => { s.transactions[0].amount = Infinity; },
    (s) => { s.transactions.push({ ...s.transactions[0] }); },
    (s) => { s.transactions[0].id = 'constructor'; },
    (s) => { s.transactions[0].type = 'transfer'; s.transactions[0].toAccountId = 'bank_1'; },
  ];
  for (const change of cases) {
    const guest = localBudget();
    change(guest);
    const before = structuredClone(guest);
    assert.throws(() => projectBudget(guest), { code: 'validation' });
    assert.deepEqual(guest, before);
  }
});

test('rejects demo projection and does not accept unexpected wire fields from the cloud', () => {
  const demo = localBudget();
  demo.settings.onboard.demo = true;
  assert.throws(() => projectBudget(demo), { code: 'validation' });
  assert.throws(() => validateWireRecords([{ kind: 'accounts', id: 'a', data: { name: 'Bank', type: 'bank', opening: 0, pin: '2468' } }]), { code: 'validation' });
  assert.throws(() => validateWireRecords([{ kind: 'settings', id: 'pin', data: '2468' }]), { code: 'validation' });
});

test('exports a v1 cloud budget without device secrets and does not mutate the workspace', () => {
  const source = localBudget();
  const exported = JSON.parse(JSON.stringify(exportBudget(source)));
  assert.equal(exported.version, 1);
  assert.equal(exported.settings.pin, undefined);
  assert.equal(exported.settings.access_token, undefined);
  assert.equal(exported.transactions[0].instTerms, 1);
  assert.equal(source.settings.pin, '2468');
});

test('diff ignores property order and appearance changes and reports deletions explicitly', () => {
  const before = projectBudget(localBudget());
  const after = localBudget();
  after.settings.palette = 'classic';
  after.bills[0].paid = { '2024-02': true };
  delete after.budgets.install;
  assert.deepEqual(diffBudget(before, projectBudget(after)), [{ kind: 'budgets', id: 'install', data: null }]);
});
