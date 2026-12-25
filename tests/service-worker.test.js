const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

async function main() {
  const handlers = {};
  const deleted = [], stored = [];
  let network;
  const current = {
    put: async (...entry) => { stored.push(entry); },
    match: async (key) => typeof key === 'string' ? (key.endsWith('/index.html') ? 'current shell' : undefined) : 'current asset',
  };
  const context = {
    self: {
      addEventListener: (name, handler) => { handlers[name] = handler; },
      clients: { claim: async () => {} },
      location: { origin: 'https://example.test', href: 'https://example.test/sw.js' },
    },
    caches: {
      keys: async () => ['pesopath-1.2.7', 'pesopath-1.3.1', 'another-app-cache'],
      delete: async (key) => { deleted.push(key); },
      open: async (key) => { assert.strictEqual(key, 'pesopath-1.3.1'); return current; },
      match: async () => 'unrelated stale response',
    },
    fetch: async () => { if (!network) throw new Error('offline'); return network; },
    URL,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('sw.js', 'utf8'), context);
  let completed;
  handlers.activate({ waitUntil: (promise) => { completed = promise; } });
  await completed;
  assert.deepStrictEqual(deleted, ['pesopath-1.2.7'], 'activation must preserve the current cache and other applications\' caches');

  const fetchRequest = async (request) => {
    let response;
    handlers.fetch({ request, respondWith: (promise) => { response = promise; } });
    return response;
  };
  assert.strictEqual(await fetchRequest({ method: 'GET', mode: 'no-cors', url: 'https://example.test/js/ui.js?v=1.3.1' }), 'current asset', 'assets must come from the current app cache');
  assert.strictEqual(await fetchRequest({ method: 'GET', mode: 'navigate', url: 'https://example.test/' }), 'current shell', 'offline navigation must use the current app shell');
  assert.strictEqual(await fetchRequest({ method: 'GET', mode: 'navigate', url: 'https://example.test/index.html#/settings' }), 'current shell', 'offline hash routes must also use the current app shell');
  for (const url of ['https://example.test/downloads/PesoPath.apk', 'https://example.test/app/downloads/PesoPath-unsigned.ipa?v=1']) {
    assert.strictEqual(await fetchRequest({ method: 'GET', mode: 'navigate', url }), undefined, 'mobile packages must bypass the service worker');
  }

  for (const [url, mode, headers] of [
    ['https://example.test/auth/callback.html?code=synthetic', 'navigate'],
    ['https://example.test/auth/callback.html', 'navigate'],
    ['https://project.supabase.co/rest/v1/peso_workspaces', 'cors'],
    ['https://example.test/?error=cancelled', 'navigate'],
    ['https://example.test/profile', 'navigate'],
    ['https://example.test/?code=synthetic', 'navigate'],
    ['https://example.test/index.html?error_description=cancelled', 'navigate'],
    ['https://example.test/private/records', 'cors'],
    ['https://example.test/js/ui.js?v=1.3.1', 'cors', new Headers({ Authorization: 'test' })],
    ['https://example.test/js/ui.js?access_token=synthetic', 'cors'],
  ]) {
    assert.strictEqual(await fetchRequest({ method: 'GET', mode, url, headers }), undefined, 'auth and non-shell responses must bypass the worker');
  }

  network = { ok: true, clone() { return this; } };
  assert.equal(await fetchRequest({ method: 'GET', mode: 'navigate', url: 'https://example.test/' }), network);
  assert.deepEqual(stored, [], 'even eligible navigations must not persist the network response');

  const html = fs.readFileSync('index.html', 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="((?:css|js)\/[^\"]+)"/g)].map((match) => match[1]);
  const shell = vm.runInContext('SHELL', context);
  assert(assets.length > 0, 'application assets must be present');
  for (const asset of assets) {
    assert.match(asset, /\?v=1\.3\.1$/, `${asset} must bypass the previous version's cache`);
    assert(shell.includes(`./${asset}`), `${asset} must be precached for offline use`);
  }
  console.log('Service worker cache test passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
