/* PesoPath — pure reconciliation of plain Store v1 snapshots. */
const PesoMerge = (() => {
  const lists = ['categories', 'accounts', 'debts', 'installments', 'goals', 'bills', 'wishlist', 'transactions'];
  const clone = value => JSON.parse(JSON.stringify(value));
  const byId = rows => new Map((rows || []).map(row => [row.id, row]));
  const normalize = text => (text || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const get = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;

  // JSONB may return the same object with its keys in a different order.
  function equal(a, b) {
    if (a === b) return true;
    if (!(object(a) && object(b)) && !(Array.isArray(a) && Array.isArray(b))) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => equal(a[key], get(b, key)));
  }

  // Independently seeded workspaces have random IDs even for the built-in categories.
  function alignCategories(local, remote) {
    const cloud = byId(remote.categories), used = new Set(local.categories.map(c => c.id));
    const names = new Map(remote.categories.map(c => [normalize(c.name), c.id]));
    const aliases = new Map();
    for (const category of local.categories) {
      const id = names.get(normalize(category.name));
      if (!id || cloud.has(category.id) || used.has(id)) continue;
      used.add(id);
      aliases.set(category.id, id);
      category.id = id;
      category.name = cloud.get(id).name;
    }
    for (const item of [...local.transactions, ...local.bills]) {
      if (aliases.has(item.categoryId)) item.categoryId = aliases.get(item.categoryId);
    }
    local.budgets = Object.fromEntries(Object.entries(local.budgets).map(([id, value]) => [aliases.get(id) || id, value]));
  }

  function describe(value) {
    if (value === undefined) return 'Deleted';
    if (object(value)) return [value.date, value.name || value.note, value.amount ?? value.balance].filter(v => v != null).join(' · ') || JSON.stringify(value);
    return JSON.stringify(value);
  }

  function combine(base, local, remote, path, reviews) {
    if (equal(local, remote) || equal(remote, base)) return local;
    if (equal(local, base)) return remote;
    if (object(local) && object(remote)) {
      const keys = new Set([...Object.keys(remote), ...Object.keys(local)]);
      return Object.fromEntries([...keys].map(key => [key, combine(get(base, key), get(local, key), get(remote, key), [...path, key], reviews)]));
    }
    reviews.push({ id: JSON.stringify(path), path, local, remote,
      title: `Different changes: ${path.join(' / ')}`,
      localLabel: describe(local), remoteLabel: describe(remote),
      localAction: local === undefined ? 'Delete' : 'Keep first change',
      remoteAction: remote === undefined ? 'Delete' : 'Keep second change' });
    return remote === undefined ? local : remote;
  }

  // Only pair payments independently added on opposite sides, at most once each.
  function duplicates(base, local, remote, reviews) {
    const original = byId(base?.transactions), left = byId(local.transactions), right = byId(remote.transactions);
    const signature = t => JSON.stringify([t.type, t.date, t.amount, t.accountId, t.toAccountId || null, t.categoryId || null, normalize(t.note)]);
    const candidates = new Map(), pending = new Set();
    for (const t of right.values()) {
      if (original.has(t.id) || left.has(t.id)) continue;
      const key = signature(t);
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(t);
    }
    for (const t of left.values()) {
      if (original.has(t.id) || right.has(t.id)) continue;
      const match = candidates.get(signature(t))?.pop();
      if (!match) continue;
      pending.add(t.id);
      reviews.push({ id: JSON.stringify(['duplicate', t.id, match.id]), path: ['transactions', t.id], local: t,
        title: 'Possible duplicate payment', localLabel: describe(t), remoteLabel: describe(match),
        localAction: 'Keep both', remoteAction: 'Keep only the second payment' });
    }
    return pending;
  }

  function resolve(state, id, side) {
    const next = clone(state);
    const review = next.reviews.find(r => r.id === id);
    if (!review || !['local', 'remote'].includes(side)) throw new Error('Unknown review choice');
    const [collection, key, ...fields] = review.path;
    const value = review[side];
    if (lists.includes(collection)) {
      const rows = next[collection], index = rows.findIndex(row => row.id === key);
      if (!fields.length) {
        if (index >= 0) rows.splice(index, 1);
        if (value !== undefined && value.id === key) rows.splice(index < 0 ? rows.length : index, 0, value);
      } else apply(rows[index], fields, value);
    } else if (collection === 'settings' || collection === 'budgets') {
      apply(next[collection], [key, ...fields], value);
    } else throw new Error('Invalid review');
    next.reviews = next.reviews.filter(r => r.id !== id);
    return next;
  }

  function apply(target, path, value) {
    const key = path.pop();
    for (const field of path) target = get(target, field);
    if (!object(target) || !key || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Invalid review field');
    if (value === undefined) delete target[key];
    else target[key] = value;
  }

  function merge(base, local, remote) {
    if (!base) {
      local = clone(local);
      alignCategories(local, remote);
    }
    const previous = byId(base?.reviews), leftReviews = byId(local.reviews), rightReviews = byId(remote.reviews);
    const reviews = [...new Map([...leftReviews, ...rightReviews]).values()].filter(r =>
      !previous.has(r.id) || (leftReviews.has(r.id) && rightReviews.has(r.id)));
    const state = { version: 1, reviews };
    const pending = duplicates(base, local, remote, reviews);
    for (const key of ['settings', 'budgets']) state[key] = combine(base?.[key], local[key], remote[key], [key], reviews);
    for (const key of lists) {
      const original = byId(base?.[key]), left = byId(local[key]), right = byId(remote[key]);
      const ids = new Set([...right.keys(), ...left.keys()]);
      if (key === 'transactions') for (const id of pending) ids.delete(id);
      state[key] = [...ids].map(id => combine(original.get(id), left.get(id), right.get(id), [key, id], reviews)).filter(Boolean);
    }
    return clone(state);
  }

  return { merge, resolve, equal };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PesoMerge;
