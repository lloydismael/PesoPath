const assert = require('node:assert/strict');
const test = require('node:test');
const { merge, resolve } = require('../js/merge.js');

function store(overrides = {}) {
  return {
    version: 1, settings: { monthlyIncome: 2000, paydays: [15, 30] },
    accounts: [{ id: 'cash', name: 'Cash', type: 'cash', opening: 500 }],
    categories: [{ id: 'food', name: 'Food', group: 'needs' }],
    transactions: [], debts: [], installments: [], goals: [], bills: [],
    budgets: { food: 150 }, wishlist: [], ...overrides,
  };
}

function tx(id, changes = {}) {
  return { id, type: 'expense', amount: 35, date: '2026-12-15', accountId: 'cash',
    toAccountId: null, categoryId: 'food', note: 'Lunch', ...changes };
}

test('first merge unifies category IDs across transactions, bills and budgets without changing inputs', () => {
  const local = store({ categories: [{ id: 'legacy', name: 'Food', group: 'needs' }],
    transactions: [tx('meal', { categoryId: 'legacy' })], budgets: { legacy: 120 },
    bills: [{ id: 'bill', name: 'Meals', categoryId: 'legacy', accountId: 'cash', paid: {} }] });
  const remote = store({ budgets: {}, wishlist: [{ id: 'gift', name: 'Shoes' }] });
  const before = structuredClone([local, remote]);
  const result = merge(null, local, remote);
  assert.deepEqual(result.categories, remote.categories);
  assert.equal(result.transactions[0].categoryId, 'food');
  assert.equal(result.bills[0].categoryId, 'food');
  assert.deepEqual(result.budgets, { food: 120 });
  assert.deepEqual(result.reviews, []);
  result.bills[0].paid.december = true;
  result.wishlist[0].name = 'Boots';
  assert.deepEqual([local, remote], before);
});

test('independently added matching payments count once pending review and can be kept separately', () => {
  const a = store({ transactions: [tx('device', { note: ' lunch ' })] });
  const b = store({ transactions: [tx('other'), tx('bus', { amount: 10 })] });
  const combined = merge(null, a, b);
  assert.equal(combined.transactions.length, 2);
  assert.equal(combined.reviews.length, 1);
  const id = combined.reviews[0].id;
  const both = resolve(combined, id, 'local');
  assert.equal(both.transactions.length, 3);
  assert.deepEqual(both.reviews, []);
  assert.deepEqual(resolve(combined, id, 'remote').transactions, b.transactions);
  assert.equal(merge(combined, both, combined).reviews.length, 0);
  assert.equal(combined.reviews.length, 1);
});

test('conflicting field edits keep both options across sync and preserve unrelated updates', () => {
  const base = store({ transactions: [tx('meal')] });
  const left = store({ transactions: [tx('meal', { amount: 55 })] });
  const right = store({ transactions: [tx('meal', { amount: 60, note: 'Dinner' })] });
  const combined = merge(base, left, right);
  const roundTrip = merge(base, base, JSON.parse(JSON.stringify(combined)));
  assert.equal(roundTrip.reviews.length, 1);
  const id = roundTrip.reviews[0].id;
  assert.deepEqual(resolve(roundTrip, id, 'local').transactions, [tx('meal', { amount: 55, note: 'Dinner' })]);
  assert.deepEqual(resolve(roundTrip, id, 'remote').transactions, right.transactions);
});

test('deletion versus edit is reversible, including a deleted budget', () => {
  const combined = merge(store({ transactions: [tx('a')] }), store({ budgets: {} }),
    store({ transactions: [tx('a', { amount: 99 })], budgets: { food: 90 } }));
  assert.equal(combined.reviews.length, 2);
  const choose = side => combined.reviews.reduce((s, r) => resolve(s, r.id, side), combined);
  assert.deepEqual(choose('local').transactions, []);
  assert.deepEqual(choose('local').budgets, {});
  assert.equal(choose('remote').transactions[0].amount, 99);
  assert.equal(choose('remote').budgets.food, 90);
});

test('three-way merge combines independent edits, additions, and deletions by ID and key', () => {
  const base = store({ transactions: [tx('a'), tx('b')], goals: [{ id: 'g', name: 'Trip', saved: 20 }],
    bills: [{ id: 'b', paid: {} }], wishlist: [{ id: 'w' }] });
  const local = structuredClone(base), remote = structuredClone(base);
  local.transactions.shift();
  local.goals[0].name = 'Travel';
  local.settings.paydays[0] = 10;
  local.bills[0].paid['2026-10'] = true;
  local.budgets = {};
  local.installments.push({ id: 'phone', accountId: 'cash' });
  remote.transactions[1].amount = 50;
  remote.settings.monthlyIncome = 3000;
  remote.goals[0].saved = 70;
  remote.bills[0].paid['2026-11'] = true;
  remote.debts.push({ id: 'card', balance: 20 });
  remote.wishlist = [];
  const result = merge(base, local, remote);
  assert.deepEqual(result.transactions, [tx('b', { amount: 50 })]);
  assert.deepEqual(result.goals, [{ id: 'g', name: 'Travel', saved: 70 }]);
  assert.deepEqual(result.bills[0].paid, { '2026-10': true, '2026-11': true });
  assert.deepEqual(result.settings, { monthlyIncome: 3000, paydays: [10, 30] });
  assert.deepEqual(result.installments, local.installments);
  assert.deepEqual(result.debts, remote.debts);
  assert.deepEqual(result.budgets, {});
  assert.deepEqual(result.wishlist, []);
  assert.deepEqual(result.reviews, []);
});
