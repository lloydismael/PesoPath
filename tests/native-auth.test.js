const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const redirect = 'ph.pesopath.app://auth/callback';
const script = fs.readFileSync(path.join(__dirname, '..', 'js', 'native-auth.js'), 'utf8');

function load(Capacitor) {
  return vm.runInNewContext(`${script}\nNativeAuth`, { window: { Capacitor }, URL });
}

function native(launchUrl) {
  const events = {};
  const App = {
    async addListener(name, handler) { events[name] = handler; },
    async getLaunchUrl() { return launchUrl && { url: launchUrl }; },
  };
  const Browser = {
    opened: [],
    closed: 0,
    async open({ url }) { this.opened.push(url); },
    async close() { this.closed++; },
  };
  const auth = load({ isNativePlatform: () => true, Plugins: { App, Browser } });
  return { auth, events, Browser };
}

test('native iOS requires Keychain and never falls back to browser storage', async () => {
  const Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} };
  const open = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'session-vault.js'), 'utf8') + '\nopenSessionVault', { window: { Capacitor } });
  await assert.rejects(open(), /Keychain/);
  const data = new Map();
  Capacitor.Plugins.PesoPathAuth = {
    getItem: ({ key }) => ({ value: data.get(key) ?? null }),
    setItem: ({ key, value }) => data.set(key, value),
    removeItem: ({ key }) => data.delete(key),
  };
  const vault = await open();
  const key = 'peso-auth:https://project.supabase.co';
  await vault.setItem(key, 'session');
  assert.equal(data.get(key), 'session');
  assert.equal(await vault.getItem(key), 'session');
  await vault.removeItem(key);
  assert.equal(await vault.getItem(key), null);
});

test('web startup does not require or register Capacitor plugins', async () => {
  for (const auth of [load(), load({ isNativePlatform: () => false })]) {
    assert.equal(auth.isNative, false);
    await auth.listen(assert.fail);
  }
});

test('opens the HTTPS provider in the native browser only', async () => {
  const { auth, Browser } = native();
  assert.equal(auth.isNative, true);
  assert.equal(auth.redirect, redirect);
  const provider = 'https://example.test/authorize?redirect_to=' + encodeURIComponent(auth.redirect);
  await auth.open(provider);
  await assert.rejects(auth.open('http://example.test/authorize'));
  assert.deepEqual(Browser.opened, [provider]);
});

test('delivers a cold-start recovery URL once, even when the app also emits it', async () => {
  const url = `${redirect}?recovery=1&code=a%2Bb`;
  const { auth, events, Browser } = native(url);
  const received = [];
  await auth.listen((link) => received.push(link));
  assert.deepEqual(received, [url]);
  await events.appUrlOpen({ url });
  assert.deepEqual(received, [url]);
  assert.equal(Browser.closed, 1);
});

test('warm callbacks survive a missing browser window', async () => {
  const { auth, events, Browser } = native();
  Browser.close = async () => { throw new Error('No browser to close'); };
  const received = [];
  await auth.listen((link) => received.push(link));
  const url = `${redirect}?code=warm`;
  await events.appUrlOpen({ url });
  assert.deepEqual(received, [url]);
});

test('other deep links do not trigger auth or close the browser', async () => {
  const { auth, events, Browser } = native('ph.pesopath.app://other/callback?code=cold');
  await auth.listen(assert.fail);
  for (const url of [undefined, 'https://auth/callback', 'ph.pesopath.app://user@auth/callback',
    'ph.pesopath.app://auth/other/../callback', `${redirect}/extra?code=x`, `${redirect}-other`]) {
    await events.appUrlOpen({ url });
  }
  assert.equal(Browser.closed, 0);
});
