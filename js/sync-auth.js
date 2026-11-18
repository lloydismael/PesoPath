const SyncAuth = (() => {
  const authKey = 'pesopath:auth:v1';
  const attemptKey = 'pesopath:auth:attempt';
  const verifiedKey = 'pesopath:auth:verified';
  const generationKey = 'pesopath:auth:generation';
  const lockKey = `lock:${authKey}`;
  const callbackPath = '/auth/callback.html';
  const fail = (code = 'auth') => { throw Object.assign(new Error('Sign-in could not finish.'), { code }); };
  const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
  const endpoint = (url) => `${url.protocol}//${url.host}${url.pathname}`;
  function authorizeConfig(config, platform) {
    if (!config || !platform.sha256 || !/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(config.publishableKey)) return null;
    try {
      const upstream = new URL(config.url), location = new URL(platform.location), web = new URL(config.webOrigin);
      if (config.url !== upstream.origin || upstream.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(upstream.hostname) || upstream.port) return null;
      if (config.webOrigin !== web.origin || web.protocol !== 'https:' || /(?:^|\.)github\.io$/i.test(web.hostname) || web.port) return null;
      if (platform.native) {
        if (!config.nativeIOS || !platform.nativeIOS || location.protocol !== 'capacitor:' || location.host !== 'localhost' ||
            location.username || location.password || !['', '/', '/index.html'].includes(location.pathname)) return null;
        return { url: upstream.origin, publishableKey: config.publishableKey, redirect: 'ph.pesopath.app://auth/callback' };
      }
      if (location.origin !== web.origin || !['/', '/index.html', callbackPath].includes(location.pathname)) return null;
      return { url: upstream.origin, publishableKey: config.publishableKey, redirect: web.origin + callbackPath };
    } catch { return null; }
  }

  function makeIdentity({ clientFactory, config, platform, sessionStore, callbackStore, request = fetch }) {
    const settings = authorizeConfig(config, platform);
    if (!settings || !sessionStore || !callbackStore || !platform.lock) return null;
    const listeners = new Set();
    const attemptLock = (work) => platform.lock(lockKey, 10000, work);
    const read = async (key) => parse(await sessionStore.getItem(key));
    const generation = () => sessionStore.getItem(generationKey);
    const unavailable = (error) => error?.name === 'AuthRetryableFetchError' || error?.status === 0 || error?.status === 429 || error?.status >= 500;
    const emit = () => { for (const callback of listeners) callback(); };
    const clear = async () => { await sessionStore.removeItem(verifiedKey); await sessionStore.removeItem(authKey); };
    const invalidate = async () => { await sessionStore.setItem(generationKey, platform.random()); await clear(); };
    const canDelete = config.allowDeletion === true;
    const verifierKey = authKey + '-code-verifier';
    const fetchBounded = async (input, init = {}) => {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 15000);
      try { return await request(input, { ...init, signal: abort.signal, redirect: 'error' }); }
      finally { clearTimeout(timer); }
    };
    function cleanSession(value) {
      if (typeof value?.access_token !== 'string' || typeof value?.refresh_token !== 'string' || !value.user?.id) fail();
      const { access_token, refresh_token, expires_at, expires_in, token_type, user } = value;
      return { access_token, refresh_token, expires_at, expires_in, token_type, user: { id: user.id } };
    }
    const makeClient = (key, storage, lock) => clientFactory(settings.url, settings.publishableKey, {
      auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: false,
        storageKey: key, storage, ...(lock && { lock, lockAcquireTimeout: 10000 }) },
      global: { fetch: fetchBounded },
      realtime: { transport: platform.webSocket },
    });
    const client = makeClient(authKey, {
      getItem: (key) => key === authKey ? sessionStore.getItem(key) : null,
      async setItem(key, value) {
        if (key !== authKey) return;
        const saved = await read(verifiedKey);
        const session = cleanSession(parse(value));
        if (saved?.owner !== session.user.id) fail();
        await sessionStore.setItem(key, JSON.stringify(session));
      },
      async removeItem(key) { if (key === authKey) await invalidate(); },
    }, platform.lock);
    client.auth.onAuthStateChange?.((event) => { if (event === 'SIGNED_OUT') setTimeout(emit, 0); });
    platform.onSessionChange?.(emit);

    function flowClient(verifier = null) {
      const key = `${authKey}:flow:${platform.random()}`;
      const values = new Map(verifier ? [[key + '-code-verifier', verifier]] : []);
      const storage = { getItem: (name) => values.get(name) ?? null, setItem: (name, value) => values.set(name, value), removeItem: (name) => values.delete(name) };
      const flow = makeClient(key, storage);
      return { flow, verifier: () => values.get(key + '-code-verifier') };
    }
    async function current() {
      const stamp = await generation();
      const saved = await read(verifiedKey), cached = await read(authKey);
      if (!saved?.owner || cached?.user?.id !== saved.owner) return null;
      const result = await client.auth.getSession();
      if (stamp !== await generation() || (await read(verifiedKey))?.owner !== saved.owner) return null;
      if (result.error && unavailable(result.error)) return saved;
      if (result.error || result.data.session?.user?.id !== saved.owner) {
        await attemptLock(async () => {
          if (stamp === await generation() && cached.access_token === (await read(authKey))?.access_token) await invalidate();
        });
        return null;
      }
      return saved;
    }
    const postRpc = (name, token, args) => fetchBounded(`${settings.url}/rest/v1/rpc/${name}`, {
      method: 'POST', cache: 'no-store', headers: { Authorization: `Bearer ${token}`, apikey: settings.publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    });
    function rpcFor(owner) {
      return { async rpc(name, args = {}) {
        if (!['budget_bootstrap', 'budget_create', 'budget_apply', 'budget_pull'].includes(name)) fail('protocol');
        const user = await current();
        if (user?.owner !== owner) return { status: 401, error: { code: '42501' } };
        const session = await read(authKey);
        if (session?.user?.id !== owner || !session.access_token) return { status: 401, error: { code: '42501' } };
        const response = await postRpc(name, session.access_token, args);
        const value = await response.json().catch(() => null);
        if (response.status === 401 || response.status === 403 || ['42501', 'PGRST301', 'PGRST303'].includes(value?.code)) {
          await attemptLock(async () => {
            const latest = await read(authKey);
            if (latest?.access_token === session.access_token && latest.user?.id === owner) await invalidate();
          });
        }
        return response.ok ? { status: response.status, data: value } : { status: response.status, error: value || {} };
      } };
    }
    async function deleteAccount(token) {
      let response;
      try { response = await postRpc('budget_delete_account', token, {}); }
      catch { fail('network'); }
      if (response.status === 401 || response.status === 403) fail('reauth');
      if (!response.ok || await response.json().catch(() => null) !== true) fail('network');
    }
    async function finishCallback(value) {
      let url;
      try { url = new URL(value); } catch { fail(); }
      if (endpoint(url) !== settings.redirect || url.username || url.password || url.hash) fail();
      const attempt = await attemptLock(async () => {
        const pending = parse(await callbackStore.getItem(attemptKey));
        if (!pending || pending.generation !== await generation()) fail();
        const verifier = await callbackStore.getItem(verifierKey);
        await callbackStore.removeItem(attemptKey);
        await callbackStore.removeItem(verifierKey);
        if (!verifier || platform.now() - pending.start > 600000 || platform.now() < pending.start) fail();
        return { ...pending, verifier };
      });
      const query = url.searchParams;
      if (query.has('error') && !query.has('code')) return null;
      const code = query.get('code');
      if (query.getAll('code').length !== 1 || !code || code.length > 2048 || [...query.keys()].some((key) => key !== 'code')) fail();
      const { flow } = flowClient(attempt.verifier);
      const result = await flow.auth.exchangeCodeForSession(code);
      if (result.error || !result.data.session?.access_token) fail();
      const session = cleanSession(result.data.session);
      const checked = await flow.auth.getUser(session.access_token);
      const user = checked.data?.user;
      if (checked.error || !user?.id || user.id !== session.user.id) fail();
      const verified = { owner: user.id, email: typeof user.email === 'string' ? user.email : '' };
      const published = await attemptLock(async () => {
        if (attempt.generation !== await generation()) fail();
        if (attempt.owner) {
          if (!canDelete || user.id !== attempt.owner || (await read(verifiedKey))?.owner !== attempt.owner) fail('reauth');
          await deleteAccount(session.access_token);
          await invalidate();
          await platform.onDeleted?.(user.id);
          return { deleted: true };
        }
        await sessionStore.setItem(generationKey, platform.random());
        await sessionStore.setItem(authKey, JSON.stringify(session));
        await sessionStore.setItem(verifiedKey, JSON.stringify(verified));
        return verified;
      });
      emit();
      return published;
    }
    const clearPending = (pending) => attemptLock(async () => {
      if (await callbackStore.getItem(attemptKey) !== pending) return;
      await callbackStore.removeItem(attemptKey);
      await callbackStore.removeItem(verifierKey);
    });
    let opening = false;
    async function open(owner) {
      if (opening) return null;
      opening = true;
      let pending;
      try {
        const { flow, verifier } = flowClient();
        const result = await flow.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: settings.redirect, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } } });
        if (result.error || !result.data.url || !verifier()) fail();
        const url = new URL(result.data.url);
        if (endpoint(url) !== `${settings.url}/auth/v1/authorize` || url.username || url.password || url.hash ||
            url.searchParams.get('redirect_to') !== settings.redirect || url.searchParams.get('code_challenge_method')?.toLowerCase() !== 's256' || !url.searchParams.get('code_challenge')) fail();
        await attemptLock(async () => {
          if (owner && owner !== (await read(verifiedKey))?.owner) fail('reauth');
          pending = JSON.stringify({ start: platform.now(), generation: await generation(), owner, id: platform.random() });
          await callbackStore.setItem(verifierKey, verifier());
          await callbackStore.setItem(attemptKey, pending);
        });
        const callback = await platform.openSignIn(url.href);
        if (callback) return await finishCallback(callback);
        if (platform.native) await clearPending(pending);
        return null;
      } catch (error) {
        if (pending) await clearPending(pending);
        throw error;
      } finally { opening = false; }
    }
    async function signOut(beforeClear, expectedOwner) {
      await attemptLock(async () => {
        if (expectedOwner && (await read(verifiedKey))?.owner !== expectedOwner) fail('stale');
        await beforeClear?.();
        await invalidate();
        await callbackStore.removeItem(attemptKey);
        await callbackStore.removeItem(verifierKey);
      });
      emit();
    }
    return { rpcFor, current, signIn: () => open(null), finishCallback, signOut, onChange: (fn) => listeners.add(fn),
      reauthenticate: canDelete ? async (expectedOwner) => {
        const user = await current();
        if (!user || (expectedOwner && expectedOwner !== user.owner)) fail('reauth');
        return open(user.owner);
      } : null };
  }

  async function consumeCallback({ href, replace, finish }) {
    const url = new URL(href);
    replace(url.pathname);
    return finish(url.href);
  }
  return { authorizeConfig, makeIdentity, consumeCallback };
})();
if (typeof module !== 'undefined') module.exports = SyncAuth;
