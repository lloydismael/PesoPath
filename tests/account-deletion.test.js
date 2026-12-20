const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const supabase = require('@supabase/supabase-js');

async function app({ mismatch = false, changed = false } = {}) {
  const user = { id: 'one', email: 'member@example.test' };
  const session = { user, access_token: 'first', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600 };
  const data = new Map([['peso-auth:https://project.invalid', JSON.stringify(session)]]);
  const storage = {
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key),
  };
  const state = { data, requests: [] };
  const fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/token')) return Response.json({ ...session, expires_in: 3600, access_token: 'fresh' });
    if (path.endsWith('/user')) return Response.json(mismatch && new Headers(options.headers).get('Authorization') === 'Bearer fresh' ? { id: 'two' } : user);
    if (path.endsWith('/peso_workspaces')) return Response.json(options.method === 'POST' ? [{ revision: 1 }] : []);
    if (path.endsWith('/rpc/peso_delete_account')) {
      state.requests.push([new Headers(options.headers).get('Authorization'), JSON.parse(options.body)]);
      return Response.json(!changed);
    }
    if (path.endsWith('/logout')) return Response.json({});
    throw Error('Unexpected request: ' + path);
  };
  const context = vm.createContext({ localStorage: storage, structuredClone,
    PesoConfig: { url: 'https://project.invalid', publishableKey: 'fake', configured: true },
    supabase: { createClient: (url, key, opts) => supabase.createClient(url, key, { ...opts, global: { fetch } }) },
    NativeAuth: { listen: async cb => { state.callback = cb; }, isNative: true, redirect: 'ph.pesopath.app://auth/callback', open: url => { state.url = url; } },
    window: { addEventListener() {} }, document: { getElementById: () => ({ replaceChildren() {} }), addEventListener() {}, body: { dataset: {} } },
    AccountView: { show: (step, options) => { state.step = step; state.action = options.onAction; } },
    startPesoPath() { context.window.PesoPath = true; }, UI: { isModalOpen: () => false }, crypto: globalThis.crypto,
    location: { reload: () => { state.reloaded = true; } }, navigator: { onLine: true }, URL, URLSearchParams, setInterval() {}, clearTimeout,
  });
  context.window.supabase = context.supabase;
  vm.runInContext(fs.readFileSync('js/session-vault.js', 'utf8'), context);
  context.openSessionVault = async () => storage;
  for (const file of ['store', 'merge', 'workspace', 'accounts']) await vm.runInContext(fs.readFileSync(`js/${file}.js`, 'utf8'), context);
  state.accounts = vm.runInContext('Accounts', context);
  await state.accounts.sync();
  await state.accounts.deleteAccount();
  return state;
}

test('password reauthentication waits for explicit confirmation, uses only fresh session and clears scoped data', async () => {
  const state = await app();
  assert.equal(state.step, 'reauth');
  await state.action('submit-reauth', { password: 'test' });
  assert.equal(state.step, 'delete');
  assert.equal(state.requests.length, 0);
  const pending = 'peso-auth:https://project.invalid-flow-test1234-code-verifier';
  state.data.set('peso-auth:https://project.invalid-flows-code-verifier', JSON.stringify(['test1234']));
  state.data.set(pending, 'pending');
  await state.action('confirm-delete');
  assert(!state.data.has(pending));
  assert.deepEqual(state.requests, [['Bearer fresh', { expected_revision: 1 }]]);
  assert.equal(state.reloaded, true);
  assert(!state.data.has('peso-auth:https://project.invalid'));
  assert(!state.data.has('pesopath:workspace:https://project.invalid:one'));
});

test('Facebook reauthentication requires confirmation and consumes the callback once', async () => {
  const state = await app();
  await state.action('facebook');
  await state.callback('ph.pesopath.app://auth/callback?code=test');
  assert.equal(state.step, 'delete');
  assert(!state.data.has('peso-auth:https://project.invalid:deletion'));
  assert.equal(state.requests.length, 0);
  await state.action('cancel-delete');
  assert.equal(state.requests.length, 0);
  assert(state.data.has('peso-auth:https://project.invalid'));
});

test('OAuth cannot delete another account or overwrite the original session', async () => {
  const state = await app({ mismatch: true });
  await state.action('google');
  assert(new URL(state.url).searchParams.has('code_challenge'));
  await state.callback('ph.pesopath.app://auth/callback?code=test');
  assert.notEqual(state.step, 'delete');
  assert.equal(state.requests.length, 0);
  assert.equal(JSON.parse(state.data.get('peso-auth:https://project.invalid')).access_token, 'first');
});

test('changed remote revision keeps local data and session intact', async () => {
  const state = await app({ changed: true });
  await state.action('submit-reauth', { password: 'test' });
  await state.action('confirm-delete');
  assert.equal(state.step, 'delete-error');
  assert(state.data.has('pesopath:workspace:https://project.invalid:one'));
  assert(state.data.has('peso-auth:https://project.invalid'));
});
