const assert = require('node:assert/strict');
const { test } = require('node:test');
const { authorizeConfig, makeIdentity, consumeCallback } = require('../js/sync-auth.js');

const config = { url: 'https://sample-project.supabase.co', publishableKey: 'sb_publishable_synthetic_key', webOrigin: 'https://budget.example.test' };
const redirect = 'https://budget.example.test/auth/callback.html';
const memory = () => {
  const records = new Map();
  return { getItem: (key) => records.get(key) ?? null, setItem: (key, value) => records.set(key, value), removeItem: (key) => records.delete(key), values: () => [...records.values()] };
};
const setup = (options = {}) => {
  const sessionStore = memory(), callbackStore = memory(), calls = {};
  let time = 1000, sequence = 0, nextOwner = 'verified-owner', check = async () => {};
  const platform = { location: config.webOrigin + '/#/settings', openSignIn: async (url) => { calls.opened = url; }, lock: async (_key, _timeout, fn) => fn(), sha256: true, random: () => `test-attempt-${++sequence}`, now: () => time, ...options.platform };
  const clientFactory = (url, _key, { auth }) => ({ auth: {
    async signInWithOAuth({ provider, options }) {
      calls.signIn = { provider, options, flow: auth.flowType };
      await auth.storage.setItem(auth.storageKey + '-flow-sampleid-code-verifier', JSON.stringify('verifier-slot'));
      await auth.storage.setItem(auth.storageKey + '-flows-code-verifier', JSON.stringify(['sampleid']));
      await auth.storage.setItem(auth.storageKey + '-code-verifier', JSON.stringify('verifier'));
      return { data: { url: url + '/auth/v1/authorize?code_challenge_method=s256&code_challenge=synthetic&redirect_to=' + encodeURIComponent(options.redirectTo) } };
    },
    async exchangeCodeForSession(code) {
      calls.exchanged = (calls.exchanged || 0) + 1;
      if (code !== 'local-code') throw new Error('bad test code');
      const session = { user: { id: nextOwner }, access_token: `access:${nextOwner}`, refresh_token: 'refresh', expires_at: 3600, provider_token: 'discard-provider', provider_refresh_token: 'discard-refresh' };
      await auth.storage.setItem(auth.storageKey, JSON.stringify(session));
      return { data: { session } };
    },
    async getSession() { return { data: { session: JSON.parse(await auth.storage.getItem(auth.storageKey)) } }; },
    async getUser(token) { await check(); return { data: { user: { id: token.slice(7), email: 'synthetic@example.test' } } }; },
  } });
  const create = () => makeIdentity({ config: { ...config, ...options.config }, platform, sessionStore, callbackStore, clientFactory, request: options.request });
  return { create, calls, sessionStore, callbackStore, expire: () => { time += 600001; }, choose: (owner) => { nextOwner = owner; }, checkWith: (fn) => { check = fn; } };
};

test('unconfigured, shared hosting, insecure and mismatched origins do not initialize the auth client', () => {
  const clientFactory = () => { throw new Error('unexpected SDK initialization'); };
  for (const [value, location] of [[null, config.webOrigin], [config, 'https://other.example.test'], [{ ...config, webOrigin: 'https://example.github.io' }, 'https://example.github.io'], [{ ...config, webOrigin: 'http://budget.example.test' }, 'http://budget.example.test']]) {
    assert.equal(makeIdentity({ config: value, platform: { location, sha256: true }, clientFactory }), null);
  }
  assert.equal(authorizeConfig(config, { location: config.webOrigin + '/#/settings', sha256: false }), null);
});

test('only the exact pending browser callback can be exchanged once and provider credentials stay out of storage', async () => {
  const { create, calls, sessionStore } = setup();
  const identity = create();
  assert.equal(await identity.current(), null);
  assert.equal(await identity.signIn(), null);
  assert.equal(calls.signIn.provider, 'google');
  assert.equal(calls.signIn.options.redirectTo, redirect);
  assert.equal(calls.signIn.flow, 'pkce');
  await assert.rejects(identity.finishCallback(`https://other.example.test/auth/callback.html?code=local-code`));
  assert.equal(calls.exchanged, undefined);
  assert.deepEqual(await create().finishCallback(`${redirect}?code=local-code`), { owner: 'verified-owner', email: 'synthetic@example.test' });
  assert(!sessionStore.values().join().includes('discard-'));
  await assert.rejects(identity.finishCallback(`${redirect}?code=local-code`));
  assert.equal(calls.exchanged, 1);
});

test('cancelling removes all of this tab’s verifier material without creating a session', async () => {
  const { create, callbackStore, sessionStore } = setup();
  const identity = create();
  await identity.signIn();
  assert.equal(await identity.finishCallback(`${redirect}?error=access_denied`), null);
  assert.equal(await identity.current(), null);
  assert.deepEqual(callbackStore.values(), []);
  assert(!sessionStore.values().some((value) => value.includes('verifier')));
});

