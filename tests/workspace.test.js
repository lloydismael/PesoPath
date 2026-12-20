const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function device() {
  const data = new Map();
  const localStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  const context = vm.createContext({ localStorage, structuredClone });
  for (const file of ['store', 'merge', 'workspace']) vm.runInContext(fs.readFileSync(`js/${file}.js`, 'utf8'), context);
  return { data, localStorage, ...vm.runInContext('({Store, Workspace, PesoMerge})', context) };
}

function backend() {
  let row = null;
  return {
    read: async () => structuredClone(row),
    async write(revision, payload) {
      if ((row?.revision || 0) !== revision) return false;
      row = { revision: revision + 1, payload: structuredClone(payload) };
      return true;
    },
  };
}

test('the store cannot open before authentication; legacy import needs explicit consent and stays with its owner', async () => {
  const { Store, Workspace, data } = device();
  assert.throws(() => Store.load());
  const legacy = Store.emptyState({ finished: true });
  legacy.accounts.push({ id: 'a', name: 'Wallet' });
  const appearance = { palette: 'lagoon', accent: 'jade', surfaceStyle: 'solid', reduceMotion: true };
  Object.assign(legacy.settings, { pin: '0000', privacy: true, theme: 'dark', ...appearance });
  const original = JSON.stringify(legacy);
  data.set('pesopath:v1', original);
  const cloud = backend();
  const first = Workspace.open('one', cloud);
  assert.equal((await first.prepare()).localCount, 1);
  assert.equal(data.get('pesopath:v1'), original);
  assert.equal(await cloud.read(), null);
  assert.throws(() => first.confirm('1234'));
  first.confirm('0000');
  await first.sync();
  const saved = await cloud.read();
  assert.equal(saved.payload.accounts[0].name, 'Wallet');
  for (const key of ['pin', 'privacy', 'theme', 'palette', 'accent', 'surfaceStyle', 'reduceMotion']) assert(!Object.hasOwn(saved.payload.settings, key));
  assert.equal(first.load().settings.pin, '0000');
  for (const [key, value] of Object.entries(appearance)) assert.equal(first.load().settings[key], value);
  const second = Workspace.open('two', backend());
  assert.equal(await second.prepare(), null);
  assert.equal(second.load().accounts.length, 0);
  assert.equal(second.load().settings.pin, '');
});

test('deletion protects pending edits even when another tab saves during the request', async () => {
  const { Workspace } = device();
  const a = Workspace.open('one', backend()), b = Workspace.open('two', backend());
  await a.prepare(); await b.prepare();
  assert.throws(() => a.deletionRevision(), /pending/);
  await a.sync();
  const revision = a.deletionRevision();
  const state = a.load();
  state.settings.monthlyIncome = 250;
  a.save(state);
  assert.throws(() => a.removeSynced(revision), /pending/);
  assert.equal(a.load().settings.monthlyIncome, 250);
  await a.sync();
  assert.throws(() => a.removeSynced(revision), /changed/);
  a.removeSynced(a.deletionRevision());
  assert(!a.cached());
  assert(b.cached());
});

test('offline edits survive reload, demo stays separate and writes during upload are retried', async () => {
  const { Workspace, Store } = device();
  const cloud = backend();
  const a = Workspace.open('one', cloud);
  await a.prepare();
  Store.load(a);
  Store.upsert('accounts', { name: 'Cash' });
  const b = Workspace.open('one', cloud);
  assert(b.cached());
  Store.load(b);
  assert.equal(Store.get().accounts[0].name, 'Cash');
  const write = cloud.write;
  cloud.write = async (...args) => {
    cloud.write = write;
    Store.upsert('accounts', { name: 'Bank' });
    return write(...args);
  };
  await b.sync();
  assert.equal((await cloud.read()).payload.accounts.length, 2);
  Store.reset('demo');
  Store.get().settings.privacy = true;
  Store.save();
  await b.sync();
  assert.equal((await cloud.read()).payload.accounts.length, 2);
  Store.load();
  assert.equal(Store.get().settings.privacy, true);
  Store.leaveDemo();
  assert.equal(Store.get().accounts[1].name, 'Bank');
});

test('two devices retry contended writes, preserve offline conflicts, then converge after review', async () => {
  const cloud = backend(), first = device(), second = device();
  const a = first.Workspace.open('one', cloud), b = second.Workspace.open('one', cloud);
  await a.prepare();
  const original = a.load();
  original.accounts.push({ id: 'cash', name: 'Wallet', opening: 100 });
  original.settings.pin = '4321';
  a.save(original);
  await a.sync();
  await b.prepare();
  const left = a.load(), right = b.load();
  left.accounts[0].opening = 101;
  right.accounts[0].opening = 102;
  right.accounts.push({ id: 'new', name: 'Savings' });
  a.save(left); b.save(right);
  await Promise.all([a.sync(), b.sync()]);
  await a.sync();
  const merged = a.load();
  assert.equal(merged.settings.pin, '4321');
  assert.equal(merged.accounts.length, 2);
  assert.equal(merged.reviews.length, 1);
  const review = merged.reviews[0];
  a.save(first.PesoMerge.resolve(merged, review.id, 'local'));
  await a.sync(); await b.sync();
  assert.equal(b.load().reviews.length, 0);
  assert.equal(b.load().accounts[0].opening, review.local);
  assert.equal(b.load().settings.pin, '');
});

test('stale tabs merge independent saves and failed writes leave the outbox retryable', async () => {
  const { Workspace } = device(), cloud = backend();
  const a = Workspace.open('one', cloud), b = Workspace.open('one', cloud);
  await a.prepare();
  const left = a.load(), right = b.load();
  left.settings.monthlyIncome = 500;
  right.settings.name = 'Member';
  a.save(left); b.save(right);
  assert(b.stale());
  const write = cloud.write;
  cloud.write = async () => { throw Error('offline'); };
  await assert.rejects(b.sync(), /offline/);
  cloud.write = write;
  await a.sync();
  const { payload } = await cloud.read();
  assert.equal(payload.settings.monthlyIncome, 500);
  assert.equal(payload.settings.name, 'Member');
});

test('backups omit device settings, preserve the current PIN and reject malformed or demo replacements', async () => {
  const { Workspace, Store, localStorage } = device();
  const a = Workspace.open('one', backend());
  await a.prepare(); Store.load(a);
  Store.get().settings.pin = '1234'; Store.save();
  const backup = Store.backup();
  assert(!('pin' in backup.settings));
  backup.settings.pin = '4321';
  backup.accounts.push({ id: 'one', name: 'Savings' });
  Store.restore(backup);
  assert.equal(Store.get().settings.pin, '1234');
  assert.throws(() => Store.restore({ ...backup, accounts: [null] }));
  assert.throws(() => Store.restore({ ...backup, transactions: [{ id: 'bad' }] }));
  assert.throws(() => Store.restore({ ...backup, settings: { onboard: { demo: true } } }));
  localStorage.setItem = () => { throw Error('quota'); };
  assert.throws(() => Store.restore({ ...backup, accounts: [] }), /quota/);
  assert.equal(Store.get().accounts.length, 1);
  assert.equal(a.load().accounts.length, 1);
});
