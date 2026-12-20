// Used by browser tests and the loopback preview to exercise the bundled SDK without a live project.
(() => {
  const params = new URLSearchParams(location.search);
  const platform = params.get('platform');
  const origin = 'https://peso-test.invalid';
  const user = { id: '00000000-0000-4000-a000-000000000001', email: 'member@example.test', aud: 'authenticated' };
  if (params.has('other')) { user.id = '00000000-0000-4000-a000-000000000002'; user.email = 'other@example.test'; }
  const rowKey = params.has('other') ? 'fixture-other' : 'fixture-row';
  const token = { user, access_token: 'synthetic', refresh_token: 'synthetic', expires_in: 3600, token_type: 'bearer' };
  if (params.has('offline')) Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  const fetchApp = window.fetch;
  window.fetch = async (input, options) => {
    const url = new URL(input.url || input, location.href);
    if (url.origin !== origin) return fetchApp(input, options);
    if (!navigator.onLine) throw new TypeError('Offline');
    const method = options?.method || 'GET';
    if (url.pathname.endsWith('/user')) return Response.json(user);
    if (url.pathname.endsWith('/signup')) return Response.json(user);
    if (url.pathname.endsWith('/token')) {
      if (JSON.parse(options.body).password === 'incorrect') return Response.json({ message: 'Invalid login' }, { status: 400 });
      return Response.json(token);
    }
    if (url.pathname.endsWith('/recover') || url.pathname.endsWith('/logout')) return Response.json({});
    if (url.pathname.endsWith('/rpc/peso_delete_account')) {
      const row = JSON.parse(sessionStorage.getItem(rowKey));
      if (method !== 'POST' || !row || JSON.parse(options.body).expected_revision !== row.revision) return Response.json(false);
      sessionStorage.removeItem(rowKey);
      return Response.json(true);
    }
    if (!url.pathname.endsWith('/peso_workspaces')) throw new Error('Unexpected request');
    const row = JSON.parse(sessionStorage.getItem(rowKey));
    if (method !== 'POST' && url.searchParams.get('owner_id') !== 'eq.' + user.id) throw new Error('Wrong workspace owner');
    if (method === 'GET') {
      const since = Number(url.searchParams.get('revision')?.slice(3) || 0);
      return Response.json(row && row.revision > since ? [row] : []);
    }
    const { payload, owner_id } = JSON.parse(options.body);
    if (method === 'POST' && owner_id !== user.id) throw new Error('Wrong insert owner');
    if (method === 'PATCH' && url.searchParams.get('revision') !== 'eq.' + row?.revision) return Response.json([]);
    const revision = (row?.revision || 0) + 1;
    sessionStorage.setItem(rowKey, JSON.stringify({ revision, payload }));
    return Response.json([{ revision }]);
  };
  if (params.has('native')) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
  if (window.Capacitor) {
    window.Capacitor.Plugins = {
      PesoPathAuth: {
        getItem: async ({ key }) => ({ value: sessionStorage.getItem('fixture-keychain:' + key) }),
        setItem: async ({ key, value }) => sessionStorage.setItem('fixture-keychain:' + key, value),
        removeItem: async ({ key }) => sessionStorage.removeItem('fixture-keychain:' + key),
      },
      App: { addListener(event, fn) { window.fixtureCallback = fn; }, getLaunchUrl: async () => undefined },
      Browser: { close: async () => {}, open: async ({ url }) => { window.fixtureProvider = new URL(url); } },
    };
  }
  if (platform && platform !== 'account' && !params.has('offline')) {
    const timer = setInterval(() => {
      if (window.PesoPath) return clearInterval(timer);
      const login = document.querySelector('[data-account-action="login"]');
      if (!login) return;
      clearInterval(timer);
      login.click();
      document.querySelector('#accountEmail').value = user.email;
      document.querySelector('#accountPassword').value = 'test-only';
      document.querySelector('#accountGate form').requestSubmit();
    }, 25);
  }
})();
