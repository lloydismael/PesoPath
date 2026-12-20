/* One durable outbox per account. The last acknowledged snapshot is the merge base. */
const Workspace = (() => {
  const legacyKey = 'pesopath:v1';
  const collections = ['accounts', 'transactions', 'debts', 'installments', 'goals', 'bills', 'wishlist'];
  const count = s => s ? collections.reduce((n, key) => n + s[key].length, Object.keys(s.budgets).length) : 0;
  const clone = value => JSON.parse(JSON.stringify(value));
  const same = PesoMerge.equal;
  const deviceKeys = ['pin', 'privacy', 'theme', 'palette', 'accent', 'surfaceStyle', 'reduceMotion'];
  function deviceSettings({ settings }) {
    return Object.fromEntries(deviceKeys.map(key => [key, settings[key]]));
  }
  function payload(state) {
    const copy = clone(state);
    for (const key of deviceKeys) delete copy.settings[key];
    return copy;
  }
  function validate(state) {
    const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const validId = id => typeof id === 'string' && /^[\w-]+$/.test(id) && !Object.hasOwn(Object.prototype, id);
    const validList = list => Array.isArray(list) && list.every(item => record(item) && validId(item.id)) &&
      new Set(list.map(item => item.id)).size === list.length;
    if (state?.version !== 1 || !record(state.settings) || !record(state.budgets) ||
        !Object.entries(state.budgets).every(([key, amount]) => validId(key) && Number.isFinite(amount)) ||
        ![...collections, 'categories'].every(k => validList(state[k])) ||
        !state.categories.every(c => typeof c.name === 'string') ||
        !state.transactions.every(t => ['income', 'expense', 'transfer'].includes(t.type) && Number.isFinite(t.amount) &&
          typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date) && (t.note == null || typeof t.note === 'string')) ||
        (state.settings.onboard != null && !record(state.settings.onboard)) ||
        ['paydays', 'customOrder'].some(k => state.settings[k] != null && !Array.isArray(state.settings[k])) ||
        (state.reviews != null && (!Array.isArray(state.reviews) || state.reviews.some(r =>
          !record(r) || typeof r.id !== 'string' || !Array.isArray(r.path) || !r.path.every(validId) ||
          (r.path[0] === 'settings' && deviceKeys.includes(r.path[1])))))) throw new Error('Unsupported workspace');
    return state;
  }

  function open(owner, cloud, changed = () => {}) {
    const key = `pesopath:workspace:${owner}`;
    const read = () => JSON.parse(localStorage.getItem(key));
    const store = entry => localStorage.setItem(key, JSON.stringify(entry));
    let pending, presented;
    function initialize(row, legacy) {
      const base = row ? payload(Store.migrate(validate(row.payload))) : null;
      const demo = legacy?.settings.onboard.demo ? legacy : null;
      const incoming = !demo && legacy ? payload(legacy) : null;
      const state = base && incoming ? PesoMerge.merge(null, incoming, base) : (incoming || clone(base) || Store.emptyState({ welcome: true }));
      if (legacy) Object.assign(state.settings, deviceSettings(legacy));
      store({ state: Store.migrate(state), demo, base, revision: row?.revision || 0 });
    }
    async function prepare() {
      if (read()) return null;
      const row = await cloud.read(0);
      if (read()) return null;
      const raw = localStorage.getItem(legacyKey);
      if (raw) {
        const legacy = validate(Store.migrate(JSON.parse(raw)));
        pending = { raw, row, legacy };
        return { localCount: count(legacy), remoteCount: count(row?.payload), pinRequired: !!legacy.settings.pin,
          message: legacy.settings.onboard.demo ? 'Demo records will remain on this device only.' : '' };
      }
      initialize(row);
      return null;
    }
    function confirm(pin) {
      if (!pending || localStorage.getItem(legacyKey) !== pending.raw || read()) throw new Error('Import changed');
      if (pending.legacy.settings.pin && pending.legacy.settings.pin !== pin) throw new Error('Incorrect PIN');
      initialize(pending.row, pending.legacy);
      // Remove the unscoped copy only after the account copy is durable, even if the network fails next.
      localStorage.removeItem(legacyKey);
      pending = null;
    }
    function load() {
      const entry = read();
      presented = payload(entry.state);
      return entry.demo || entry.state;
    }
    function save(state) {
      const entry = read();
      if (state.settings.onboard.demo) {
        entry.demo = state;
        Object.assign(entry.state.settings, deviceSettings(state));
      } else {
        const current = payload(entry.state);
        const local = payload(validate(state));
        const next = same(current, presented) ? local : PesoMerge.merge(presented, local, current);
        entry.state = { ...next, settings: { ...next.settings, ...deviceSettings(state) } };
        entry.demo = null;
      }
      store(entry);
      if (!entry.demo) presented = payload(state);
      changed();
    }
    function leaveDemo() {
      const entry = read();
      entry.demo = null;
      store(entry);
      changed();
    }
    async function sync() {
      for (let attempt = 0; attempt < 5; attempt++) {
        const revision = read().revision;
        const row = await cloud.read(revision);
        const entry = read();
        if (entry.revision !== revision) continue;
        let local = payload(entry.state);
        if (row && row.revision > revision) {
          const remote = payload(Store.migrate(validate(row.payload)));
          const merged = same(local, entry.base) ? clone(remote) : PesoMerge.merge(entry.base, local, remote);
          Object.assign(merged.settings, deviceSettings(entry.state));
          entry.state = Store.migrate(merged);
          entry.base = remote;
          entry.revision = row.revision;
          store(entry);
          local = payload(entry.state);
        }
        if (same(local, entry.base)) return;
        if (!await cloud.write(entry.revision, local)) continue;
        // A save can happen while the request is in flight. Acknowledge only what we sent.
        const latest = read();
        if (latest.revision !== entry.revision) continue;
        latest.base = local;
        latest.revision++;
        store(latest);
        if (same(payload(latest.state), local)) return;
      }
      throw new Error('Sync pending');
    }
    function deletionRevision() {
      const entry = read();
      if (!entry?.revision || entry.state.reviews?.length || !same(payload(entry.state), entry.base)) {
        throw new Error('Sync pending');
      }
      return entry.revision;
    }
    function removeSynced(revision) {
      if (deletionRevision() !== revision) throw new Error('Workspace changed');
      localStorage.removeItem(key);
    }
    return { key, prepare, confirm, load, save, leaveDemo, sync, deletionRevision, removeSynced, cached: () => !!read(),
      stale: () => { const entry = read(); return !entry.demo && !same(presented, payload(entry.state)); } };
  }
  return { open, validate, payload, deviceSettings };
})();