test('a callback awaiting identity verification cannot undo sign-out from another tab', async () => {
  const { create, checkWith, sessionStore } = setup();
  const original = create();
  await original.signIn();
  let release, entered;
  const checking = new Promise((resolve) => { entered = resolve; });
  checkWith(() => { entered(); return new Promise((resolve) => { release = resolve; }); });
  const callback = create().finishCallback(`${redirect}?code=local-code`);
  const rejected = assert.rejects(callback);
  await checking;
  await original.signOut();
  release();
  await rejected;
  assert.equal(await create().current(), null);
  assert(!sessionStore.values().some((value) => value.includes('verified-owner')));
});

test('a budget transport cannot send an old owner’s edits using a newly signed-in owner’s token', async () => {
  const sent = [];
  const { create, choose } = setup({ request: async (url, init) => {
    sent.push({ url, token: init.headers.Authorization });
    return Response.json({ hasWorkspace: true, revision: 1 });
  } });
  const identity = create();
  await identity.signIn();
  await create().finishCallback(`${redirect}?code=local-code`);
  const transport = identity.rpcFor('verified-owner');
  assert.equal((await transport.rpc('budget_bootstrap')).data.revision, 1);
  choose('other-owner');
  await identity.signIn();
  await create().finishCallback(`${redirect}?code=local-code`);
  assert.equal((await transport.rpc('budget_apply', { sample: 'edit' })).status, 401);
  assert.deepEqual(sent, [{ url: `${config.url}/rest/v1/rpc/budget_bootstrap`, token: 'Bearer access:verified-owner' }]);
});

test('delete confirmation from a different Google account leaves the current session untouched', async () => {
  const { create, choose, calls } = setup({ config: { allowDeletion: true }, request: async () => assert.fail('deletion requested') });
  const identity = create();
  await identity.signIn();
  await create().finishCallback(`${redirect}?code=local-code`);
  await identity.reauthenticate();
  assert.equal(calls.signIn.options.redirectTo, redirect);
  choose('other-owner');
  await assert.rejects(create().finishCallback(`${redirect}?code=local-code`), { code: 'reauth' });
  assert.equal((await identity.current()).owner, 'verified-owner');
});

test('deletion submits only the verified fresh session and never sends a requested owner', async () => {
  const requests = [];
  const { create } = setup({ config: { allowDeletion: true }, request: async (url, init) => {
    requests.push({ url, token: init.headers.Authorization, body: init.body });
    return Response.json(true);
  } });
  const identity = create();
  await identity.signIn();
  await create().finishCallback(`${redirect}?code=local-code`);
  await identity.reauthenticate();
  const callback = create();
  await callback.finishCallback(`${redirect}?code=local-code`);
  assert.deepEqual(requests, [{ url: `${config.url}/rest/v1/rpc/budget_delete_account`, token: 'Bearer access:verified-owner', body: '{}' }]);
  assert.equal(await create().current(), null);
});

test('the bundled SDK performs S256 exchange with the originating tab verifier', async () => {
  const { createClient } = require('@supabase/supabase-js');
  const sessionStore = memory(), callbackStore = memory();
  let authorized, exchanged, sequence = 0;
  const platform = { location: config.webOrigin + '/', sha256: true, lock: async (_key, _timeout, work) => work(),
    openSignIn: async (url) => { authorized = new URL(url); }, random: () => `synthetic-${++sequence}`, now: Date.now };
  const fixtureUser = { id: 'local-owner', email: 'local@example.test' };
  const request = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, config.url);
    if (url.pathname === '/auth/v1/token') {
      exchanged = JSON.parse(init.body);
      return Response.json({ access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', expires_in: 3600, user: fixtureUser });
    }
    assert.equal(url.pathname, '/auth/v1/user');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer synthetic-access');
    return Response.json(fixtureUser);
  };
  const create = () => makeIdentity({ config, platform, sessionStore, callbackStore, clientFactory: createClient, request });
  await create().signIn();
  assert.equal(authorized.searchParams.get('code_challenge_method'), 's256');
  assert.deepEqual(await create().finishCallback(`${redirect}?code=local-code`), { owner: fixtureUser.id, email: fixtureUser.email });
  const { createHash } = require('node:crypto');
  assert.deepEqual(exchanged, { auth_code: 'local-code', code_verifier: exchanged.code_verifier });
  assert.equal(createHash('sha256').update(exchanged.code_verifier).digest('base64url'), authorized.searchParams.get('code_challenge'));
  assert.equal((await create().current()).owner, fixtureUser.id);
});

test('expired attempts are rejected and callback parameters are removed before exchange', async () => {
  const { create, calls, expire } = setup();
  const identity = create();
  await identity.signIn(); expire();
  await assert.rejects(identity.finishCallback(`${redirect}?code=local-code`));
  assert.equal(calls.exchanged, undefined);
  const actions = [];
  await consumeCallback({ href: `${redirect}?error=access_denied&error_description=cancelled`, replace: (value) => actions.push(['scrub', value]), finish: () => { actions.push(['finish']); } });
  assert.deepEqual(actions, [['scrub', '/auth/callback.html'], ['finish']]);
});
