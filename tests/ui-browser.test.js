// Run with Node 22+ and Chrome/Edge: node tests/ui-browser.test.js [express|account|motion|portrait|modal|debt|display|safe-area|calendar|charts|layout|pwa|downloads] ...
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const browserPaths = [
  process.env.CHROME_PATH,
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

async function main() {
  if (typeof WebSocket !== 'function') throw new Error('UI browser tests require Node 22 or newer.');
  const executable = browserPaths.find((candidate) => fs.existsSync(candidate));
  if (!executable) throw new Error('Chrome or Edge not found. Set CHROME_PATH to its executable.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pesopath-ui-test-'));
  const portFile = path.join(profile, 'DevToolsActivePort');
  let serveLegacy = false, offline = false, downloadResponse = 'available', configured = true;
  const downloadRequests = [];
  const legacyWorker = `
    const CACHE = 'pesopath-legacy-fixture';
    self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './css/styles.css?v=1.2.4', './js/ui.js?v=1.2.4'])).then(() => self.skipWaiting())));
    self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', e => {
      if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('./index.html')));
      else e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
    });`;
  const server = http.createServer((req, res) => {
    if (offline) { req.socket.destroy(); return; }
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (serveLegacy && pathname === '/sw.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); res.end(legacyWorker); return; }
    if (pathname === '/downloads/PesoPath.apk' || pathname === '/downloads/PesoPath-unsigned.ipa') {
      downloadRequests.push({ pathname, method: req.method });
      if (downloadResponse === 'missing') { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': downloadResponse === 'html' ? 'text/html' : 'application/octet-stream' });
      res.end('synthetic download');
      return;
    }
    if (pathname === '/js/config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      const settings = configured ? { url: 'https://peso-test.invalid', publishableKey: 'sb_publishable_fixture' } : { url: '', publishableKey: '' };
      res.end(fs.readFileSync(path.join(root, 'js', 'config.js'), 'utf8') + `\nObject.assign(PesoConfig, ${JSON.stringify(settings)});`);
      return;
    }
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      if (serveLegacy && pathname === '/index.html') res.end(data.toString().replace(/(\.(?:css|js))\?v=[^"']+/g, '$1?v=1.2.4'));
      else if (serveLegacy && pathname === '/js/ui.js') res.end(data.toString() + '\nwindow.__legacyUiLoaded = true;');
      else res.end(data);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', 'about:blank'], { stdio: 'ignore' });
  let socket;
  let send;
  try {
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100);
    if (!fs.existsSync(portFile)) throw new Error('Browser did not start the DevTools protocol.');
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(10000) })).json();
    socket = new WebSocket(pages[0].webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('DevTools connection timed out')), 10000);
      socket.onopen = () => { clearTimeout(timeout); resolve(); };
      socket.onerror = socket.onclose = () => { clearTimeout(timeout); reject(new Error('DevTools connection failed')); };
    });
    let nextId = 0;
    const pending = new Map();
    const exceptions = [];
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) {
        if (message.method === 'Runtime.exceptionThrown') {
          const details = message.params.exceptionDetails;
          exceptions.push(details.exception?.description || details.text);
        }
        return;
      }
      const call = pending.get(message.id);
      if (!call) return;
      clearTimeout(call.timeout);
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
    };
    socket.onerror = socket.onclose = event => {
      const reason = event.type === 'close' ? `${event.code}: ${event.reason}` : 'socket error';
      for (const call of pending.values()) {
        clearTimeout(call.timeout);
        call.reject(new Error(`DevTools disconnected during ${call.method} (${reason})`));
      }
      pending.clear();
      if (socket.readyState === WebSocket.OPEN) socket.close();
    };
    send = (method, params = {}) => new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(new Error('DevTools disconnected'));
      const id = ++nextId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`DevTools timed out during ${method}`));
      }, 15000);
      pending.set(id, { method, resolve, reject, timeout });
      try { socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timeout); pending.delete(id); reject(error); }
    });
    const evaluate = async (expression) => {
      const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const platform = new URLSearchParams(location.search).get('platform');
      if (platform === 'ios' || platform === 'ios-browser') Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
      if (platform === 'android' || platform === 'android-browser') Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' });
      if (platform === 'ipad-browser') {
        Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15' });
        Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
      }
      if (platform === 'ios' || platform === 'android') window.Capacitor = { getPlatform: () => platform, isNativePlatform: () => true };
    })()` });
    const workerStub = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      if ('serviceWorker' in navigator) Object.defineProperty(navigator, 'serviceWorker', { value: { register: () => Promise.resolve() } });
    ` });

    await send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(path.join(__dirname, 'account-fixture.js'), 'utf8') });
    let navigation = 0;
    async function navigate(platform, width = 320, height = 568, mobile = true) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      const marker = `case=${++navigation}`;
      await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?platform=${platform}&${marker}#/dashboard` });
      await until(`new URLSearchParams(location.search).get('case') === '${navigation}' && !!window.PesoPath && !financeApp.hidden`);
      await evaluate(`(() => {
        PesoPath.Store.reset('demo');
        Object.assign(PesoPath.Store.get().settings, { theme: 'light', privacy: false, palette: 'classic', accent: 'default', surfaceStyle: 'auto', reduceMotion: false });
        PesoPath.Store.save();
        if (UI.isModalOpen()) UI.closeModal();
        PesoPath.render();
      })()`);
      await wait(100);
    }
    async function reload() {
      const previous = await evaluate('performance.timeOrigin');
      await send('Page.reload');
      await until(`performance.timeOrigin !== ${previous} && !!window.PesoPath && !financeApp.hidden`);
    }
    async function route(name) { await evaluate(`location.hash = '#/${name}'`); await wait(100); }
    const inspectRouteMotion = `async (name) => {
      await new Promise((resolve) => {
        window.addEventListener('hashchange', resolve, { once: true });
        location.hash = '#/' + name;
      });
      return document.querySelector('#view').getAnimations({ subtree: true }).filter((a) => a.animationName);
    }`;
    async function key(key, shiftKey = false) {
      const keys = { Tab: 9, Escape: 27, Enter: 13 };
      if (!keys[key]) throw new Error(`Unsupported test key: ${key}`);
      const event = { key, code: key, windowsVirtualKeyCode: keys[key], modifiers: shiftKey ? 8 : 0 };
      await send('Input.dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...event, ...(key === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    }
    async function touchPan(x, from, to, toX = x) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from, id: 0 }] });
      for (let i = 1; i <= 8; i++) {
        await wait(20);
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (toX - x) * i / 8, y: from + (to - from) * i / 8, id: 0 }] });
      }
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await wait(350);
    }
    async function openTransaction(platform) {
      await navigate(platform);
      const before = await evaluate(`(() => {
        document.querySelector('#quickAdd').focus({ preventScroll: true });
        window.scrollTo(0, 350);
        const y = window.scrollY;
        document.querySelector('#quickAdd').click();
        return y;
      })()`);
      await wait(100);
      return before;
    }

    const tests = [];
    const test = (group, name, run) => tests.push({ group, name, run });
    const base = `http://127.0.0.1:${server.address().port}/?platform=account`;
    const until = async expression => {
      for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await wait(50); }
      throw new Error(`Timed out: ${expression}; ${await evaluate('document.body.innerText.slice(0, 260)')}`);
    };
    const click = async action => {
      const button = `document.querySelector('[data-account-action="${action}"]')`;
      await until(`!!${button} && !${button}.disabled`);
      await evaluate(`${button}.click()`);
    };
    const fill = () => evaluate(`(() => {
      if (document.querySelector('#accountEmail')) document.querySelector('#accountEmail').value = 'member@example.test';
      if (document.querySelector('#accountPassword')) document.querySelector('#accountPassword').value = 'test-only';
    })()`);
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
    test('account', 'switching from a scrolled signup form brings the login heading into view', async () => {
      await send('Page.navigate', { url: base });
      await click('signup');
      await evaluate(`document.querySelector('[data-account-action="login"]').focus()`);
      assert(await evaluate('scrollY > 0'));
      await key('Enter');
      await until(`document.querySelector('#accountTitle')?.textContent === 'Welcome back'`);
      assert(await evaluate(`document.activeElement.id === 'accountTitle' && document.activeElement.getBoundingClientRect().top >= 0`), 'login heading is offscreen');
      await key('Tab');
      assert.strictEqual(await evaluate('document.activeElement.id'), 'accountEmail');
      await key('Tab');
      assert.strictEqual(await evaluate('document.activeElement.id'), 'accountPassword');
      await key('Tab');
      assert.strictEqual(await evaluate('document.activeElement.dataset.accountAction'), 'reset');
    });
    test('account', 'configuration gate, email confirmation, recovery, migration, sync and logout', async () => {
      configured = false;
      await send('Page.navigate', { url: base });
      try { await until(`document.body.innerText.includes('Account setup required') && !window.PesoPath`); }
      finally { configured = true; }
      await evaluate(`(() => { const old = Store.emptyState({active:false, finished:true}); old.accounts.push({name:'Cash', id:'cash', opening:15, type:'wallet'}); localStorage.setItem('pesopath:v1', JSON.stringify(old)); })()`);
      await send('Page.navigate', { url: base + '&configured=1' });
      await until(`!!document.querySelector('[data-account-action="facebook"]')`);
      assert(await evaluate(`!window.PesoPath && document.documentElement.scrollWidth <= 320 && !!document.querySelector('[data-account-action="google"]')`));
      await click('signup'); await fill(); await click('submit-signup');
      await until(`!!document.querySelector('[data-account-action="submit-login"]')`);
      await click('reset'); await fill(); await click('submit-reset');
      await until(`!!document.querySelector('[data-account-action="submit-login"]')`);
      await send('Page.navigate', { url: base + '&code=fixture&recovery=1' });
      await until(`!!document.querySelector('#accountPassword')`);
      await fill(); await click('submit-update');
      await until(`document.body.innerText.includes('Sync this device')`);
      assert(await evaluate(`!window.PesoPath && !sessionStorage.getItem('fixture-row') && document.body.innerText.includes('member@example.test')`));
      await click('sync');
      await until(`!!window.PesoPath && JSON.parse(sessionStorage.getItem('fixture-row'))?.payload.accounts[0].name === 'Cash'`);
      await route('settings');
      await evaluate(`document.querySelector('[data-action="signOut"]').click()`);
      await until(`!window.PesoPath && !!document.querySelector('[data-account-action="google"]')`);
    });
    test('account', 'email login, offline reload, automatic reconnect, duplicate review and undo', async () => {
      await send('Page.navigate', { url: base + '&login=1' });
      await until(`location.search.includes('login=1') && !!document.querySelector('[data-account-action="login"]')`);
      const theme = await evaluate(`accountGate.dataset.theme`);
      await evaluate(`document.querySelector('.account-theme').click()`);
      assert.notEqual(await evaluate(`accountGate.dataset.theme`), theme);
      await click('login'); await fill();
      await evaluate(`accountPassword.value = 'incorrect'`);
      await click('submit-login');
      await until(`!window.PesoPath && accountMessage.textContent.includes('Could not log in')`);
      await fill(); await click('submit-login');
      await until(`!!window.PesoPath && Accounts.status === 'Synced'`);
      await send('Page.navigate', { url: base + '&offline=1' });
      await until(`!navigator.onLine && !!window.PesoPath && Accounts.status.includes('Offline')`);
      assert(await evaluate(`Store.get().accounts[0].name === 'Cash' && !JSON.stringify(localStorage).includes('access_token')`));
      await evaluate(`(() => {
        const row = JSON.parse(sessionStorage.getItem('fixture-row'));
        const payment = { id:'local', amount:25, accountId:'cash', type:'expense', date:'2026-12-01', note:'Lunch' };
        Store.get().transactions.push(payment); Store.save();
        row.payload.transactions.push({ ...payment, id:'cloud' }); row.revision++;
        sessionStorage.setItem('fixture-row', JSON.stringify(row));
        Object.defineProperty(navigator, 'onLine', {value:true}); dispatchEvent(new Event('online'));
      })()`);
      await until(`financeApp.hidden && document.querySelector('#accountTitle')?.textContent.includes('duplicate')`);
      await click('remote'); await until(`accountTitle.textContent === 'Review complete'`);
      await click('undo'); await click('local'); await click('continue');
      await until(`!financeApp.hidden && JSON.parse(sessionStorage.getItem('fixture-row')).payload.transactions.length === 2`);
      assert(await evaluate(`!Store.get().reviews.length`));
      await evaluate(`Accounts.logout(); void 0`);
      await until(`!window.PesoPath && !!document.querySelector('[data-account-action="login"]')`);
    });
    test('account', 'native social provider PKCE and cancellation, then sign in to a separate workspace', async () => {
      await send('Page.navigate', { url: base + '&native=1&other=1' });
      await until(`typeof window.fixtureCallback === 'function'`);
      for (const provider of ['google', 'facebook']) {
        await click(provider);
        await until(`window.fixtureProvider?.searchParams.get('provider') === '${provider}'`);
        assert(await evaluate(`fixtureProvider.searchParams.get('redirect_to') === 'ph.pesopath.app://auth/callback' && !!fixtureProvider.searchParams.get('code_challenge')`));
        if (provider === 'google') {
          await evaluate(`fixtureCallback({ url: 'ph.pesopath.app://auth/callback?error=access_denied' })`);
          assert(await evaluate(`!window.PesoPath && accountMessage.textContent.includes('cancelled')`));
        }
      }
      await evaluate(`fixtureCallback({ url: 'ph.pesopath.app://auth/callback?code=fixture' })`);
      await until(`!!window.PesoPath && Accounts.status === 'Synced'`);
      assert(await evaluate(`Accounts.email === 'other@example.test' && !Store.get().accounts.length && !Store.get().transactions.length`));
      await evaluate(`fixtureCallback({ url: 'ph.pesopath.app://auth/callback?error=late' })`);
      assert(await evaluate(`!financeApp.hidden`), 'a late provider event must not replace a signed-in screen');
      await evaluate(`Accounts.logout(); void 0`);
      await until(`!window.PesoPath && !!document.querySelector('[data-account-action="login"]')`);
    });
    test('account', 'deleting an account requires confirmation and returns to signed-out startup', async () => {
      await send('Page.navigate', { url: base + '&native=1&delete=1' });
      await until(`location.search.includes('delete=1') && !!document.querySelector('[data-account-action="login"]')`);
      await click('login'); await fill(); await click('submit-login');
      await until(`!!window.PesoPath && Accounts.status === 'Synced'`);
      await route('settings');
      await evaluate(`document.querySelector('[data-act="deleteAccount"]').click()`);
      await until(`!!document.querySelector('#accountPassword')`);
      await fill();
      await evaluate(`document.querySelector('#accountGate form').requestSubmit()`);
      await until(`!!document.querySelector('[data-account-action="confirm-delete"]')`);
      assert(await evaluate(`!!sessionStorage.getItem('fixture-row')`), 'confirmation must precede deletion');
      await click('confirm-delete');
      await until(`!window.PesoPath && !!document.querySelector('[data-account-action="login"]')`);
      assert(await evaluate(`!sessionStorage.getItem('fixture-row') && !!sessionStorage.getItem('fixture-other')`), 'only the selected workspace should be deleted');
    });
    test('express', 'Home ticket follows expenses and rollover, not income, transfers or train position', async () => {
      await navigate('web', 390, 844);
      const result = await evaluate(`(() => {
        const s = Store.get(), date = Store.todayISO(), food = Store.catByName('Food');
        s.budgets = { [food.id]: 100 }; s.settings.rollover = true;
        s.transactions = [ { type: 'expense', categoryId: food.id, date: Store.shiftMonth(date.slice(0, 7), -1) + '-01', amount: 80 },
          { type: 'transfer', date, amount: 40 }, { type: 'income', date, amount: 200 } ];
        PesoPath.render();
        const amount = () => document.querySelector('.ticket-amount').textContent;
        const position = () => document.querySelector('.train').getAttribute('transform');
        const before = amount(), train = position();
        document.querySelector('[aria-label="Log Food expense"]').click();
        const fields = document.querySelector('#mform').elements;
        const prefilled = fields.categoryId.value === food.id && fields.date.value === date && fields.type.value === 'expense';
        fields.amount.value = '25.50'; document.querySelector('#mform').requestSubmit();
        const after = amount(), stationary = train === position();
        s.settings.privacy = true; PesoPath.render();
        const hidden = amount(), rail = !!document.querySelector('.ticket-rail');
        s.settings.privacy = false; s.settings.rollover = false; s.budgets[food.id] = 20; PesoPath.render();
        const over = document.querySelector('.ticket').textContent;
        s.budgets = {}; PesoPath.render();
        const setup = !!document.querySelector('.ticket a[href="#/budget"]');
        document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerYear').value = '2024';
        document.querySelector('[data-month="2"]').click();
        return { before, prefilled, after, stationary, hidden, rail, over, setup, journey: document.querySelector('.journey').textContent };
      })()`);
      assert.match(result.before, /120$/); assert(result.prefilled && result.stationary);
      assert.match(result.after, /94\.50$/); assert.equal(result.hidden, 'Hidden'); assert(!result.rail);
      assert.match(result.over, /Over budget\s*[^\d]*5\.50/i); assert(result.setup);
      assert.match(result.journey, /Day 29 of 29/);
    });
    test('express', 'Home shortcuts preselect the matching expense category for the selected month', async () => {
      await navigate('ios');
      const actions = await evaluate(`(() => {
        document.querySelector('#prevMonth').click();
        return [...document.querySelectorAll('.shortcuts button')].map(button => {
          button.click();
          const fields = document.querySelector('#mform').elements;
          const result = [button.getAttribute('aria-label'), Store.cat(fields.categoryId.value).name,
            fields.type.value, fields.date.value.slice(0, 7) === Store.shiftMonth(Store.monthKey(Store.todayISO()), -1)];
          UI.closeModal();
          return result;
        });
      })()`);
      assert.deepStrictEqual(actions, [
        ['Log Food expense', 'Food', 'expense', true], ['Log Transport expense', 'Transport', 'expense', true],
        ['Log Bills expense', 'Utilities', 'expense', true], ['Log Shopping expense', 'Wants', 'expense', true],
      ]);
    });
    test('express', 'Activity, Wallets and More separate cash flow, transfers and goal savings', async () => {
      await navigate('web', 390, 844);
      await evaluate(`(() => {
        const s = Store.get(), food = Store.catByName('Food').id;
        s.accounts = s.accounts.slice(0, 2); s.accounts.forEach(a => a.opening = 100);
        s.goals = [{ id: 'g', name: 'Trip', saved: 30, target: 90 }];
        s.settings.rollover = false; s.budgets = { [food]: 10, removed: 100 };
        document.querySelector('#prevMonth').click();
        s.transactions = [{ type: 'expense', amount: 15, categoryId: food, accountId: s.accounts[0].id,
          date: Store.shiftMonth(Store.monthKey(Store.todayISO()), -1) + '-01' }];
        Guide.start('income');
      })()`);
      await wait(250);
      const entry = await evaluate(`(() => {
        const income = document.querySelector('.activity-actions [data-type="income"]');
        const spot = document.querySelector('.spot-hole').getBoundingClientRect();
        const button = income.getBoundingClientRect(), done = Guide.progress().done;
        const highlighted = spot.left <= button.left && spot.right >= button.right && spot.top <= button.top && spot.bottom >= button.bottom;
        income.click();
        const form = document.querySelector('#mform'), f = form.elements;
        f.amount.value = '50.25'; const date = f.date.value; form.requestSubmit();
        const completed = Guide.progress().done > done;
        document.querySelector('.activity-actions [data-type="transfer"]').click();
        const transfer = document.querySelector('#mform');
        transfer.elements.toAccountId.selectedIndex = 1; transfer.elements.amount.value = '10';
        transfer.requestSubmit();
        return { date, highlighted, completed, types: Store.get().transactions.map(t => t.type).sort() };
      })()`);
      assert(entry.highlighted && entry.completed, 'Income should be highlighted and completed by saving');
      assert.deepEqual(entry.types, ['expense', 'income', 'transfer']);
      const passAmount = () => evaluate(`document.querySelector('.pass .amt').textContent`);
      await route('accounts');
      assert.match(await passAmount(), /235\.25$/);
      const wallet = await evaluate(`(() => {
        document.querySelector('[data-action="transfer"]').click();
        const form = document.querySelector('#mform');
        form.elements.amount.value = '0.25'; form.requestSubmit();
        const saved = Store.get().transactions.find(t => t.type === 'transfer' && t.amount === 0.25);
        return { date: saved?.date, balance: Store.liquid() };
      })()`);
      assert.deepEqual(wallet, { date: entry.date, balance: 235.25 });
      for (const [name, amount] of [['goals', /30$/], ['reports', /35\.25$/]]) {
        await route('more');
        await evaluate(`document.querySelector('.destination[href="#/${name}"]').click()`);
        await wait(100);
        assert.match(await passAmount(), amount);
        assert.equal(await evaluate(`document.querySelector('#bottomNav [aria-current]').textContent.trim()`), 'More');
      }
      assert.equal(await evaluate(`[...document.querySelectorAll('.ach.on')].some(a => a.textContent.includes('Stayed under budget'))`), false);
    });
    test('express', 'Payments groups routes and reflects partial debt payments, paid terms and bills', async () => {
      await navigate('android');
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('#bottomNav a')].map(a => a.textContent.trim())`), ['Home', 'Wallets', 'Activity', 'Payments', 'More']);
      await route('payments');
      const totals = await evaluate(`(() => {
        const s = Store.get(), date = Store.todayISO(), ym = date.slice(0, 7), acc = s.accounts[0].id;
        s.debts = [{ id: 'd', name: 'Loan', balance: 500, minPayment: 100, dueDay: 31 }];
        s.installments = [{ id: 'i', name: 'Phone', start: ym, terms: 3, paidTerms: 0, monthly: 50, dueDay: 31 }];
        s.bills = [{ id: 'b', name: 'Internet', amount: 20, dueDay: 1 }];
        const due = () => { PesoPath.render(); return document.querySelector('.pass .amt').textContent; };
        const all = due(); Store.payDebt('d', 25, acc, date); const partial = due();
        Store.payInstallment('i', 1, acc, date); Store.payBill('b', ym);
        return [all, partial, due()];
      })()`);
      assert.deepEqual(totals.map(v => Number(v.replace(/[^\d.]/g, ''))), [170, 145, 75]);
      const payment = await evaluate(`(() => {
        const ym = Store.shiftMonth(Store.monthKey(Store.todayISO()), 2);
        document.querySelector('#nextMonth').click(); document.querySelector('#nextMonth').click();
        document.querySelector('.due-row [data-action="payInst"]').click();
        const { count, date } = document.querySelector('#mform').elements;
        const result = { terms: count.value, correctMonth: date.value.startsWith(ym) };
        UI.closeModal(); return result;
      })()`);
      assert.deepEqual(payment, { terms: '2', correctMonth: true });
      for (const name of ['debts', 'installments', 'bills']) {
        await route(name);
        assert.equal(await evaluate(`document.querySelector('#bottomNav [aria-current]').textContent.trim()`), 'Payments');
      }
    });
    for (const platform of ['ios', 'android', 'web']) {
      test('modal', `${platform}: form scroll stays inside the dialog and restores the page`, async () => {
        const originalY = await openTransaction(platform);
        const before = await evaluate(`(() => {
          const modal = document.querySelector('#modal .modal');
          modal.scrollTop = 0;
          return { pageTop: document.querySelector('.main').getBoundingClientRect().top, max: modal.scrollHeight - modal.clientHeight,
            backgroundInert: document.querySelector('.app').inert, backgroundHidden: document.querySelector('.app').getAttribute('aria-hidden') };
        })()`);
        assert(before.max > 0, 'the small-screen transaction form must be scrollable');
        assert(before.backgroundInert && before.backgroundHidden === 'true', 'the background must be unavailable to assistive technology');
        await touchPan(160, 420, 180);
        const afterPan = await evaluate(`({ pageTop: document.querySelector('.main').getBoundingClientRect().top, modal: document.querySelector('#modal .modal').scrollTop })`);
        assert(afterPan.modal > 0, 'swiping must scroll the form');
        assert(Math.abs(afterPan.pageTop - before.pageTop) < 2, 'swiping at the form boundary moved the background');
        await evaluate(`document.querySelector('#modal .modal').scrollTop = 99999`);
        const atBottom = await evaluate(`document.querySelector('.main').getBoundingClientRect().top`);
        await touchPan(160, 420, 180);
        const afterBottom = await evaluate(`document.querySelector('.main').getBoundingClientRect().top`);
        assert(Math.abs(afterBottom - atBottom) < 2, 'swiping past the bottom moved the background');
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 160, y: 400, deltaX: 0, deltaY: 400 });
        await wait(150);
        const afterWheel = await evaluate(`document.querySelector('.main').getBoundingClientRect().top`);
        assert(Math.abs(afterWheel - atBottom) < 2, 'wheel scrolling at the form boundary moved the background');
        await evaluate(`document.querySelector('#modal .modal').scrollTop = 0`);
        const atTop = await evaluate(`document.querySelector('.main').getBoundingClientRect().top`);
        await touchPan(160, 180, 420);
        assert(Math.abs(await evaluate(`document.querySelector('.main').getBoundingClientRect().top`) - atTop) < 2, 'swiping past the top moved the background');
        await evaluate(`document.querySelector('#modalClose').click()`);
        const closed = await evaluate(`({ y: window.scrollY, focus: document.activeElement.id, inert: document.querySelector('.app').inert, hidden: document.querySelector('.app').getAttribute('aria-hidden') })`);
        assert(Math.abs(closed.y - originalY) < 2, 'closing must restore the original page position');
        assert.strictEqual(closed.focus, 'quickAdd', 'closing must return focus to the opener');
        assert(!closed.inert && closed.hidden === null, 'closing must restore background accessibility');
      });
      test('modal', `${platform}: keyboard focus remains in an open dialog`, async () => {
        await openTransaction(platform);
        await evaluate(`(() => { const m = document.querySelector('#modal .modal'); const b = [...m.querySelectorAll('button:not([hidden])')]; b[b.length - 1].focus(); })()`);
        await key('Tab');
        assert(await evaluate(`!!document.activeElement.closest('#modal .modal')`), 'Tab escaped into the background');
        await key('Tab', true);
        assert(await evaluate(`!!document.activeElement.closest('#modal .modal')`), 'Shift+Tab escaped into the background');
      });
      test('display', `${platform}: OLED colors and text have sufficient contrast`, async () => {
        await navigate(platform);
        const value = await evaluate(`(async () => {
          const s = PesoPath.Store.get().settings; s.theme = 'dark'; s.onboard.active = true; PesoPath.render();
          await Promise.allSettled(document.body.getAnimations({ subtree: true }).map((animation) => animation.finished));
          const sample = (selector) => {
            const style = getComputedStyle(document.querySelector(selector));
            const lum = (c) => { const rgb = c.match(/[\\d.]+/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]; };
            const a = lum(style.color), b = lum(style.backgroundColor);
            return { background: style.backgroundColor, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
          };
          return { background: getComputedStyle(document.body).backgroundColor, card: getComputedStyle(document.querySelector('.card')).backgroundColor, setup: sample('.setup-hero .next-box'), primary: sample('#quickAdd') };
        })()`);
        assert.strictEqual(value.background, 'rgb(0, 0, 0)', 'dark mode must use a black canvas');
        assert.notStrictEqual(value.card, value.background, 'cards must remain distinguishable from the canvas');
        assert(value.setup.contrast >= 4.5, `setup text contrast is ${value.setup.contrast.toFixed(2)}:1`);
        assert(value.primary.contrast >= 4.5, `primary button contrast is ${value.primary.contrast.toFixed(2)}:1`);
      });
      test('display', `${platform}: light and dark status colors remain readable`, async () => {
        await navigate(platform);
        const result = await evaluate(`(() => {
          const luminance = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
          return ['light', 'dark'].flatMap((theme) => {
            PesoPath.Store.get().settings.theme = theme; PesoPath.render();
            return ['btn primary', 'btn danger', 'btn', 'badge bad', 'badge ok', 'badge warn', 'badge info'].map((classes) => {
              const el = document.createElement('span'); el.className = classes; el.textContent = 'Example'; document.body.appendChild(el);
              const style = getComputedStyle(el), a = luminance(style.color), b = luminance(style.backgroundColor);
              const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); el.remove();
              return { theme, classes, contrast };
            });
          });
        })()`);
        for (const { theme, classes, contrast } of result) assert(contrast >= 4.5, `${theme} ${classes} contrast is ${contrast.toFixed(2)}:1`);
      });
      test('display', `${platform}: display controls preserve unsaved Settings edits`, async () => {
        await navigate(platform);
        await route('settings');
        const result = await evaluate(`(() => {
          const input = document.querySelector('#settingsForm input[name="name"]');
          input.value = 'Unsaved synthetic value';
          const theme = document.querySelector('#settingsThemeBtn');
          const privacy = document.querySelector('#settingsPrivacyBtn');
          if (!theme || !privacy || !theme.getClientRects().length || !privacy.getClientRects().length) return { available: false };
          theme.click(); privacy.click();
          return { available: true, draft: document.querySelector('#settingsForm input[name="name"]').value,
            theme: PesoPath.Store.get().settings.theme, privacy: PesoPath.Store.get().settings.privacy,
            themePressed: theme.getAttribute('aria-pressed'), privacyPressed: privacy.getAttribute('aria-pressed'),
            themeColor: document.querySelector('meta[name="theme-color"]').content };
        })()`);
        assert(result.available, 'theme and privacy controls must be available on mobile');
        assert.strictEqual(result.draft, 'Unsaved synthetic value');
        assert.strictEqual(result.theme, 'dark');
        assert.strictEqual(result.privacy, true);
        assert.strictEqual(result.themePressed, 'true');
        assert.strictEqual(result.privacyPressed, 'true');
        assert.strictEqual(result.themeColor, '#000000');
      });
      test('charts', `${platform}: privacy hides chart values and mobile labels remain readable`, async () => {
        await navigate(platform);
        await evaluate(`PesoPath.Store.get().settings.privacy = true`);
        await route('reports');
        const result = await evaluate(`(() => {
          const svg = [...document.querySelectorAll('#view svg')].find((el) => el.viewBox.baseVal.width === 560 && el.querySelector('text'));
          const label = svg.querySelector('text');
          return { title: svg.querySelector('rect title').textContent,
            center: document.querySelector('#view svg text.amt').textContent,
            filter: getComputedStyle(document.querySelector('#view svg text.amt')).filter,
            labelSize: parseFloat(getComputedStyle(label).fontSize) * svg.getBoundingClientRect().width / svg.viewBox.baseVal.width,
            table: !!document.querySelector('.chart-data') };
        })()`);
        assert.match(result.title, /Hidden/, 'chart tooltip exposed an amount');
        assert.strictEqual(result.center, 'Hidden', 'chart center exposed an amount');
        assert.strictEqual(result.filter, 'none', 'the Hidden label must remain readable');
        assert(result.labelSize >= 12, `chart label is only ${result.labelSize.toFixed(1)}px`);
        assert(result.table, 'chart data must have a readable text alternative');
      });
      test('charts', `${platform}: the installment timeline is readable and has a data alternative`, async () => {
        await navigate(platform);
        await route('installments');
        const result = await evaluate(`(() => {
          document.querySelector('[data-key="instTab"][data-id="timeline"]').click();
          const svg = [...document.querySelectorAll('#view svg')].find((el) => el.viewBox.baseVal.width >= 980);
          const label = svg.querySelector('text');
          return { labelSize: parseFloat(getComputedStyle(label).fontSize) * svg.getBoundingClientRect().width / svg.viewBox.baseVal.width,
            names: [...document.querySelectorAll('.chart-data li h4')].map((heading) => heading.textContent),
            installments: PesoPath.Store.get().installments.map((installment) => installment.name) };
        })()`);
        assert(result.labelSize >= 12, `timeline label is only ${result.labelSize.toFixed(1)}px`);
        assert.deepStrictEqual(result.names, result.installments, 'timeline data must include each installment');
      });
      test('layout', `${platform}: small screens retain reachable controls`, async () => {
        await navigate(platform);
        await route('accounts');
        const result = await evaluate(`(() => {
          const width = document.documentElement.clientWidth;
          const remove = document.querySelector('[data-action="delAccount"]');
          const month = document.querySelector('#prevMonth').getBoundingClientRect();
          return { width, scrollWidth: document.documentElement.scrollWidth, removeRight: remove.getBoundingClientRect().right,
            removeName: remove.getAttribute('aria-label') || remove.title || remove.textContent,
            monthWidth: month.width, monthHeight: month.height };
        })()`);
        assert(result.scrollWidth <= result.width && result.removeRight <= result.width, 'account actions overflow the viewport');
        const minimum = platform === 'android' ? 48 : 44;
        assert(result.monthWidth >= minimum && result.monthHeight >= minimum, `month control must be at least ${minimum}px`);
        assert.match(result.removeName, /delete|remove/i, 'delete control needs an understandable name');
      });
      test('layout', `${platform}: 320px pages do not overflow`, async () => {
        await navigate(platform);
        const failures = [];
        for (const name of ['dashboard', 'transactions', 'budget', 'payments', 'debts', 'installments', 'goals', 'bills', 'reports', 'accounts', 'settings', 'more']) {
          await route(name);
          const widths = await evaluate(`({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth })`);
          if (widths.page > widths.viewport) failures.push(`${name}: ${widths.page}px`);
        }
        assert.deepStrictEqual(failures, [], `horizontal page overflow: ${failures.join(', ')}`);
      });
      test('layout', `${platform}: current navigation is announced`, async () => {
        await navigate(platform);
        await route('accounts');
        const labels = await evaluate(`({ bottom: document.querySelector('#bottomNav a.active').getAttribute('aria-current'), side: document.querySelector('#nav a.active').getAttribute('aria-current') })`);
        assert.strictEqual(labels.bottom, 'page');
        assert.strictEqual(labels.side, 'page');
      });
      test('calendar', `${platform}: choose a month and year without repeated navigation`, async () => {
        await navigate(platform);
        await route('transactions');
        await evaluate(`(() => {
          const s = PesoPath.Store.get();
          PesoPath.Store.upsert('transactions', { type: 'expense', amount: 123, date: '2024-02-14', note: 'Synthetic month jump', accountId: s.accounts[0].id, categoryId: s.categories.find((c) => c.group !== 'income').id });
          document.querySelector('#monthLabel').focus(); document.querySelector('#monthLabel').click();
        })()`);
        const popup = await evaluate(`(() => {
          const buttons = [...document.querySelectorAll('#monthPickerMonths [data-month]')];
          return { open: UI.isModalOpen(), title: document.querySelector('#modalTitle').textContent,
            selected: buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').length,
            size: buttons.map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })),
            viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth };
        })()`);
        assert(popup.open && /choose month/i.test(popup.title), 'month selector must open a labeled dialog');
        assert.strictEqual(popup.selected, 1, 'the selected month must be announced');
        assert.strictEqual(popup.size.length, 12, 'all months must be available');
        assert(popup.page <= popup.viewport, 'month selector must fit the screen');
        const minimum = platform === 'android' ? 48 : 44;
        assert(popup.size.every((size) => size.width >= minimum && size.height >= minimum), 'month targets must be large enough to tap');
        await evaluate(`(() => { const year = document.querySelector('#monthPickerYear'); year.value = '2024'; year.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#monthPickerMonths [data-month="2"]').click(); })()`);
        const chosen = await evaluate(`({ label: document.querySelector('#monthLabel').textContent.trim(), transaction: document.querySelector('#view').textContent.includes('Synthetic month jump'), stored: PesoPath.Store.get().transactions.some((t) => t.note === 'Synthetic month jump'), open: UI.isModalOpen() })`);
        assert.match(chosen.label, /February 2024/);
        assert(chosen.transaction && chosen.stored && !chosen.open, 'selection must update the view without changing data');
        await evaluate(`document.querySelector('#prevMonth').click()`);
        assert.match(await evaluate(`document.querySelector('#monthLabel').textContent`), /January 2024/);
        await evaluate(`document.querySelector('#prevMonth').click()`);
        assert.match(await evaluate(`document.querySelector('#monthLabel').textContent`), /December 2023/);
        await evaluate(`document.querySelector('#nextMonth').click()`);
        assert.match(await evaluate(`document.querySelector('#monthLabel').textContent`), /January 2024/);
        await evaluate(`document.querySelector('#monthLabel').focus(); document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerYear').value = '2021'; document.querySelector('#modalClose').click()`);
        const cancelled = await evaluate(`({ label: document.querySelector('#monthLabel').textContent, focus: document.activeElement.id })`);
        assert.match(cancelled.label, /January 2024/, 'closing must not apply an unfinished selection');
        assert.strictEqual(cancelled.focus, 'monthLabel', 'focus must return to the month selector');
        await evaluate(`document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerToday').click()`);
        const today = await evaluate(`({ label: document.querySelector('#monthLabel').textContent, expected: UI.monthName(PesoPath.Store.monthKey(PesoPath.Store.todayISO())) })`);
        assert.strictEqual(today.label.trim(), today.expected, 'the shortcut must return to the current month');
      });
    }
    test('portrait', 'bottom tabs keep equal tap targets and aligned icons', async () => {
      const measure = `(() => {
        const tabs = [...document.querySelectorAll('#bottomNav a')];
        return tabs.map((tab) => {
          const rect = tab.getBoundingClientRect(), label = tab.querySelector('span');
          return { width: rect.width, height: rect.height, right: rect.right,
            iconTop: tab.querySelector('svg').getBoundingClientRect().top,
            labelLines: label.offsetHeight / parseFloat(getComputedStyle(label).lineHeight),
            fits: label.scrollWidth <= tab.clientWidth && label.getBoundingClientRect().bottom <= rect.bottom,
            name: tab.getAttribute('aria-label') || label.textContent, current: tab.getAttribute('aria-current') };
        });
      })()`;
      const spread = (tabs, key) => Math.max(...tabs.map((t) => t[key])) - Math.min(...tabs.map((t) => t[key]));
      for (const platform of ['ios', 'android', 'web']) {
        await navigate(platform);
        await route('transactions');
        const tabs = await evaluate(measure);
        const target = platform === 'android' ? 48 : 44;
        assert.strictEqual(tabs.length, 5);
        assert(tabs.every((tab) => tab.labelLines < 1.1), `${platform}: each label must fit on one line at standard text size`);
        assert(tabs.every((tab) => tab.width >= target && tab.height >= target));
        assert(['width', 'height', 'iconTop'].every((key) => spread(tabs, key) <= 1), `${platform}: tab sizes and icon positions must match`);
        assert.deepStrictEqual(tabs.map(tab => tab.name), ['Home', 'Wallets', 'Activity', 'Payments', 'More']);
        assert.strictEqual(tabs[2].current, 'page');
      }
      await navigate('ios');
      await route('transactions');
      await evaluate(`document.documentElement.style.fontSize = '32px'`);
      const enlarged = await evaluate(measure);
      assert(enlarged.every((tab) => tab.fits && tab.right <= 320), 'enlarged labels must remain in their tap targets');
      assert(['width', 'height', 'iconTop'].every((key) => spread(enlarged, key) <= 1), 'enlarged text must not shift tab icons');
    });
    test('portrait', 'one bottom indicator tracks fast navigation, history, and motion preferences', async () => {
      const motion = (value) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
      const inspect = `() => {
        const nav = document.querySelector('#bottomNav');
        const pill = nav.querySelector('[aria-hidden="true"]:not(svg)');
        const tab = nav.querySelector('[aria-current="page"]');
        const selection = pill.getBoundingClientRect(), target = tab.getBoundingClientRect();
        return { route: document.querySelector('#view').dataset.route, tab: tab.hash, focused: document.activeElement === tab,
          aligned: Math.abs(selection.left - target.left) < 1 && Math.abs(selection.width - target.width) < 1,
          moving: pill.getAnimations().filter((a) => a.transitionProperty === 'transform').length };
      }`;
      const state = () => evaluate(`(${inspect})()`);
      const settle = () => evaluate(`(async () => {
        const pill = document.querySelector('#bottomNav [aria-hidden="true"]:not(svg)');
        await Promise.allSettled(pill.getAnimations().map((a) => a.finished));
        return (${inspect})();
      })()`);
      const when = async (predicate) => {
        for (let i = 0; i < 50 && !await evaluate(predicate); i++) await wait(20);
        assert(await evaluate(predicate), predicate);
      };
      await motion('no-preference');
      try {
        await navigate('ios');
        assert.strictEqual(await evaluate(`document.querySelectorAll('#bottomNav > [aria-hidden="true"]').length`), 1, 'the nav must have one decorative moving selection');
        assert((await state()).aligned);
        const go = `async (name, focus) => {
          await new Promise((resolve) => {
            window.addEventListener('hashchange', resolve, { once: true });
            const link = document.querySelector('#bottomNav a[href="#/' + name + '"]');
            if (focus) link.focus();
            link.click();
          });
          return (${inspect})();
        }`;
        const change = await evaluate(`(async () => {
          const payments = await (${go})('payments');
          const activity = await (${go})('transactions', true);
          return { payments, activity };
        })()`);
        assert.deepStrictEqual([change.payments.route, change.payments.moving], ['payments', 1]);
        assert.deepStrictEqual([change.activity.route, change.activity.moving, change.activity.focused], ['transactions', 1, true]);
        assert((await settle()).aligned, 'the indicator must settle on Activity');
        await evaluate(`history.back()`);
        await when(`document.querySelector('#view').dataset.route === 'payments'`);
        assert((await settle()).aligned, 'back navigation must move the indicator');
        await evaluate(`history.forward()`);
        await when(`document.querySelector('#view').dataset.route === 'transactions'`);
        assert((await settle()).aligned, 'forward navigation must move the indicator');
        await route('more'); await settle(); await route('settings');
        assert.deepStrictEqual(await state(), { route: 'settings', tab: '#/more', focused: false, aligned: true, moving: 0 });
        const appReduced = await evaluate(`(async () => {
          await (${go})('dashboard');
          await new Promise((resolve) => {
            window.addEventListener('hashchange', resolve, { once: true });
            location.hash = '#/settings';
          });
          document.querySelector('#settingsReduceMotion').click();
          return (${inspect})();
        })()`);
        assert(appReduced.aligned && appReduced.moving === 0, 'app Reduce Motion must snap to the current tab');
        await evaluate(`document.querySelector('#settingsReduceMotion').click()`);
        await motion('reduce');
        await when(`document.documentElement.dataset.reduceMotion === 'true'`);
        const osReduced = await evaluate(`(${go})('dashboard')`);
        assert(osReduced.aligned && osReduced.moving === 0, 'system Reduce Motion must snap to the current tab');
        await send('Emulation.setDeviceMetricsOverride', { width: 568, height: 320, deviceScaleFactor: 1, mobile: true });
        assert((await state()).aligned, 'the indicator must stay aligned after rotation');
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
        const current = '#bottomNav [aria-current="page"]';
        const outline = await evaluate(`(() => {
          document.querySelector('${current}').nextElementSibling.focus();
          return getComputedStyle(document.querySelector('${current}')).outline;
        })()`);
        assert.doesNotMatch(outline, /none/, 'forced colors must keep a visible current-tab indicator');
        await key('Tab', true);
        const focused = await evaluate(`(() => {
          const current = document.querySelector('${current}');
          return { visible: current.matches(':focus-visible'), outline: getComputedStyle(current).outline };
        })()`);
        assert(focused.visible, 'Shift+Tab must focus the current tab');
        assert.notStrictEqual(focused.outline, outline, 'the current tab must still have a distinct keyboard focus ring');
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('portrait', 'debt records fit without horizontal scrolling and keep their actions', async () => {
      await navigate('ios');
      await evaluate(`PesoPath.Store.get().debts = [
        { id: 'wide-debt', name: 'A'.repeat(90), type: 'credit_card', balance: 1234567890, original: 2469135780, minPayment: 34567, apr: 30, dueDay: 24 },
        { id: 'paid-debt', name: 'Paid example', type: 'credit', balance: 0, original: 100, minPayment: 10, apr: 0, dueDay: 1 }
      ]`);
      await route('debts');
      const result = await evaluate(`(() => {
        const view = document.querySelector('#view');
        const pay = view.querySelector('[data-action="payDebt"][data-id="wide-debt"]');
        const row = pay.closest('li, tr');
        const inView = [...view.querySelectorAll('button[data-id="wide-debt"]')].every((control) => control.getBoundingClientRect().right <= innerWidth && control.offsetHeight >= 44);
        const noHorizontalScroll = [...view.querySelectorAll('.card, .card *')].every((el) => el.clientWidth === 0 || el.scrollWidth <= el.clientWidth + 1);
        const settled = view.querySelector('[data-action="editDebt"][data-id="paid-debt"]').closest('li, tr');
        const editButton = row.querySelector('[data-action="editDebt"]');
        editButton.click();
        const edit = document.querySelector('#modalTitle').textContent;
        UI.closeModal();
        pay.click();
        const payment = document.querySelector('#modalTitle').textContent;
        UI.closeModal();
        return { text: row.textContent, inView, noHorizontalScroll, edit, payment,
          settledPay: !!settled.querySelector('[data-action="payDebt"]'), settledText: settled.textContent };
      })()`);
      assert(result.noHorizontalScroll && result.inView, 'debt details and actions must fit the phone without a sideways swipe');
      assert.match(result.text, /A{90}/);
      for (const part of [/Balance\s*₱\s*1,234,567,890/, /Minimum\s*₱\s*34,567/, /APR\s*30%/, /Due\s*Day 24/, /Urgent · high interest/, /50% paid/]) assert.match(result.text, part);
      assert.match(result.edit, /Edit debt/);
      assert.match(result.payment, /pay/i);
      assert.match(result.settledText, /Paid off/);
      assert.strictEqual(result.settledPay, false);
    });
    test('portrait', 'timeline and wide chart data fit without horizontal scrolling', async () => {
      await navigate('ios');
      await evaluate(`(() => {
        const s = PesoPath.Store.get();
        const template = s.installments[0];
        s.installments = Array.from({ length: 8 }, (_, i) => ({ ...template, id: 'wide-plan-' + i, name: 'Plan ' + i + ' ' + 'Z'.repeat(70),
          start: '2026-08', terms: 18, principal: 43210, paidTerms: 0 }));
      })()`);
      await route('installments');
      const chart = await evaluate(`(() => {
        const d = document.querySelector('.chart-data'); d.open = true;
        const viewport = document.documentElement.clientWidth;
        return { text: d.textContent, terms: [...d.querySelectorAll('dt')].map((el) => el.textContent),
          fits: d.scrollWidth <= d.clientWidth + 1 && [...d.querySelectorAll('*')].every((el) => !el.clientWidth || el.scrollWidth <= el.clientWidth + 1),
          noPageScroll: document.documentElement.scrollWidth === viewport };
      })()`);
      assert(chart.fits && chart.noPageScroll, 'all series must fit an expanded data disclosure on a narrow phone');
      assert.match(chart.text, /Plan 7 Z{70}/);
      assert(chart.terms.some((term) => term.startsWith('Plan 7 ')), 'each series value needs its own visible label');
      const timeline = await evaluate(`(() => {
        document.querySelector('[data-key="instTab"][data-id="timeline"]').click();
        const d = document.querySelector('.chart-data'); d.open = true;
        return { text: d.textContent, fits: d.scrollWidth <= d.clientWidth + 1 && [...d.querySelectorAll('*')].every((el) => !el.clientWidth || el.scrollWidth <= el.clientWidth + 1) };
      })()`);
      assert(timeline.fits, 'all timeline fields must fit an expanded data disclosure on a narrow phone');
      assert.match(timeline.text, /Starts\s*August 2026[\s\S]*Ends\s*January 2028[\s\S]*Terms paid\s*0\s*\/\s*18[\s\S]*Late terms\s*\d+/);
      await navigate('web', 1440, 900, false);
      await route('debts');
      assert.strictEqual(await evaluate(`document.querySelectorAll('#view table').length`), 0, 'desktop should use the same labeled records');
      await evaluate(`PesoPath.Store.get().settings.privacy = true`);
      await route('reports');
      const report = await evaluate(`(() => {
        const data = [...document.querySelectorAll('.chart-data')]; data.forEach((d) => { d.open = true; });
        return { tables: data.flatMap((d) => [...d.querySelectorAll('table')]).length,
          privateValues: data.flatMap((d) => [...d.querySelectorAll('dd')].map((dd) => dd.textContent)) };
      })()`);
      assert.strictEqual(report.tables, 0);
      assert(report.privateValues.length && report.privateValues.every((value) => value === 'Hidden'), 'chart records must preserve privacy');
    });
    test('layout', 'Dashboard prioritizes the selected month without obscuring overdue payments', async () => {
      await navigate('ios');
      const result = await evaluate(`(() => {
        const { Store } = PesoPath, state = Store.get(), account = state.accounts[0];
        const month = Store.monthKey(Store.todayISO());
        state.settings.currency = 'PHP';
        state.accounts = [{ ...account, opening: 10000 }];
        state.debts = []; state.bills = []; state.budgets = {};
        state.transactions = [{ type: 'income', accountId: account.id, amount: 500, date: month + '-01' },
          { type: 'expense', accountId: account.id, amount: 700, date: month + '-01' }];
        state.installments = [{ id: 'overdue-fixture', name: 'LongInstallmentName'.repeat(12), monthly: 999999999999, terms: 3,
          start: Store.shiftMonth(month, -4), dueDay: 1, paidTerms: 0 }];
        PesoPath.render();
        const page = document.querySelector('#view');
        const summary = () => page.querySelector('[data-dashboard-section="monthly"]')?.textContent.trim().replace(/\\s+/g, ' ');
        const due = page.querySelector('[data-dashboard-section="due"]');
        const pay = due?.querySelector('[data-action="payInst"]');
        const before = { sections: [...page.querySelectorAll('[data-dashboard-section]')].map((el) => el.dataset.dashboardSection),
          summary: summary(), expectedLeft: UI.moneyText(-200), expectedCash: UI.moneyText(Store.liquid()), due: due?.textContent };
        document.documentElement.style.fontSize = '200%';
        const name = pay?.parentElement.querySelector('.title');
        const fits = document.documentElement.scrollWidth === innerWidth && pay?.getBoundingClientRect().right <= innerWidth;
        const nameFits = name && name.scrollWidth === name.clientWidth;
        document.querySelector('#prevMonth').click();
        const after = summary();
        const sameDue = due?.textContent === page.querySelector('[data-dashboard-section="due"]')?.textContent;
        document.querySelector('#iosPrivacyBtn').click();
        return { ...before, fits, nameFits, after, sameDue, hidden: summary() };
      })()`);
      assert.deepStrictEqual(result.sections, ['monthly', 'due', 'net-worth']);
      assert(result.summary.includes(`Left to spend ${result.expectedLeft}`));
      assert.match(result.summary, /Spent more than earned/);
      assert(result.after.includes(`Cash on hand ${result.expectedCash}`));
      assert.match(result.due, /Overdue/);
      assert(result.sameDue, 'changing months must not change due-soon items');
      assert(result.fits, 'the long name and amount must leave Pay on-screen with enlarged text');
      assert(result.nameFits, 'the full name must wrap rather than truncate');
      assert.match(result.hidden, /Cash on hand Hidden/);
      assert(!result.hidden.includes(result.expectedCash), 'the balance must be hidden in privacy mode');

      await navigate('web', 1280, 800, false);
      const desktop = await evaluate(`(() => {
        const { Store } = PesoPath;
        const section = (name) => document.querySelector('[data-dashboard-section="' + name + '"]');
        const demo = document.querySelector('.demo-banner')?.textContent;
        const monthly = section('monthly')?.getBoundingClientRect(), due = section('due')?.getBoundingClientRect();
        Store.reset('empty'); PesoPath.render();
        return { demo, sideBySide: monthly?.top === due?.top && monthly?.right < due?.left,
          empty: section('monthly')?.textContent, due: section('due')?.textContent };
      })()`);
      assert.match(desktop.demo, /Demo data.*Start my own setup/);
      assert(desktop.sideBySide, 'desktop should keep due payments beside the monthly summary');
      assert.match(desktop.empty, /Cash on hand/);
      assert.match(desktop.due, /No bills yet/);
    });
    test('layout', 'Dashboard distinguishes payments with the same name, amount, and due date', async () => {
      await navigate('web');
      const rows = await evaluate(`(() => {
        const { Store } = PesoPath, s = Store.get(), day = new Date().getDate();
        s.installments = [];
        s.bills = [{ id: 'bill', name: 'Visa', amount: 100, dueDay: day }];
        s.debts = [{ id: 'debt', name: 'Visa', minPayment: 100, balance: 300, apr: 0, dueDay: day }];
        PesoPath.render();
        return Array.from(document.querySelectorAll('[data-dashboard-section="due"] .item')).map((row) => ({
          text: row.textContent, label: row.querySelector('button').getAttribute('aria-label'), action: row.querySelector('button').dataset.action,
        }));
      })()`);
      assert.deepStrictEqual(rows.map((row) => row.action), ['payBill', 'payDebt']);
      assert.match(rows[0].text, /Bill/);
      assert.match(rows[1].text, /Debt/);
      assert.match(rows[0].label, /bill.*Visa/i);
      assert.match(rows[1].label, /debt.*Visa/i);
    });
    test('layout', 'the setup guide leaves the More button reachable at enlarged text', async () => {
      await navigate('ios');
      const size = await evaluate(`(() => {
        PesoPath.Store.reset('empty');
        PesoPath.Store.get().settings.onboard.active = true; PesoPath.render();
        document.documentElement.style.fontSize = '250%';
        const more = document.querySelector('#bottomNav a[href="#/more"]').getBoundingClientRect();
        const guide = document.querySelector('#guideFab').getBoundingClientRect();
        return { more: more.top, guide: guide.bottom };
      })()`);
      assert(size.guide <= size.more, 'the floating Setup guide must not overlap More');
    });
    test('modal', 'a long payment title cannot make a narrow form swipe sideways', async () => {
      await navigate('ios');
      await evaluate(`PesoPath.Store.get().debts[0].name = 'UnbrokenSyntheticDebtName'.repeat(10)`);
      await route('debts');
      await evaluate(`document.querySelector('[data-action="payDebt"]').click()`);
      const before = await evaluate(`(() => {
        const modal = document.querySelector('#modal .modal');
        const header = document.querySelector('.modal-head').getBoundingClientRect();
        const close = document.querySelector('#modalClose').getBoundingClientRect();
        return { y: Math.round(header.top + 20), width: modal.clientWidth, contentWidth: modal.scrollWidth, closeRight: close.right };
      })()`);
      await touchPan(250, before.y, before.y, 90);
      assert.strictEqual(await evaluate(`document.querySelector('#modal .modal').scrollLeft`), 0, 'swiping left must not move the dialog content');
      await touchPan(90, before.y, before.y, 250);
      assert.strictEqual(await evaluate(`document.querySelector('#modal .modal').scrollLeft`), 0, 'swiping right must not move the dialog content');
      assert(before.contentWidth <= before.width && before.closeRight <= before.width, 'the title and close button must fit inside the dialog');
    });
    test('modal', 'long budget labels do not widen stacked fields beyond the dialog', async () => {
      await navigate('ios');
      await evaluate(`PesoPath.Store.get().categories.find((c) => c.group === 'needs').name = 'LongSyntheticCategoryName'.repeat(10)`);
      await route('budget');
      const result = await evaluate(`(() => {
        document.querySelector('[data-action="autoBudget"]').click();
        const modal = document.querySelector('#modal .modal');
        const widths = [...document.querySelectorAll('#mform input')].map((input) => input.getBoundingClientRect().width);
        return { width: modal.clientWidth, contentWidth: modal.scrollWidth, widths };
      })()`);
      assert(result.contentWidth <= result.width && result.widths.every((width) => width < result.width), 'long labels must wrap without clipping their inputs');
      assert(result.widths.every((width) => width === result.widths[0]), 'stacked budget fields must have equal widths');
    });
    test('modal', 'transaction fields have matching heights and equal widths within each row', async () => {
      for (const [platform, width, mobile] of [['ios', 320, true], ['android', 320, true], ['web', 1024, false]]) {
        await navigate(platform, width, 768, mobile);
        const sizes = await evaluate(`(() => {
          PesoPath.Store.get().accounts[0].name = 'Long synthetic account name '.repeat(8);
          document.querySelector('#quickAdd').click();
          const { elements } = document.querySelector('#mform');
          return ['type', 'amount', 'date', 'categoryId', 'accountId', 'note'].map((name) => {
            const { width, height } = elements[name].getBoundingClientRect();
            return { width, height };
          });
        })()`);
        assert(sizes.every(({ height }) => height >= 44 && height === sizes[0].height), `${platform}: all single-line controls must have the same height`);
        if (mobile) {
          assert(sizes.every(({ width }) => width === sizes[0].width), `${platform}: stacked fields must fill the same width`);
        } else {
          assert.strictEqual(sizes[1].width, sizes[2].width, 'paired fields must have the same width');
          assert(sizes[1].width < sizes[0].width && sizes[4].width === sizes[0].width, 'wide layouts must preserve paired and full-width fields');
        }
      }
    });
    test('modal', 'non-dismissible and replacement dialogs preserve scroll and focus', async () => {
      await navigate('ios');
      const before = await evaluate(`(() => {
        document.querySelector('#quickAdd').focus({ preventScroll: true });
        window.scrollTo(0, 350);
        const y = window.scrollY;
        UI.openModal('Welcome', '<input id="welcomeInput"><button>Continue</button>', null, { noClose: true, noFocus: true });
        return y;
      })()`);
      await wait(100);
      assert(await evaluate(`document.activeElement.matches('#modal .modal')`), 'welcome must focus the dialog without opening the keyboard');
      await key('Escape');
      await evaluate(`document.querySelector('#modal').click()`);
      assert(await evaluate(`UI.isModalOpen()`), 'a non-dismissible dialog must remain open');
      await evaluate(`UI.openModal('Replacement', '<button id="replacement">Close</button>', null, { noFocus: true })`);
      await evaluate(`UI.closeModal()`);
      const after = await evaluate(`({ y: window.scrollY, focus: document.activeElement.id })`);
      assert(Math.abs(after.y - before) < 2, 'replacing a dialog must retain the original page position');
      assert.strictEqual(after.focus, 'quickAdd', 'replacing a dialog must retain the original opener');
    });
    test('modal', 'replacing or dismissing an entering sheet preserves focus and scroll', async () => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      try {
        await navigate('ios');
        const result = await evaluate(`(() => {
          const root = document.querySelector('#modal'), background = document.querySelector('.app');
          const animations = () => root.getAnimations({ subtree: true }).filter((a) => a.animationName);
          const snapshot = () => ({ inert: background.inert, focused: root.contains(document.activeElement) });
          document.querySelector('#quickAdd').focus({ preventScroll: true });
          window.scrollTo(0, 350);
          const scroll = window.scrollY;
          UI.openModal('First', '<input>');
          const entered = animations();
          UI.openModal('Second', '<button>Continue</button>', null, { noFocus: true });
          const replaced = { ...snapshot(), replayed: animations().some((a) => !entered.includes(a)) };
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          const closed = { hidden: root.hidden, inert: background.inert, focus: document.activeElement.id, scroll: window.scrollY };
          UI.openModal('Third', '<button>Close</button>', null, { noFocus: true });
          return { entered: entered.length, replaced, closed, scroll,
            reopened: { ...snapshot(), fresh: animations().some((a) => !entered.includes(a)) } };
        })()`);
        assert(result.entered > 0, 'opening must start an entrance');
        assert.deepStrictEqual(result.replaced, { inert: true, focused: true, replayed: false });
        assert.deepStrictEqual(result.closed, { hidden: true, inert: false, focus: 'quickAdd', scroll: result.scroll });
        assert.deepStrictEqual(result.reopened, { inert: true, focused: true, fresh: true });
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('modal', 'PIN unlock hands off to the non-dismissible welcome dialog', async () => {
      await navigate('ios');
      await evaluate(`PesoPath.Store.get().settings.pin = '1234'; PesoPath.Store.get().settings.onboard.welcome = true; PesoPath.Store.save()`);
      await reload();
      await until(`!!document.querySelector('#pinForm')`);
      await key('Escape');
      assert(await evaluate(`!!document.querySelector('#pinForm')`), 'PIN must not be dismissible');
      await evaluate(`document.querySelector('#pinForm input').value = '1234'; document.querySelector('#pinForm').requestSubmit()`);
      await wait(100);
      const welcome = await evaluate(`({ open: UI.isModalOpen(), title: document.querySelector('#modalTitle').textContent, focus: document.activeElement.matches('#modal .modal') })`);
      assert(welcome.open && welcome.title.includes('Welcome'), 'unlock must open the welcome dialog');
      assert(welcome.focus, 'welcome must not reopen the keyboard');
      await evaluate(`document.querySelector('[data-w="demo"]').click()`);
      assert(!await evaluate(`UI.isModalOpen()`), 'welcome choice must close the dialog');
      await evaluate(`PesoPath.Store.get().settings.pin = ''; PesoPath.Store.save()`);
    });
    test('modal', 'guide overlays do not obscure an open dialog and return on close', async () => {
      await navigate('ios');
      const result = await evaluate(`(() => {
        const next = document.querySelector('#guideNext'), spot = document.querySelector('#spotLayer');
        next.hidden = false; next.textContent = 'Next setup step';
        spot.hidden = false; spot.innerHTML = '<div class="spot-block" style="inset:0"></div>';
        document.querySelector('#quickAdd').click();
        const visible = (el) => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
        const during = [visible(next), visible(spot)];
        UI.closeModal();
        return { during, after: [visible(next), visible(spot)] };
      })()`);
      assert.deepStrictEqual(result.during, [false, false], 'guide overlays must not cover modal content');
      assert.deepStrictEqual(result.after, [true, true], 'temporarily hidden guide overlays must return after closing');
    });
    test('modal', 'saving a form returns focus to the updated page', async () => {
      await navigate('web');
      await route('debts');
      await evaluate(`(() => {
        const button = document.querySelector('[data-action="addDebt"]');
        button.focus(); button.click();
        const form = document.querySelector('#mform');
        form.elements.name.value = 'Synthetic creditor';
        form.elements.balance.value = '100';
        form.elements.apr.value = '12';
        form.elements.minPayment.value = '20';
        form.requestSubmit();
      })()`);
      const result = await evaluate(`({ saved: PesoPath.Store.get().debts.some((debt) => debt.name === 'Synthetic creditor'), active: document.activeElement.id })`);
      assert(result.saved, 'the synthetic debt must be saved');
      assert.strictEqual(result.active, 'view', 'focus must return to the page when its opener was replaced');
    });
    test('modal', 'keyboard focus wrapping reveals the focused control', async () => {
      await navigate('web');
      await evaluate(`UI.openModal('Long dialog', '<div style="height:1000px"></div><button id="bottomFocus">Last action</button>', null, { noFocus: true }); document.querySelector('#modalClose').focus()`);
      await key('Tab', true);
      const result = await evaluate(`(() => {
        const modal = document.querySelector('#modal .modal').getBoundingClientRect();
        const target = document.activeElement.getBoundingClientRect();
        return { id: document.activeElement.id, top: target.top, bottom: target.bottom, modalTop: modal.top, modalBottom: modal.bottom };
      })()`);
      assert.strictEqual(result.id, 'bottomFocus');
      assert(result.top >= result.modalTop && result.bottom <= result.modalBottom, 'wrapped focus must be visible inside the dialog');
    });
    test('debt', 'fixed payments update the APR estimate and save only the debt fields', async () => {
      await navigate('web');
      await route('debts');
      const result = await evaluate(`(() => {
        document.querySelector('[data-action="addDebt"]').click();
        const form = document.querySelector('#mform'), fields = form.elements;
        const set = (name, value) => {
          if (!fields[name]) return;
          fields[name].value = value;
          fields[name].dispatchEvent(new Event('input', { bubbles: true }));
        };
        const preview = () => document.querySelector('#mpreview').textContent;
        set('name', 'Synthetic fixed-payment loan');
        set('balance', 20100);
        set('minPayment', 10201);
        const beforeTerm = preview();
        set('remainingPayments', 2);
        const firstEstimate = preview();
        set('minPayment', 10049);
        form.requestSubmit();
        const rejected = UI.isModalOpen() && !PesoPath.Store.get().debts.some((debt) => debt.name === fields.name.value);
        const cleared = preview();
        set('minPayment', 10302);
        const updatedPreview = preview();
        form.requestSubmit();
        PesoPath.Store.load();
        const saved = PesoPath.Store.get().debts.find((debt) => debt.name === 'Synthetic fixed-payment loan');
        return { beforeTerm, firstEstimate, rejected, cleared, updatedPreview, saved };
      })()`);
      assert.doesNotMatch(result.beforeTerm, /%/, 'a balance and payment alone must not produce an APR');
      assert.match(result.firstEstimate, /12%/);
      assert(result.rejected, 'an impossible payment schedule must not save a debt without an APR');
      assert.doesNotMatch(result.cleared, /%/, 'an invalid schedule must clear a stale estimate');
      assert.match(result.updatedPreview, /20%/);
      assert.match(result.updatedPreview, /monthly interest\s*₱\s*335/i, 'show the next month’s estimated interest on the current balance');
      assert.match(result.updatedPreview, /remaining interest\s*₱\s*504/i, 'show the total remaining interest on the fixed schedule');
      assert.strictEqual(result.saved?.apr, 20);
      assert(!('remainingPayments' in result.saved), 'the estimation input must not change the saved debt shape');
    });
    test('debt', 'an explicitly entered APR overrides the estimate and survives later edits', async () => {
      await navigate('web');
      await route('debts');
      const result = await evaluate(`(() => {
        document.querySelector('[data-action="addDebt"]').click();
        const form = document.querySelector('#mform'), fields = form.elements;
        const set = (name, value) => {
          if (!fields[name]) return;
          fields[name].value = value;
          fields[name].dispatchEvent(new Event('input', { bubbles: true }));
        };
        set('name', 'Synthetic manual-rate loan');
        set('balance', 20100);
        set('minPayment', 10201);
        set('remainingPayments', 2);
        set('apr', 0);
        set('balance', 20000);
        const override = fields.apr.value, manualPreview = document.querySelector('#mpreview').textContent;
        set('apr', '');
        const resumed = document.querySelector('#mpreview').textContent;
        set('apr', 0);
        form.requestSubmit();
        const debt = PesoPath.Store.get().debts.find((item) => item.name === 'Synthetic manual-rate loan');
        document.querySelector('[data-action="editDebt"][data-id="' + debt.id + '"]').click();
        const edit = document.querySelector('#mform');
        return { override, manualPreview, resumed, saved: debt.apr, reopened: edit.elements.apr.value };
      })()`);
      assert.strictEqual(result.override, '0', '0% is a valid manual override');
      assert.match(result.manualPreview, /monthly interest\s*₱\s*0/i, 'the preview must use the manual APR');
      assert.match(result.resumed, /16\.04%/, 'clearing the manual APR should resume calculation');
      assert.strictEqual(result.saved, 0);
      assert.strictEqual(result.reopened, '0', 'reopening an existing debt keeps the saved rate');
    });
    test('display', 'switching theme in the iOS header preserves an unsaved Settings draft', async () => {
      await navigate('ios', 393, 852);
      await route('settings');
      const draft = await evaluate(`(() => { document.querySelector('#settingsForm input[name="name"]').value = 'Unsaved synthetic value'; document.querySelector('#iosThemeBtn').click(); return document.querySelector('#settingsForm input[name="name"]').value; })()`);
      assert.strictEqual(draft, 'Unsaved synthetic value');
    });
    test('safe-area', 'iPhone web header stays tappable below the status bar', async () => {
      await navigate('ios-browser', 393, 852);
      await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
      try {
        async function tap(selector) {
          const { x, y, width, height } = await evaluate(`document.querySelector('${selector}').getBoundingClientRect().toJSON()`);
          assert(y >= 59, `${selector} begins at ${y}px inside the 59px status area`);
          await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
          await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
        for (const selector of ['#iosPrivacyBtn', '#iosThemeBtn']) {
          await tap(selector);
          await until(`document.querySelector('${selector}').getAttribute('aria-pressed') === 'true'`);
        }
        await tap('#quickAdd');
        await until('UI.isModalOpen()');
        await evaluate('Promise.all(document.querySelector(".modal").getAnimations().map(a => a.finished)).then(() => true)');
        await tap('#modalClose');
        await until('!UI.isModalOpen()');
        await evaluate('Guide.restart()');
        await tap('.gd-head button');
        await until('guideDrawer.hidden');
      } finally {
        await send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
      }
    });
    test('display', 'iOS display controls use accessible state-aware icons', async () => {
      await navigate('ios', 393, 852);
      const state = await evaluate(`(() => {
        const privacy = document.querySelector('#iosPrivacyBtn'), theme = document.querySelector('#iosThemeBtn');
        const snapshot = (button) => ({ svg: button.querySelector('svg')?.outerHTML || '', decorative: button.querySelector('svg')?.getAttribute('aria-hidden'),
          label: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed'), text: button.textContent.trim(),
          width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height });
        const before = [snapshot(privacy), snapshot(theme)];
        privacy.click(); theme.click();
        return { before, after: [snapshot(privacy), snapshot(theme)], settings: { privacy: PesoPath.Store.get().settings.privacy, theme: PesoPath.Store.get().settings.theme } };
      })()`);
      for (const button of [...state.before, ...state.after]) {
        assert(button.svg && button.decorative === 'true' && !button.text, 'display controls must show decorative icons rather than text');
        assert(button.width >= 44 && button.height >= 44, 'display controls must remain large enough to tap');
      }
      assert.match(state.before[0].label, /hide amounts/i);
      assert.match(state.after[0].label, /show amounts/i);
      assert.match(state.before[1].label, /dark theme/i);
      assert.match(state.after[1].label, /light theme/i);
      assert.notStrictEqual(state.before[0].svg, state.after[0].svg, 'privacy icon must reflect its action');
      assert.notStrictEqual(state.before[1].svg, state.after[1].svg, 'theme icon must reflect its action');
      assert.deepStrictEqual(state.after.map((button) => button.pressed), ['true', 'true']);
      assert(state.settings.privacy && state.settings.theme === 'dark', 'icons must still toggle the settings');
    });
    test('calendar', 'year entry validates and month changes preserve Settings drafts', async () => {
      await navigate('ios', 320, 568);
      await route('settings');
      await evaluate(`document.querySelector('#settingsForm input[name="name"]').value = 'Unsaved calendar draft'; document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerYear').value = '999'; document.querySelector('#monthPickerMonths [data-month="3"]').click()`);
      assert(await evaluate(`UI.isModalOpen() && !document.querySelector('#monthPickerYear').checkValidity()`), 'an invalid year must not select a month');
      await evaluate(`(() => { const year = document.querySelector('#monthPickerYear'); year.value = '2025'; year.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#monthPickerPreviousYear').click(); })()`);
      assert.strictEqual(await evaluate(`document.querySelector('#monthPickerYear').value`), '2024', 'year controls must change the draft year');
      await evaluate(`document.querySelector('#monthPickerMonths [data-month="3"]').click(); document.querySelector('#nextMonth').click(); document.querySelector('#prevMonth').click()`);
      const result = await evaluate(`({ label: document.querySelector('#monthLabel').textContent.trim(), draft: document.querySelector('#settingsForm input[name="name"]').value })`);
      assert.match(result.label, /March 2024/);
      assert.strictEqual(result.draft, 'Unsaved calendar draft', 'changing the month must not discard Settings edits');
    });
    test('calendar', 'keyboard users can open and select a month', async () => {
      await navigate('web', 1024, 768, false);
      await evaluate(`document.querySelector('#monthLabel').focus()`);
      assert.strictEqual(await evaluate(`document.activeElement.id`), 'monthLabel', 'the month selector must be keyboard focusable');
      await key('Enter');
      assert(await evaluate(`UI.isModalOpen()`), 'Enter must open the month selector');
      await evaluate(`(() => { const year = document.querySelector('#monthPickerYear'); year.value = '2028'; year.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#monthPickerMonths [data-month="11"]').focus(); })()`);
      await key('Enter');
      const result = await evaluate(`({ label: document.querySelector('#monthLabel').textContent.trim(), focus: document.activeElement.id, open: UI.isModalOpen() })`);
      assert.match(result.label, /November 2028/);
      assert.strictEqual(result.focus, 'monthLabel');
      assert(!result.open, 'selecting a month must close the dialog');
    });
    test('calendar', 'year controls stop at valid date boundaries', async () => {
      await navigate('web');
      await evaluate(`document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerYear').value = '1000'; document.querySelector('#monthPickerYear').dispatchEvent(new Event('input', { bubbles: true }))`);
      assert(await evaluate(`document.querySelector('#monthPickerPreviousYear').disabled`), 'year cannot move below its valid range');
      await evaluate(`document.querySelector('#monthPickerMonths [data-month="1"]').click()`);
      assert(await evaluate(`document.querySelector('#prevMonth').disabled`), 'month cannot move below its valid range');
      await evaluate(`document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerYear').value = '9999'; document.querySelector('#monthPickerYear').dispatchEvent(new Event('input', { bubbles: true }))`);
      assert(await evaluate(`document.querySelector('#monthPickerNextYear').disabled`), 'year cannot move beyond its valid range');
      await evaluate(`document.querySelector('#monthPickerMonths [data-month="12"]').click()`);
      assert(await evaluate(`document.querySelector('#nextMonth').disabled`), 'month cannot move beyond its valid range');
      await evaluate(`document.querySelector('#monthLabel').click(); document.querySelector('#monthPickerToday').click()`);
      assert(await evaluate(`!document.querySelector('#prevMonth').disabled && !document.querySelector('#nextMonth').disabled`), 'returning to the current month must restore navigation');
    });
    test('display', 'display settings persist without changing saved financial data', async () => {
      await navigate('ios');
      const before = await evaluate(`(() => {
        const s = PesoPath.Store.get(); s.accounts[0].opening = 12345.67; PesoPath.Store.save();
        const financial = JSON.stringify({ accounts: s.accounts, transactions: s.transactions, debts: s.debts });
        document.querySelector('#iosThemeBtn').click(); document.querySelector('#iosPrivacyBtn').click();
        return financial;
      })()`);
      await reload();
      assert.strictEqual(await evaluate('document.documentElement.dataset.theme'), 'dark');
      const after = await evaluate(`(() => { const s = PesoPath.Store.get(); return { financial: JSON.stringify({ accounts: s.accounts, transactions: s.transactions, debts: s.debts }), theme: s.settings.theme, privacy: s.settings.privacy }; })()`);
      assert.strictEqual(after.financial, before);
      assert.strictEqual(after.theme, 'dark');
      assert.strictEqual(after.privacy, true);
    });
    test('display', 'Glass and Solid change navigation without clearing a Settings draft', async () => {
      await navigate('ios');
      await route('settings');
      const initial = await evaluate(`(async () => {
        const select = document.querySelector('#settingsSurfaceStyle');
        if (!select) return null;
        const draft = document.querySelector('#settingsForm [name="name"]');
        draft.value = 'Unsaved draft';
        select.focus();
        const choose = (value) => { select.value = value; select.dispatchEvent(new Event('change')); };
        const material = () => [...['#bottomNav', '.month-picker', '#settingsForm']].map((selector) => {
          const style = getComputedStyle(document.querySelector(selector));
          return [style.backdropFilter, style.backgroundColor];
        });
        const settle = () => Promise.allSettled(document.body.getAnimations({ subtree: true }).map((animation) => animation.finished));
        choose('glass'); await settle(); const glass = material();
        choose('solid'); await settle(); const solid = material();
        document.querySelector('#settingsThemeBtn').click(); await settle();
        return { glass, solid, draft: draft.value, focus: document.activeElement.id,
          background: getComputedStyle(document.body).backgroundColor, themeColor: document.querySelector('meta[name="theme-color"]').content };
      })()`);
      assert(initial, 'Appearance must offer a surface style control');
      assert(initial.glass.slice(0, 2).every(([blur, color], i) => blur.includes('blur(') && color !== initial.solid[i][1]));
      assert(initial.solid.slice(0, 2).every(([blur]) => blur === 'none'));
      const content = await evaluate(`getComputedStyle(document.querySelector('#settingsForm').closest('.card')).backgroundColor`);
      assert.match(content, /^rgb\(/, 'the preferences card must remain opaque');
      assert.deepStrictEqual(initial.glass[2], initial.solid[2], 'Glass must not change the form');
      assert.strictEqual(initial.draft, 'Unsaved draft');
      assert.strictEqual(initial.focus, 'settingsSurfaceStyle');
      assert.strictEqual(initial.background, 'rgb(0, 0, 0)');
      assert.strictEqual(initial.themeColor, '#000000');
      await reload();
      assert.strictEqual(await evaluate(`document.querySelector('#settingsSurfaceStyle')?.value`), 'solid');
    });
    test('display', 'glass reflects the backdrop and selected accent in both modes', async () => {
      await navigate('ios');
      await route('settings');
      await evaluate(`(() => {
        document.querySelector('#settingsReduceMotion').click();
        const backdrop = document.createElement('div'); backdrop.id = 'testGlassBackdrop';
        backdrop.style.cssText = 'position:fixed;inset:0;z-index:44;pointer-events:none';
        document.body.append(backdrop);
      })()`);
      const backdrop = (color) => evaluate(`document.querySelector('#testGlassBackdrop').style.backgroundColor = '${color}'`);
      const chooseSurface = (value) => evaluate(`(() => {
        const select = document.querySelector('#settingsSurfaceStyle'); select.value = '${value}';
        select.dispatchEvent(new Event('change'));
      })()`);
      const sample = async () => {
        const clip = await evaluate(`(() => {
          const rect = document.querySelector('#bottomNav').getBoundingClientRect();
          return { x: Math.round(rect.left + rect.width * .5), y: Math.round(rect.top + 6), width: 1, height: 1, scale: 1 };
        })()`);
        const { data } = await send('Page.captureScreenshot', { format: 'png', clip });
        return evaluate(`(async () => {
          const image = new Image(); image.src = 'data:image/png;base64,${data}'; await image.decode();
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
          return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
        })()`);
      };
      const material = () => evaluate(`(() => {
        const { backgroundColor, backgroundImage } = getComputedStyle(document.querySelector('#bottomNav'));
        return { base: backgroundColor, reflection: backgroundImage };
      })()`);
      for (const mode of ['light', 'dark']) {
        if (mode === 'dark') await evaluate(`document.querySelector('#settingsThemeBtn').click()`);
        await chooseSurface('glass');
        await backdrop('rgb(255, 93, 23)'); const warm = await sample();
        await backdrop('rgb(28, 140, 255)'); const cool = await sample();
        assert(warm[0] - cool[0] >= 30 && cool[2] - warm[2] >= 30, `${mode}: Glass must visibly pick up each backdrop (${warm} vs ${cool})`);
        await evaluate(`document.querySelector('[data-accent-choice="cobalt"]').click()`);
        const cobalt = await material();
        await evaluate(`document.querySelector('[data-accent-choice="iris"]').click()`);
        const iris = await material();
        const channels = cobalt.base.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number);
        assert(Math.max(...channels) - Math.min(...channels) <= 5, `${mode}: Glass base should be neutral (${cobalt.base})`);
        assert.strictEqual(cobalt.base, iris.base, `${mode}: accents do not recolor the base`);
        assert.notStrictEqual(cobalt.reflection, iris.reflection, `${mode}: Glass should reflect the selected accent`);
        await chooseSurface('solid'); const solidCool = await sample();
        await backdrop('rgb(255, 93, 23)'); const solidWarm = await sample();
        assert.deepStrictEqual(solidCool, solidWarm, `${mode}: Solid must block the backdrop`);
      }
    });
    test('display', 'palettes and accents stay independent on iOS without clearing Settings', async () => {
      await navigate('ios');
      await route('settings');
      const result = await evaluate(`(() => {
        const $ = (selector) => document.querySelector(selector);
        const choose = (type, value) => $('[data-' + type + '-choice="' + value + '"]');
        if (!choose('palette', 'orchid') || !choose('accent', 'cobalt')) return null;
        $('#settingsReduceMotion').click();
        const draft = $('#settingsForm [name="name"]'); draft.value = 'Not saved';
        const css = (el) => getComputedStyle(el);
        const contrast = (a, b) => {
          const lum = (rgb) => rgb.match(/[0-9.]+/g).slice(0, 3).map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
          const l = [lum(a), lum(b)].sort((x, y) => y - x);
          return (l[0] + .05) / (l[1] + .05);
        };
        const parseHex = (hex) => hex.slice(1).match(/../g).map((v) => parseInt(v, 16)).join(', ');
        const themes = [];
        for (const mode of ['light', 'dark']) {
          if (mode === 'dark') $('#settingsThemeBtn').click();
          for (const palette of ['classic', 'lagoon', 'ember', 'orchid']) {
            choose('palette', palette).click(); choose('accent', 'default').click();
            const app = css(document.body), card = css(draft.closest('.card')), active = css($('#bottomNav [aria-current="page"]'));
            const semantic = () => ['--ok', '--bad', '--warn'].map((key) => css(draft).getPropertyValue(key).trim()).join();
            const status = semantic(), initial = active.color;
            const meta = $('meta[name="theme-color"]').content;
            const accents = ['default', 'jade', 'iris', 'cobalt'].map((key) => {
              const button = choose('accent', key); button.focus(); button.click();
              const primary = css($('#quickAdd')), selected = css(button), selection = css($('#bottomNav .nav-selection'));
              return { key, changed: active.color !== initial, focused: document.activeElement === button,
                selected: button.getAttribute('aria-pressed') === 'true', semantic: status === semantic(),
                contrast: Math.min(contrast(primary.color, primary.backgroundColor), contrast(active.color, selection.backgroundColor),
                  contrast(selected.color, selected.backgroundColor)) };
            });
            themes.push({ mode, palette, bg: app.backgroundColor, panel: card.backgroundColor, glass: css($('#bottomNav')).backgroundColor,
              matchesMeta: app.backgroundColor === 'rgb(' + parseHex(meta) + ')',
              selected: choose('palette', palette).getAttribute('aria-pressed') === 'true',
              opaque: card.backgroundColor.startsWith('rgb('), contrast: Math.min(contrast(app.color, app.backgroundColor), contrast(card.color, card.backgroundColor)), accents });
          }
        }
        return { themes, draft: $('#settingsForm [name="name"]').value, fits: document.documentElement.scrollWidth <= innerWidth };
      })()`);
      assert(result, 'Appearance must offer the palette and accent choices');
      assert.strictEqual(result.draft, 'Not saved');
      assert(result.fits, 'Appearance fits a 320 px viewport');
      assert.strictEqual(new Set(result.themes.map((t) => t.bg)).size, 8);
      assert.strictEqual(new Set(result.themes.map((t) => t.panel)).size, 8);
      assert.strictEqual(new Set(result.themes.map((t) => t.glass)).size, 2, 'Glass uses a neutral base for each mode, not a fixed palette tint');
      assert.strictEqual(result.themes.find((t) => t.mode === 'dark' && t.palette === 'classic').bg, 'rgb(0, 0, 0)');
      for (const t of result.themes) {
        assert(t.matchesMeta && t.selected && t.opaque, JSON.stringify(t));
        assert(t.contrast >= 4.5, `${t.palette}/${t.mode} contrast is ${t.contrast.toFixed(2)}:1`);
        for (const a of t.accents) {
          assert(a.changed === (a.key !== 'default') && a.semantic && a.focused && a.selected, JSON.stringify(a));
          assert(a.contrast >= 4.5, `${t.palette}/${t.mode}/${a.key} contrast is ${a.contrast.toFixed(2)}:1`);
        }
      }
      await reload();
      assert(await evaluate(`document.querySelector('[data-palette-choice="orchid"]')?.getAttribute('aria-pressed') === 'true' && document.documentElement.dataset.theme === 'dark'`));
      assert(await evaluate(`document.querySelector('[data-accent-choice="cobalt"]')?.getAttribute('aria-pressed') === 'true'`));
    });
    test('display', 'appearance falls back live without discarding the Glass preference', async () => {
      await navigate('web');
      await route('settings');
      const chooseGlass = `(() => {
        const select = document.querySelector('#settingsSurfaceStyle');
        if (!select) return false;
        select.value = 'glass'; select.dispatchEvent(new Event('change')); return true;
      })()`;
      assert(await evaluate(chooseGlass), 'Appearance must offer Glass');
      await evaluate(`document.querySelector('#settingsForm [name="name"]').value = 'Unsaved draft'`);
      const surface = () => evaluate(`document.documentElement.dataset.surface`);
      const apply = async (features, expected, label) => {
        await send('Emulation.setEmulatedMedia', { features });
        let actual;
        for (let i = 0; i < 50; i++) {
          actual = await surface();
          if (actual === expected) return;
          await wait(25);
        }
        assert.strictEqual(actual, expected, label);
      };
      try {
        const motion = { name: 'prefers-reduced-motion', value: 'no-preference' };
        await apply([motion], 'glass', 'Glass should be active initially');
        const navBackground = `getComputedStyle(document.querySelector('#bottomNav')).backgroundColor`;
        const initial = await evaluate(`(async () => {
          const nav = document.querySelector('#bottomNav');
          await Promise.allSettled(nav.getAnimations().map((animation) => animation.finished));
          return ${navBackground};
        })()`);
        assert.match(initial, /^rgba\(/, 'Glass should be translucent initially');
        await apply([motion, { name: 'prefers-reduced-transparency', value: 'reduce' }], 'solid', 'Reduced transparency should force Solid');
        assert.match(await evaluate(navBackground), /^rgb\(/, 'OS reduction should make Glass opaque immediately');
        assert.match(await evaluate(`document.querySelector('#settingsSurfaceHint').textContent`), /solid/i);
        await apply([], 'glass', 'Turning off reduced transparency should restore Glass');
        assert.strictEqual(await evaluate(`document.querySelector('#settingsForm [name="name"]').value`), 'Unsaved draft');
        await apply([{ name: 'forced-colors', value: 'active' }], 'solid', 'Forced colors should force Solid');
        await apply([], 'glass', 'Turning off forced colors should restore Glass');
        await evaluate(`(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => args.join(' ').includes('backdrop-filter') ? false : supports(...args);
        })()`);
        await evaluate(chooseGlass);
        assert.strictEqual(await surface(), 'solid');
        assert.match(await evaluate(`document.querySelector('#settingsSurfaceHint').textContent`), /solid/i);
        assert.strictEqual(await evaluate(`document.querySelector('#settingsSurfaceStyle').value`), 'glass');
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('display', 'Glass works when blur is supported but reduced transparency is not', async () => {
      await navigate('web');
      const surface = await evaluate(`(async () => {
        const link = document.querySelector('link[rel="stylesheet"]');
        const css = await (await fetch(link.href)).text();
        const style = document.createElement('style');
        style.textContent = css.replaceAll('prefers-reduced-transparency', 'pesopath-unsupported-media-feature');
        link.replaceWith(style);
        PesoPath.Store.get().settings.surfaceStyle = 'glass'; PesoPath.render();
        const bar = getComputedStyle(document.querySelector('#bottomNav'));
        return { effective: document.documentElement.dataset.surface, blur: bar.backdropFilter };
      })()`);
      assert.strictEqual(surface.effective, 'glass');
      assert.match(surface.blur, /blur\(/);
    });
    test('display', 'synthetic backup and restore still round-trip the original data', async () => {
      await navigate('web');
      await route('settings');
      const result = await evaluate(`(async () => {
        const s = PesoPath.Store.get(); Object.assign(s.settings, { privacy: true, theme: 'dark', palette: 'lagoon', accent: 'iris', surfaceStyle: 'solid', reduceMotion: true });
        s.accounts[0].opening = 12345.67; PesoPath.Store.save();
        const expected = JSON.stringify(s);
        let exported;
        const createURL = URL.createObjectURL, anchorClick = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = (blob) => { exported = blob; return createURL.call(URL, blob); };
        HTMLAnchorElement.prototype.click = function () {};
        document.querySelector('[data-action="exportJson"]').click();
        URL.createObjectURL = createURL; HTMLAnchorElement.prototype.click = anchorClick;
        const json = await exported.text();
        PesoPath.Store.get().accounts[0].opening = 1; PesoPath.Store.save();
        const inputClick = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {
          if (this.type !== 'file') return inputClick.call(this);
          const data = new DataTransfer(); data.items.add(new File([json], 'test-backup.json', { type: 'application/json' }));
          this.files = data.files; this.dispatchEvent(new Event('change'));
        };
        document.querySelector('[data-action="importJson"]').click();
        HTMLInputElement.prototype.click = inputClick;
        await new Promise((resolve) => setTimeout(resolve, 150));
        const prompt = document.querySelector('#modal [data-yes]');
        if (!prompt || Store.get().accounts[0].opening !== 1) throw Error('Restore must require confirmation');
        prompt.click();
        if (['pin', 'privacy', 'theme', 'palette', 'accent', 'surfaceStyle', 'reduceMotion'].some(key => key in JSON.parse(json).settings)) throw Error('Device preferences included in backup');
        return { restored: PesoMerge.equal(PesoPath.Store.get(), JSON.parse(expected)), containsAmount: JSON.parse(json).accounts[0].opening === 12345.67 };
      })()`);
      assert(result.restored, 'backup must restore the original data');
      assert(result.containsAmount, 'privacy mode must not corrupt exported data');
    });
    test('charts', 'privacy hides the simulator payment summary', async () => {
      await navigate('web');
      await evaluate(`PesoPath.Store.get().settings.privacy = true; PesoPath.Store.get().settings.extra = 12345`);
      await route('debts');
      await evaluate(`document.querySelector('[data-key="debtTab"][data-id="sim"]').click()`);
      const label = await evaluate(`document.querySelector('[data-action="saveExtra"]').textContent`);
      assert.match(label, /Hidden/);
      assert.doesNotMatch(label, /12,345/);
    });
    test('charts', 'privacy hides the balance in a debt payment label', async () => {
      await navigate('web');
      await evaluate(`PesoPath.Store.get().settings.privacy = true; PesoPath.Store.get().debts[0].balance = 67891`);
      await route('debts');
      await evaluate(`document.querySelector('[data-action="payDebt"]').click()`);
      const label = await evaluate(`document.querySelector('#mform [data-f="amount"]').textContent`);
      assert.match(label, /Hidden/);
      assert.doesNotMatch(label, /67,891/);
    });
    test('charts', 'privacy hides the affordability result amount', async () => {
      await navigate('web');
      await evaluate(`PesoPath.Store.get().settings.privacy = true; PesoPath.render(); document.querySelector('[data-action="afford"]').click(); document.querySelector('#mform [name="name"]').value = 'Synthetic purchase'; document.querySelector('#mform [name="price"]').value = 12345; document.querySelector('#mform').requestSubmit()`);
      await wait(100);
      const title = await evaluate(`document.querySelector('#modalTitle').textContent`);
      assert.match(title, /Hidden/);
      assert.doesNotMatch(title, /12,345/);
    });
    test('display', 'dark-mode budget call to action retains readable contrast', async () => {
      await navigate('web');
      await evaluate(`PesoPath.Store.get().settings.theme = 'dark'; PesoPath.Store.get().budgets = {}`);
      await route('budget');
      const contrast = await evaluate(`(() => {
        const style = getComputedStyle(document.querySelector('[data-action="autoBudget"]'));
        const luminance = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
        const a = luminance(style.color), b = luminance(style.backgroundColor);
        return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      })()`);
      assert(contrast >= 4.5, `budget button contrast is ${contrast.toFixed(2)}:1`);
    });
    test('layout', 'icon-only actions have understandable accessible names', async () => {
      await navigate('web');
      const missing = [];
      for (const name of ['transactions', 'debts', 'installments', 'goals', 'bills', 'accounts']) {
        await route(name);
        const unlabeled = await evaluate(`([...document.querySelectorAll('#view .icon-btn[data-action], #view a[data-action="editCat"]')].filter((el) => !/edit|delete|remove|skip|move/i.test(el.getAttribute('aria-label') || el.title || '')).map((el) => el.dataset.action))`);
        missing.push(...unlabeled.map((action) => `${name}:${action}`));
      }
      assert.deepStrictEqual(missing, [], `unlabeled actions: ${missing.join(', ')}`);
    });
    test('layout', 'reduced-motion preference is respected on the web', async () => {
      await navigate('web');
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const duration = await evaluate(`(() => { const el = document.createElement('span'); el.className = 'seg late'; document.body.appendChild(el); const duration = getComputedStyle(el).animationDuration; el.remove(); return duration; })()`);
      await send('Emulation.setEmulatedMedia', { features: [] });
      assert(parseFloat(duration) <= 0.001, `animation remains active for ${duration}`);
    });
    test('motion', 'route changes animate only the incoming content and never queue', async () => {
      await navigate('ios', 375, 667);
      const result = await evaluate(`(async () => {
        const view = document.querySelector('#view');
        const nav = document.querySelector('#bottomNav');
        const header = document.querySelector('.topbar');
        const count = el => el.getAnimations().length;
        const entrance = () => view.getAnimations({ subtree: true }).filter(a =>
          a.effect.getKeyframes().some(frame => 'transform' in frame || 'opacity' in frame));
        const clickTab = async name => {
          const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
          nav.querySelector('a[href="#/' + name + '"]').click();
          await changed;
        };
        const initial = entrance().length;
        window.scrollTo(0, 250);
        const scrolled = window.scrollY;
        const navTop = nav.getBoundingClientRect().top;
        await clickTab('transactions');
        const first = entrance();
        first.forEach(animation => { animation.pause(); animation.currentTime = 0; });
        const target = first[0] && first[0].effect.target;
        const start = target && getComputedStyle(target);
        const opacity = start ? Number(start.opacity) : 1;
        const lift = start && start.transform !== 'none' ? new DOMMatrixReadOnly(start.transform).m42 : 0;
        const available = view.dataset.route === 'transactions' && !!view.querySelector('[data-filter="q"]');
        const top = window.scrollY;
        await clickTab('payments');
        const continued = view.dataset.route === 'payments' && nav.querySelector('[aria-current="page"]').hash === '#/payments';
        const replaced = first.every(animation => animation.playState === 'idle');
        const chrome = count(nav) + count(header);
        const navStable = nav.getBoundingClientRect().top === navTop;
        const playing = entrance();
        await Promise.all(playing.map(animation => animation.finished));
        const settled = playing.every(animation => {
          const style = getComputedStyle(animation.effect.target);
          return style.transform === 'none' && style.opacity === '1';
        });
        const back = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
        history.back();
        await back;
        return { initial, scrolled, top, opacity, lift, available, continued, replaced, chrome, navStable, settled,
          back: view.dataset.route === 'transactions' && entrance().length > 0 };
      })()`);
      assert.strictEqual(result.initial, 0, 'initial content must render without an entrance');
      assert(result.scrolled > 0 && result.top === 0, 'navigation must keep the scroll-to-top behavior');
      assert(result.available, 'the destination must be usable immediately');
      assert(result.opacity >= 0.8 && result.opacity < 1 && result.lift > 0 && result.lift <= 6,
        `expected a shallow fade and lift, got opacity ${result.opacity} and ${result.lift}px`);
      assert(result.continued && result.replaced && result.settled && result.back, 'rapid switches and Back must show the latest route and settle normally');
      assert(result.chrome === 0 && result.navStable, 'the header and bottom navigation must not animate or move');
    });
    test('motion', 'in-page updates, guided navigation, and reduced motion skip the entrance', async () => {
      await navigate('web');
      const result = await evaluate(`(async () => {
        const view = document.querySelector('#view');
        const count = () => view.getAnimations({ subtree: true }).filter(a =>
          a.effect.getKeyframes().some(frame => 'transform' in frame)).length;
        const changed = () => new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
        const toTransactions = changed();
        location.hash = '#/transactions';
        await toTransactions;
        const animated = count() > 0;
        document.querySelector('#prevMonth').click();
        const refreshed = view.dataset.route === 'transactions' && count() === 0;
        PesoPath.Store.get().settings.onboard.done.profile = true;
        const toAccounts = changed();
        PesoPath.Guide.start('account');
        await toAccounts;
        const guided = view.dataset.route === 'accounts' && count() === 0;
        const toPayments = changed();
        document.querySelector('#bottomNav a[href="#/payments"]').click();
        await toPayments;
        const navigated = view.dataset.route === 'payments' && count() > 0;
        return { animated, refreshed, guided, navigated };
      })()`);
      assert.deepStrictEqual(result, { animated: true, refreshed: true, guided: true, navigated: true });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      try {
        const instant = await evaluate(`(async () => {
          const view = document.querySelector('#view');
          const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
          location.hash = '#/transactions';
          await changed;
          return view.dataset.route === 'transactions' && view.getAnimations({ subtree: true }).length === 0;
        })()`);
        assert(instant, 'reduced motion must display the new route with no entrance');
      } finally {
        await send('Emulation.setEmulatedMedia', { features: [] });
      }
    });
    test('display', 'display transitions keep focus and hide amounts synchronously during navigation', async () => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      try {
        await navigate('ios');
        const result = await evaluate(`(() => {
          const view = document.querySelector('#view');
          const eye = document.querySelector('#iosPrivacyBtn'), mode = document.querySelector('#iosThemeBtn');
          const amounts = () => [...view.querySelectorAll('.amt')];
          const masked = () => amounts().length > 0 && amounts().every((el) => el.textContent === 'Hidden');
          const original = amounts()[0];
          getComputedStyle(document.body).backgroundColor;
          mode.focus(); mode.click();
          const paints = document.body.getAnimations().some((a) => a.transitionProperty === 'background-color');
          const iconMotion = !!mode.querySelector('svg')?.getAnimations().length;
          const sameFocus = document.activeElement === mode;
          eye.click();
          const masks = masked() && !original.isConnected;
          const newMotion = amounts().some((el) => el.getAnimations().length > 0);
          eye.click();
          const shows = amounts().some((el) => el.textContent.includes('₱'));
          location.hash = '#/settings'; eye.click();
          const routeSafe = !amounts().some((el) => el.textContent.includes('₱'));
          return { paints, iconMotion, sameFocus, masks, newMotion, shows, routeSafe };
        })()`);
        assert.deepStrictEqual(result, { paints: true, iconMotion: true, sameFocus: true, masks: true, newMotion: true, shows: true, routeSafe: true });
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('motion', 'route motion plays on navigation but does not replay when filtering', async () => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      try {
        await navigate('web');
        const result = await evaluate(`(async () => {
          const view = document.querySelector('#view'), before = view.firstElementChild;
          const tab = document.querySelector('#bottomNav [href="#/transactions"]'); tab.focus();
          const entered = await (${inspectRouteMotion})('transactions');
          const moved = entered.some((animation) => animation.effect.getKeyframes().some(
            ({ transform }) => transform && transform !== 'none' && /[1-9]/.test(transform)));
          const replaced = !before.isConnected && view.children.length === 1;
          const focus = document.activeElement === tab;
          const filter = document.querySelector('[data-filter="type"]');
          filter.value = 'income';
          filter.dispatchEvent(new Event('change', { bubbles: true }));
          const updated = document.querySelector('#view').getAnimations({ subtree: true }).filter((a) => a.animationName);
          return { entered: entered.map((a) => a.animationName), replayed: updated.some((a) => !entered.includes(a)),
            moved: !!moved, replaced, focus, filtered: document.querySelector('[data-filter="type"]').value };
        })()`);
        assert.deepStrictEqual(result.entered.sort(), ['page-fade-in', 'page-settle'], 'the route must fade and lift once');
        assert(!result.replayed, 'filtering must not start another entrance');
        assert(result.moved && result.replaced, 'the new route should glide in with no outgoing page');
        assert(result.focus, 'navigation must keep the focused tab');
        assert.strictEqual(result.filtered, 'income');
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('motion', 'leaving a transaction search does not restore focus to the old route', async () => {
      await navigate('web');
      await route('transactions');
      const result = await evaluate(`(async () => {
        const errors = [];
        window.addEventListener('error', (event) => errors.push(event.message));
        const search = document.querySelector('[data-filter="q"]');
        search.focus(); search.value = 'Test';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await (${inspectRouteMotion})('debts');
        const add = document.querySelector('[data-action="addDebt"]');
        add.focus();
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { errors, route: document.querySelector('#view').dataset.route, keptFocus: document.activeElement === add };
      })()`);
      assert.deepStrictEqual(result, { errors: [], route: 'debts', keptFocus: true });
    });
    test('motion', 'either motion preference prevents route and sheet movement', async () => {
      try {
        for (const [os, app] of [['no-preference', true], ['reduce', false]]) {
          await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: os }] });
          await navigate('web');
          await route('settings');
          if (app) await evaluate(`document.querySelector('#settingsReduceMotion').click()`);
          const result = await evaluate(`(async () => {
            const route = await (${inspectRouteMotion})('transactions');
            getComputedStyle(document.body).backgroundColor;
            document.querySelector('#themeBtn').click(); document.querySelector('#privacyBtn').click();
            const display = document.body.getAnimations({ subtree: true }).map((a) => [a.animationName || a.transitionProperty, a.effect.target.id, a.effect.target.className]);
            document.querySelector('#monthLabel').click();
            const sheet = document.querySelector('#modal').getAnimations({ subtree: true });
            return { route: route.length, display, sheet: sheet.length, open: UI.isModalOpen(),
              focused: !!document.activeElement.closest('#modal .modal'), app: PesoPath.Store.get().settings.reduceMotion };
          })()`);
          assert.deepStrictEqual(result, { route: 0, display: [], sheet: 0, open: true, focused: true, app });
        }
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('downloads', 'Android browsers offer a dismissible APK without starting a download', async () => {
      downloadResponse = 'available'; downloadRequests.length = 0;
      await navigate('android-browser', 320, 568);
      for (let i = 0; i < 100 && !await evaluate(`document.querySelector('#mobileDownloadOffer') && !document.querySelector('#mobileDownloadOffer').hidden`); i++) await wait(50);
      const offer = await evaluate(`(() => {
        const panel = document.querySelector('#mobileDownloadOffer'), link = document.querySelector('#mobileDownloadLink');
        const button = document.querySelector('#mobileDownloadDismiss').getBoundingClientRect();
        return { visible: !panel.hidden, label: link.textContent, href: link.getAttribute('href'), details: panel.textContent,
          width: document.documentElement.scrollWidth, viewport: innerWidth, buttonWidth: button.width, buttonHeight: button.height };
      })()`);
      assert(offer.visible && /android.*apk/i.test(offer.label), 'Android must offer its APK');
      assert.strictEqual(offer.href, './downloads/PesoPath.apk');
      assert.match(offer.details, /install unknown apps/i);
      assert(offer.width <= offer.viewport && offer.buttonWidth >= 44 && offer.buttonHeight >= 44, 'the offer must fit and be easy to dismiss');
      assert(downloadRequests.some((request) => request.method === 'HEAD'), 'availability must be checked');
      assert(!downloadRequests.some((request) => request.method === 'GET'), 'the package must not download until requested');
      await evaluate(`document.querySelector('#mobileDownloadDismiss').click()`);
      assert(await evaluate(`document.querySelector('#mobileDownloadOffer').hidden`), 'the offer must be dismissible');
    });
    for (const platform of ['ios-browser', 'ipad-browser']) {
      test('downloads', `${platform}: offer the unsigned IPA and explain signing`, async () => {
        downloadResponse = 'available';
        await navigate(platform, 393, 852);
        for (let i = 0; i < 100 && !await evaluate(`document.querySelector('#mobileDownloadOffer') && !document.querySelector('#mobileDownloadOffer').hidden`); i++) await wait(50);
        const offer = await evaluate(`(() => { const panel = document.querySelector('#mobileDownloadOffer'), link = document.querySelector('#mobileDownloadLink'); return { visible: !panel.hidden, label: link.textContent, href: link.getAttribute('href'), details: panel.textContent }; })()`);
        assert(offer.visible && /unsigned.*ipa/i.test(offer.label), 'iOS must offer the unsigned IPA');
        assert.strictEqual(offer.href, './downloads/PesoPath-unsigned.ipa');
        assert.match(offer.details, /sign.*sideload/i);
        assert.match(offer.details, /add to home screen/i);
      });
    }
    test('downloads', 'native apps, desktop browsers, and missing downloads do not show an offer', async () => {
      downloadResponse = 'available';
      for (const platform of ['ios', 'android', 'web']) {
        await navigate(platform);
        assert(await evaluate(`document.querySelector('#mobileDownloadOffer').hidden`), `${platform} must not show the mobile browser offer`);
      }
      for (const response of ['missing', 'html']) {
        downloadResponse = response;
        await navigate('android-browser');
        await wait(200);
        assert(await evaluate(`document.querySelector('#mobileDownloadOffer').hidden`), `${response} must not appear as a downloadable APK`);
      }
      downloadResponse = 'available';
    });
    test('pwa', 'the first upgrade loads current assets and remains usable offline', async () => {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: workerStub.identifier });
      serveLegacy = true;
      const base = `http://127.0.0.1:${server.address().port}/`;
      await send('Page.navigate', { url: `${base}?platform=pwa&legacy=1` });
      await until(`location.search.includes('legacy=1') && !!window.PesoPath && !!navigator.serviceWorker.controller`);
      assert(await evaluate(`caches.has('pesopath-legacy-fixture')`), 'legacy assets must be cached');
      await evaluate(`(() => {
        PesoPath.Store.reset('demo');
        const s = PesoPath.Store.get().settings;
        delete s.palette; delete s.accent;
        s.privacy = true; s.theme = 'dark'; PesoPath.Store.save();
      })()`);
      serveLegacy = false;
      await send('Page.navigate', { url: `${base}?platform=pwa&upgrade=1` });
      await until(`location.search.includes('upgrade=1') && !!window.PesoPath`);
      const result = await evaluate(`({ legacy: !!window.__legacyUiLoaded, current: !!window.PesoPath })`);
      assert(result.current, 'the upgraded application must load');
      assert(!result.legacy, 'the upgraded page must not execute the previous cached UI');
      assert(await evaluate(`(() => { const s = PesoPath.Store.get().settings; return s.theme === 'dark' && s.palette === 'classic' && s.accent === 'default'; })()`), 'old preferences must receive defaults without losing dark mode');
      await route('settings');
      await evaluate(`document.querySelector('[data-palette-choice="ember"]').click(); document.querySelector('[data-accent-choice="jade"]').click()`);
      const upgraded = `caches.has('pesopath-1.3.1').then(async (found) => found && !(await caches.has('pesopath-legacy-fixture')))`;
      for (let i = 0; i < 100 && !await evaluate(upgraded); i++) await wait(50);
      assert(await evaluate(upgraded), 'the new worker must activate');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(navigator, 'onLine', { value: false })" });
      offline = true;
      await send('Page.navigate', { url: base });
      await until(`!location.search && !navigator.onLine && !!window.PesoPath && Accounts.status.includes('Offline')`);
      const restored = await evaluate(`(async () => {
        const root = document.documentElement;
        await Promise.allSettled(document.body.getAnimations().map((animation) => animation.finished));
        return { current: !!window.PesoPath, privacy: UI.money(12345).includes('Hidden'),
          palette: root.dataset.palette, accent: root.dataset.accent, bg: getComputedStyle(document.body).backgroundColor };
      })()`);
      assert.deepStrictEqual(restored, { current: true, privacy: true, palette: 'ember', accent: 'jade', bg: 'rgb(32, 20, 16)' });
      offline = false;
    });
    const selected = process.argv.slice(2);
    for (const group of selected) if (!tests.some((item) => item.group === group)) throw new Error(`Unknown UI test group: ${group}`);
    let failures = 0;
    for (const { name, run } of tests.filter((item) => !selected.length || selected.includes(item.group))) {
      try { await run(); console.log(`PASS ${name}`); }
      catch (error) {
        failures++;
        console.error(`FAIL ${name}: ${error.message}`);
        if (socket.readyState !== WebSocket.OPEN || error.message.startsWith('DevTools timed out')) throw error;
      }
    }
    assert.deepStrictEqual(exceptions, [], 'unexpected uncaught browser exceptions');
    if (failures) throw new Error(`${failures} UI browser test(s) failed`);
    console.log('UI browser tests passed');
  } finally {
    if (send && socket && socket.readyState === WebSocket.OPEN) await send('Browser.close').catch(() => {});
    if (socket) socket.close();
    const exited = new Promise(resolve => {
      if (browser.exitCode !== null || browser.signalCode !== null) resolve(true);
      else browser.once('exit', () => resolve(true));
    });
    const waitForExit = () => Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000).unref())]);
    if (!await waitForExit()) browser.kill('SIGKILL');
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    if (!await waitForExit()) {
      browser.unref();
      throw new Error(`Browser ${browser.pid} did not exit; profile left at ${profile}`);
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
