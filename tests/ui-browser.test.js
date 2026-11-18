// Run with Node 22+ and Chrome/Edge: node tests/ui-browser.test.js [modal|display|calendar|charts|layout|portrait|pwa|downloads]...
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
  let serveLegacy = false, offline = false, downloadResponse = 'available';
  const downloadRequests = [];
  const previousVersion = '1.2.7', currentVersion = '1.2.8';
  const legacyWorker = `
    const CACHE = 'pesopath-${previousVersion}';
    self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './css/styles.css?v=${previousVersion}', './js/ui.js?v=${previousVersion}'])).then(() => self.skipWaiting())));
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
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      if (serveLegacy && pathname === '/index.html') res.end(data.toString().replace(/(\.(?:css|js))\?v=[^"']+/g, `$1?v=${previousVersion}`));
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
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages[0].webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let nextId = 0;
    const pending = new Map();
    const exceptions = [];
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) {
        if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
        return;
      }
      const call = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
    };
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const platform = new URLSearchParams(location.search).get('platform') || (location.hash === '#/offline-check' ? 'pwa' : null);
      if (platform === 'ios' || platform === 'ios-browser') Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
      if (platform === 'android' || platform === 'android-browser') Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14; Pixel) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' });
      if (platform === 'ipad-browser') {
        Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15' });
        Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
      }
      if (platform === 'ios' || platform === 'android') window.Capacitor = { getPlatform: () => platform, isNativePlatform: () => true };
      if (platform !== 'pwa' && 'serviceWorker' in navigator) Object.defineProperty(navigator, 'serviceWorker', { value: { register: () => Promise.resolve() } });
    })()` });

    let navigation = 0;
    async function navigate(platform, width = 320, height = 568, mobile = true) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
      const marker = `case=${++navigation}`;
      await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?platform=${platform}&${marker}#/dashboard` });
      for (let i = 0; i < 100 && !await evaluate(`location.search.includes('${marker}') && !!window.PesoPath`); i++) await wait(50);
      await evaluate(`(() => {
        PesoPath.Store.reset('demo');
        if (UI.isModalOpen()) UI.closeModal();
        PesoPath.render();
      })()`);
      await wait(100);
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
    async function touchPan(x, from, to) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from, id: 0 }] });
      for (let i = 1; i <= 8; i++) {
        await wait(20);
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from + (to - from) * i / 8, id: 0 }] });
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
            hasData: !!document.querySelector('.chart-data') };
        })()`);
        assert.match(result.title, /Hidden/, 'chart tooltip exposed an amount');
        assert.strictEqual(result.center, 'Hidden', 'chart center exposed an amount');
        assert.strictEqual(result.filter, 'none', 'the Hidden label must remain readable');
        assert(result.labelSize >= 12, `chart label is only ${result.labelSize.toFixed(1)}px`);
        assert(result.hasData, 'chart data must have a readable text alternative');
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
        for (const name of ['dashboard', 'transactions', 'budget', 'debts', 'installments', 'goals', 'bills', 'reports', 'accounts', 'settings', 'more']) {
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
        assert.match(tabs[1].name, /transactions/i);
        assert.match(tabs[3].name, /installments/i);
        assert.strictEqual(tabs[1].current, 'page');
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
          const plans = await (${go})('installments');
          const activity = await (${go})('transactions', true);
          return { plans, activity };
        })()`);
        assert.deepStrictEqual([change.plans.route, change.plans.moving], ['installments', 1]);
        assert.deepStrictEqual([change.activity.route, change.activity.moving, change.activity.focused], ['transactions', 1, true]);
        assert((await settle()).aligned, 'the indicator must settle on Activity');
        await evaluate(`history.back()`);
        await when(`document.querySelector('#view').dataset.route === 'installments'`);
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
      assert.match(desktop.demo, /Demo mode.*Sample data/);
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
      await send('Page.reload');
      for (let i = 0; i < 100 && !await evaluate(`!!document.querySelector('#pinForm')`); i++) await wait(50);
      await key('Escape');
      assert(await evaluate(`!!document.querySelector('#pinForm')`), 'PIN must not be dismissible');
      await evaluate(`document.querySelector('#pinForm input').value = '1234'; document.querySelector('#pinForm').requestSubmit()`);
      await wait(100);
      const welcome = await evaluate(`({ open: UI.isModalOpen(), title: document.querySelector('#modalTitle').textContent, focus: document.activeElement.matches('#modal .modal') })`);
      assert(welcome.open && welcome.title.includes('Welcome'), 'unlock must open the welcome dialog');
      assert(welcome.focus, 'welcome must not reopen the keyboard');
      await evaluate(`document.querySelector('[data-w="demo"]').click()`);
      assert(!await evaluate(`UI.isModalOpen()`), 'welcome choice must close the dialog');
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
    test('display', 'switching theme in the iOS header preserves an unsaved Settings draft', async () => {
      await navigate('ios', 393, 852);
      await route('settings');
      const draft = await evaluate(`(() => { document.querySelector('#settingsForm input[name="name"]').value = 'Unsaved synthetic value'; document.querySelector('#iosThemeBtn').click(); return document.querySelector('#settingsForm input[name="name"]').value; })()`);
      assert.strictEqual(draft, 'Unsaved synthetic value');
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
      await send('Page.reload');
      for (let i = 0; i < 100 && !await evaluate(`!!window.PesoPath && document.documentElement.dataset.theme === 'dark'`); i++) await wait(50);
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
      await send('Page.reload');
      for (let i = 0; i < 100 && !await evaluate(`document.querySelector('#settingsSurfaceStyle')?.value === 'solid'`); i++) await wait(40);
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
      await send('Page.reload');
      for (let i = 0; i < 100 && !await evaluate(`document.querySelector('[data-accent-choice="cobalt"]')?.getAttribute('aria-pressed') === 'true'`); i++) await wait(40);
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
        const s = PesoPath.Store.get();
        Object.assign(s.settings, { privacy: true, theme: 'dark', palette: 'lagoon', accent: 'iris' });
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
        const restored = JSON.stringify(PesoPath.Store.get()) === expected;
        const legacy = JSON.parse(json);
        for (const key of ['surfaceStyle', 'reduceMotion', 'palette', 'accent']) delete legacy.settings[key];
        const click = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {
          if (this.type !== 'file') return click.call(this);
          const data = new DataTransfer(); data.items.add(new File([JSON.stringify(legacy)], 'legacy-backup.json', { type: 'application/json' }));
          this.files = data.files; this.dispatchEvent(new Event('change'));
        };
        document.querySelector('[data-action="importJson"]').click();
        HTMLInputElement.prototype.click = click;
        await new Promise((resolve) => setTimeout(resolve, 150));
        const snapshot = () => {
          const { theme, palette, accent, privacy, surfaceStyle, reduceMotion } = PesoPath.Store.get().settings;
          return { theme, palette, accent, privacy, surfaceStyle, reduceMotion, opening: PesoPath.Store.get().accounts[0].opening };
        };
        const legacyState = snapshot();
        Object.assign(legacy.settings, { palette: 'constructor', accent: ['cobalt'] });
        PesoPath.Store.replace(legacy);
        return { restored, containsAmount: JSON.parse(json).accounts[0].opening === 12345.67,
          legacy: legacyState, invalid: snapshot() };
      })()`);
      assert(result.restored, 'backup must restore the original data');
      assert(result.containsAmount, 'privacy mode must not corrupt exported data');
      const defaults = { theme: 'dark', palette: 'classic', accent: 'default', privacy: true, surfaceStyle: 'auto', reduceMotion: false, opening: 12345.67 };
      assert.deepStrictEqual(result.legacy, defaults);
      assert.deepStrictEqual(result.invalid, defaults);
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
    test('layout', 'route motion plays on navigation but does not replay when filtering', async () => {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      try {
        await navigate('web');
        const result = await evaluate(`(async () => {
          const view = document.querySelector('#view'), before = view.firstElementChild;
          const tab = document.querySelector('#bottomNav [href="#/transactions"]'); tab.focus();
          const entered = await (${inspectRouteMotion})('transactions');
          const animated = entered[0]?.effect.getKeyframes();
          const moved = animated?.some(({ transform }) => transform && transform !== 'none' && /[1-9]/.test(transform));
          const replaced = !before.isConnected && view.children.length === 1;
          const focus = document.activeElement === tab;
          const filter = document.querySelector('[data-filter="type"]');
          filter.value = 'income';
          filter.dispatchEvent(new Event('change', { bubbles: true }));
          const updated = document.querySelector('#view').getAnimations({ subtree: true }).filter((a) => a.animationName);
          return { entered: entered.map((a) => a.animationName), replayed: updated.some((a) => !entered.includes(a)),
            moved: !!moved, replaced, focus, filtered: document.querySelector('[data-filter="type"]').value };
        })()`);
        assert.strictEqual(result.entered.length, 1, 'navigation must start one route animation');
        assert(!result.replayed, 'filtering must not start another entrance');
        assert(result.moved && result.replaced, 'the new route should glide in with no outgoing page');
        assert(result.focus, 'navigation must keep the focused tab');
        assert.strictEqual(result.filtered, 'income');
      } finally { await send('Emulation.setEmulatedMedia', { features: [] }); }
    });
    test('layout', 'leaving a transaction search does not restore focus to the old route', async () => {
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
    test('layout', 'either motion preference prevents route and sheet movement', async () => {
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
    test('sync', 'opt-in cloud workspace preserves Guest and atomically queues a debt payment', async () => {
      await navigate('browser');
      await evaluate(`(async () => {
        PesoPath.Store.reset('empty');
        PesoPath.Store.get().settings.monthlyIncome = 1234;
        PesoPath.Store.get().settings.privacy = true;
        PesoPath.Store.save();
        const source = PesoPath.Store.get();
        const loan = { id: 'loan', name: 'Sample loan', type: 'personal_loan', balance: 1000, apr: 0, minPayment: 100, dueDay: 5 };
        const cloud = SyncData.projectBudget({ ...source, debts: [loan], bills: [{ id: 'utility', name: 'Water', amount: 30, accountId: 'cash', dueDay: 18 }], accounts: [{ id: 'cash', name: 'Cloud Cash', opening: 3000, type: 'cash' }], settings: { ...source.settings, monthlyIncome: 4321 } });
        const history = [{ rev: 1, records: cloud.map((r) => ({ ...r, rev: 1 })) }];
        window.testSync = { uploaded: 0, bootstraps: 0, applied: [], guestBefore: localStorage.getItem('pesopath:v1'), history, offline: false };
        let signedIn = false;
        const identity = {
          async current() { return signedIn ? { owner: 'sync-test', email: 'sample@example.test' } : null; },
          async signIn() { signedIn = true; return this.current(); }, async signOut(forget) { await forget(); signedIn = false; }, onChange() {},
        };
        const transport = {
          async bootstrap() { testSync.bootstraps++; return { hasWorkspace: true, revision: history.length }; },
          async create() { testSync.uploaded++; throw new Error('No create expected'); },
          async pull(after, through = history.length) { if (testSync.offline) throw Object.assign(new Error('Offline'), { code: 'network' }); return { batches: history.slice(after, through), hasMore: false }; },
          async apply(batch) {
            if (testSync.offline) throw Object.assign(new Error('Offline'), { code: 'network' });
            testSync.applied.push(batch);
            const rev = history.length + 1;
            history.push({ rev, records: batch.changes.map(({ expectedRev, ...r }) => ({ ...r, rev })) });
            return { id: batch.id, rev };
          },
        };
        window.accountTestOptions = { identity, transportFor: () => transport, cache: await SyncCache.openSyncCache(indexedDB) };
        await PesoPath.enableAccountSync(accountTestOptions);
      })()`);
      await route('settings');
      const until = async (expression) => { for (let i = 0; i < 80; i++) { if (await evaluate(expression)) return; await wait(25); } throw new Error('Timed out waiting for ' + expression); };
      assert.equal(await evaluate(`testSync.bootstraps`), 0);
      await evaluate(`document.querySelector('[data-action="syncSignIn"]').click()`);
      await until(`!!document.querySelector('[data-action="syncOpen"]')`);
      assert.equal(await evaluate(`PesoPath.Store.get().settings.monthlyIncome`), 1234);
      assert.equal(await evaluate(`testSync.uploaded`), 0);
      await evaluate(`document.querySelector('[data-action="syncOpen"]').click()`);
      await until(`PesoPath.Store.get().settings.monthlyIncome === 4321`);
      assert.equal(await evaluate(`PesoPath.Store.get().settings.privacy`), true);
      assert.equal(await evaluate(`localStorage.getItem('pesopath:v1') === testSync.guestBefore`), true);
      await route('debts');
      await evaluate(`document.querySelector('[data-action="payDebt"][data-id="loan"]').click(); document.querySelector('#mform button[type="submit"]').click()`);
      await until(`testSync.applied.length === 1`);
      assert.deepEqual(await evaluate(`testSync.applied[0].changes.map((r) => r.kind).sort()`), ['debts', 'transactions']);
      assert.equal(await evaluate(`PesoPath.Store.get().debts[0].balance`), 900);
      await evaluate(`document.querySelector('[data-action="editDebt"][data-id="loan"]').click(); document.querySelector('#mform [name="name"]').value = 'Unsaved edit'`);
      await evaluate(`testSync.history.push({ rev: 3, records: [{ kind: 'debts', id: 'loan', rev: 3, data: { name: 'Remote edit', type: 'personal_loan', balance: 875, apr: 0, minPayment: 100, dueDay: 5 } }] }); window.dispatchEvent(new Event('online'));`);
      await until(`PesoPath.Store.get().debts[0].name === 'Remote edit'`);
      assert.equal(await evaluate(`document.querySelector('#mform [name="name"]').value`), 'Unsaved edit');
      await evaluate(`document.querySelector('#mform button[type="submit"]').click()`);
      await until(`document.querySelector('#toast').textContent.includes('review')`);
      assert.equal(await evaluate(`document.querySelector('#mform [name="name"]').value`), 'Unsaved edit');
      assert.equal(await evaluate(`PesoPath.Store.get().debts[0].balance`), 875);
      await evaluate(`document.querySelector('#mform [data-close]').click(); testSync.offline = true; document.querySelector('[data-action="payDebt"][data-id="loan"]').click(); document.querySelector('#mform button[type="submit"]').click()`);
      await until(`PesoPath.Store.get().debts[0].balance === 775`);
      await route('settings');
      assert.equal(await evaluate(`['importJson', 'resetDemo', 'resetEmpty'].every((action) => !document.querySelector('[data-action="' + action + '"]'))`), true);
      await evaluate(`(async () => {
        const frame = document.createElement('iframe'); frame.hidden = true;
        const loaded = new Promise((resolve) => { frame.onload = resolve; });
        frame.src = '/?platform=browser#/debts'; document.body.appendChild(frame); await loaded;
        window.second = frame.contentWindow;
        await second.PesoPath.enableAccountSync(accountTestOptions);
        second.document.querySelector('[data-action="editDebt"][data-id="loan"]').click();
        window.oldSubmit = second.document.querySelector('#mform button[type="submit"]');
      })()`);
      assert.equal(await evaluate(`second.PesoPath.Store.get().debts[0].balance`), 775);
      await evaluate(`document.querySelector('[data-action="syncSignOut"]').click()`);
      await until(`!!document.querySelector('[data-action="syncExport"]')`);
      assert.equal(await evaluate(`PesoPath.Store.get().settings.monthlyIncome`), 4321, 'pending edits keep the cloud budget active until confirmed');
      await evaluate(`document.querySelector('[data-action="syncDiscard"]').click()`);
      await until(`PesoPath.Store.get().settings.monthlyIncome === 1234 && second.PesoPath.Store.get().settings.monthlyIncome === 1234`);
      assert.equal(await evaluate(`second.document.querySelector('#modal').hidden && !oldSubmit.isConnected`), true, 'the other view must close its stale edit form');
      assert.equal(await evaluate(`localStorage.getItem('pesopath:v1') === testSync.guestBefore`), true);
      await evaluate(`testSync.offline = false; document.querySelector('[data-action="syncSignIn"]').click()`);
      await until(`!!document.querySelector('[data-action="syncOpen"]:enabled')`);
      await evaluate(`document.querySelector('[data-action="syncOpen"]').click()`);
      await until(`PesoPath.Store.inAccount()`);
      await route('bills');
      await evaluate(`document.querySelector('[data-action="payBill"][data-id="utility"]').click()`);
      await until(`testSync.applied.length === 2`);
      await route('transactions');
      await evaluate(`document.querySelector('[data-action="delTx"][data-id="' + testSync.applied[1].changes.find((row) => row.kind === 'transactions').id + '"]').click(); document.querySelector('[data-yes]').click()`);
      await until(`testSync.applied.length === 3`);
      assert.deepEqual(await evaluate(`testSync.applied.slice(1).map((batch) => batch.changes.map((record) => record.kind).sort())`), [['bills', 'transactions'], ['bills', 'transactions']]);
      assert.deepEqual(await evaluate(`PesoPath.Store.get().bills[0].paid`), {});
    });
    test('sync', 'retrying an interrupted initial create uses the same receipt and never uploads demo data', async () => {
      await navigate('browser');
      await evaluate(`(async () => {
        window.testCreate = { batches: [], bootstraps: 0, cancel: true };
        const identity = { current: async () => testCreate.session || null, signIn: async () => testCreate.cancel ? null : (testCreate.session = { owner: 'create-test' }), signOut: async (forget) => { await forget(); testCreate.session = null; } };
        const transport = {
          async bootstrap() { testCreate.bootstraps++; return { hasWorkspace: !!testCreate.batches.length, revision: testCreate.batches.length ? 1 : 0 }; },
          async create(batch) {
            testCreate.batches.push(batch);
            if (testCreate.batches.length === 1) throw Object.assign(new Error('Lost response'), { code: 'network' });
            return { id: batch.id, rev: 1 };
          },
          async pull() { return { batches: [{ rev: 1, records: testCreate.batches[0].changes.map(({ expectedRev, ...record }) => ({ ...record, rev: 1 })) }], hasMore: false }; },
        };
        await PesoPath.enableAccountSync({ identity, transportFor: () => transport, cache: await SyncCache.openSyncCache(indexedDB) });
      })()`);
      await route('settings');
      const until = async (expression) => { for (let i = 0; i < 80; i++) { if (await evaluate(expression)) return; await wait(25); } throw new Error('Timed out waiting for ' + expression); };
      const click = (action) => evaluate(`document.querySelector('[data-action="${action}"]').click()`);
      await click('syncSignIn');
      await until(`!document.querySelector('[data-action="syncSignIn"]').disabled`);
      assert.equal(await evaluate(`testCreate.bootstraps`), 0);
      assert.equal(await evaluate(`PesoPath.Store.get().settings.onboard.demo`), true);
      await evaluate(`testCreate.cancel = false`);
      await click('syncSignIn');
      await until(`!!document.querySelector('[data-action="syncBlank"]:enabled')`);
      assert.equal(await evaluate(`!!document.querySelector('[data-action="syncUpload"]')`), false);
      await click('syncBlank');
      await until(`testCreate.batches.length === 1 && !!document.querySelector('[data-action="syncBlank"]:enabled')`);
      await evaluate(`window.dispatchEvent(new Event('online'))`);
      await until(`testCreate.bootstraps === 2`);
      await until(`!!document.querySelector('[data-action="syncBlank"]:enabled')`);
      await click('syncBlank');
      await until(`testCreate.batches.length === 2 && PesoPath.Store.inAccount()`);
      assert.deepEqual(await evaluate(`testCreate.batches[0]`), await evaluate(`testCreate.batches[1]`));
      assert.equal(await evaluate(`PesoPath.Store.get().transactions.length`), 0);
      assert.equal(await evaluate(`JSON.parse(localStorage.getItem('pesopath:v1')).settings.onboard.demo`), true);
    });
    test('sync', 'guest upload consent stays with the account shown when the dialog opened', async () => {
      await navigate('browser');
      await route('settings');
      await evaluate(`(async () => {
        PesoPath.Store.reset('empty');
        window.consentTest = { owner: 'first-owner', uploads: 0 };
        const identity = { current: async () => ({ owner: consentTest.owner, email: consentTest.owner }), onChange: (fn) => { consentTest.changed = fn; } };
        const transportFor = () => ({ bootstrap: async () => ({ hasWorkspace: false }), async create() { consentTest.uploads++; } });
        await PesoPath.enableAccountSync({ identity, transportFor, cache: await SyncCache.openSyncCache(indexedDB) });
      })()`);
      await evaluate(`document.querySelector('[data-action="syncUpload"]').click()`);
      await evaluate(`window.confirmUpload = [...document.querySelectorAll('#modalBody button')].find((el) => el.textContent === 'Upload my budget'); consentTest.owner = 'second-owner'; consentTest.changed()`);
      const switched = `document.querySelector('#accountSync').textContent.includes('second-owner') && !document.querySelector('[data-action="syncUpload"]').disabled`;
      for (let i = 0; i < 50 && !await evaluate(switched); i++) await wait(20);
      assert(await evaluate(switched), 'new account must be visible before returning to the old dialog');
      await evaluate(`confirmUpload.click()`);
      await wait(200);
      assert.equal(await evaluate(`consentTest.uploads`), 0);
    });
    test('sync', 'native account deletion immediately switches the matching budget to Guest', async () => {
      await navigate('ios');
      await evaluate(`(async () => {
        PesoPath.Store.reset('empty');
        const cache = await SyncCache.openSyncCache(indexedDB);
        const lease = await cache.activate('delete-test');
        await cache.commit(lease.owner, lease.epoch, (j) => { j.activated = true; });
        const identity = { current: async () => ({ owner: 'delete-test' }), onChange() {},
          async reauthenticate() { await cache.removeOwner('delete-test'); return { deleted: true }; } };
        await PesoPath.enableAccountSync({ identity, transportFor: () => ({ pull: async () => ({ batches: [], hasMore: false }) }), cache });
      })()`);
      assert(await evaluate(`PesoPath.Store.inAccount()`));
      await route('settings');
      await evaluate(`document.querySelector('[data-action="syncDelete"]').click(); document.querySelector('[data-action="syncConfirmDelete"]').click()`);
      await wait(200);
      assert.equal(await evaluate(`PesoPath.Store.inAccount()`), false);
    });
    test('sync-storage', 'forgetting a deleted account does not evict a different active account', async () => {
      await navigate('browser');
      const result = await evaluate(`(async () => {
        const cache = await SyncCache.openSyncCache(indexedDB);
        const old = await cache.activate('deleted-owner');
        await cache.commit(old.owner, old.epoch, (journal) => { journal.records.push({ kind: 'budgets', id: 'food', data: 100 }); });
        const other = await cache.activate('different-owner');
        await cache.removeOwner('deleted-owner');
        const remains = (await cache.active()).epoch === other.epoch;
        const reopened = await cache.activate('deleted-owner');
        const records = (await cache.read(reopened.owner, reopened.epoch)).records;
        cache.close();
        return { remains, records };
      })()`);
      assert.deepEqual(result, { remains: true, records: [] });
    });
    test('sync-storage', 'IndexedDB rolls back budget and queue together and fences an old workspace', async () => {
      await navigate('browser');
      const result = await evaluate(`(async () => {
        const cache = await SyncCache.openSyncCache(indexedDB);
        const a = await cache.activate('ownerA');
        await cache.commit('ownerA', a.epoch, (j) => { j.records.push({ kind: 'budgets', id: 'food', data: 100 }); });
        try { await cache.commit('ownerA', a.epoch, (j) => { j.records[0].data = 999; j.pending.push({ id: 'partial' }); throw new Error('cancel'); }); } catch {}
        const after = await cache.read('ownerA', a.epoch);
        const b = await cache.activate('ownerB');
        const isolated = (await cache.read('ownerB', b.epoch)).records.length === 0;
        let oldCommitDenied = false;
        try { await cache.commit('ownerA', a.epoch, (j) => { j.records = []; }); } catch (err) { oldCommitDenied = err.code === 'workspace'; }
        await cache.forget('ownerB', b.epoch);
        const next = await cache.activate('ownerA');
        return { value: after.records[0].data, pending: after.pending.length, isolated, oldCommitDenied, retained: (await cache.read('ownerA', next.epoch)).records[0].data };
      })()`);
      assert.deepStrictEqual(result, { value: 100, pending: 0, isolated: true, oldCommitDenied: true, retained: 100 });
    });
    test('pwa', 'the first upgrade loads current assets and remains usable offline', async () => {
      serveLegacy = true;
      const base = `http://127.0.0.1:${server.address().port}/`;
      await send('Page.navigate', { url: `${base}?platform=pwa&legacy=1` });
      for (let i = 0; i < 100 && !await evaluate(`!!navigator.serviceWorker.controller`); i++) await wait(50);
      assert(await evaluate(`!!navigator.serviceWorker.controller`), 'legacy worker must control the test page');
      assert(await evaluate(`caches.has('pesopath-${previousVersion}')`), 'legacy assets must be cached');
      await evaluate(`(() => {
        PesoPath.Store.reset('demo');
        const s = PesoPath.Store.get().settings;
        delete s.palette; delete s.accent;
        s.privacy = true; s.theme = 'dark'; PesoPath.Store.save();
      })()`);
      serveLegacy = false;
      await send('Page.navigate', { url: `${base}?platform=pwa&upgrade=1` });
      for (let i = 0; i < 100 && !await evaluate(`location.search.includes('upgrade=1') && !!window.PesoPath`); i++) await wait(50);
      const result = await evaluate(`({ legacy: !!window.__legacyUiLoaded, current: !!window.PesoPath })`);
      assert(result.current, 'the upgraded application must load');
      assert(!result.legacy, 'the upgraded page must not execute the previous cached UI');
      assert(await evaluate(`(() => { const s = PesoPath.Store.get().settings; return s.theme === 'dark' && s.palette === 'classic' && s.accent === 'default'; })()`), 'old preferences must receive defaults without losing dark mode');
      await route('settings');
      await evaluate(`document.querySelector('[data-palette-choice="ember"]').click(); document.querySelector('[data-accent-choice="jade"]').click()`);
      const upgraded = `caches.has('pesopath-${currentVersion}').then(async (found) => found && !(await caches.has('pesopath-${previousVersion}')))`;
      for (let i = 0; i < 100 && !await evaluate(upgraded); i++) await wait(50);
      assert(await evaluate(upgraded), 'the new worker must activate');
      offline = true;
      await send('Page.navigate', { url: `${base}index.html#/offline-check` });
      for (let i = 0; i < 100 && !await evaluate(`location.hash === '#/offline-check' && !!window.PesoPath`); i++) await wait(50);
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
      catch (error) { failures++; console.error(`FAIL ${name}: ${error.message}`); }
    }
    assert.deepStrictEqual(exceptions, [], 'unexpected uncaught browser exceptions');
    if (failures) throw new Error(`${failures} UI browser test(s) failed`);
    console.log('UI browser tests passed');
  } finally {
    if (send && socket && socket.readyState === WebSocket.OPEN) await send('Browser.close').catch(() => {});
    if (socket) socket.close();
    if (browser.exitCode === null && browser.signalCode === null) await new Promise((resolve) => browser.once('exit', resolve));
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
