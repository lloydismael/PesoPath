const PesoPathSignIn = (() => {
  function nativeAdapters(capacitor) {
    const plugin = capacitor?.Plugins?.PesoPathAuth;
    if (capacitor?.getPlatform?.() !== 'ios' || !plugin || ['openSignIn', 'getItem', 'setItem', 'removeItem'].some((key) => typeof plugin[key] !== 'function')) return null;
    const store = {
      getItem: async (key) => (await plugin.getItem({ key })).value ?? null,
      setItem: (key, value) => plugin.setItem({ key, value }),
      removeItem: (key) => plugin.removeItem({ key }),
    };
    return { sessionStore: store, callbackStore: store, platform: { native: true, nativeIOS: true,
      async openSignIn(url) {
        try { return (await plugin.openSignIn({ url })).callbackUrl; }
        catch (error) { if (error.code === 'cancelled') return null; throw error; }
      },
    } };
  }
  function makePlatform() {
    return {
      location: location.href,
      native: !!window.Capacitor?.isNativePlatform?.(),
      sha256: typeof crypto.subtle?.digest === 'function',
      lock: SyncLock.create(indexedDB, navigator.locks),
      now: Date.now,
      random: SyncEngine.uuid,
      onSessionChange: (refresh) => window.addEventListener('storage', (event) => {
        if (event.key === 'pesopath:auth:verified' || event.key === null) refresh();
      }),
      async onDeleted(owner) {
        const cache = await SyncCache.openSyncCache(indexedDB);
        try { await cache.removeOwner(owner); } finally { cache.close(); }
      },
      openSignIn: async (url) => { location.assign(url); },
    };
  }
  async function load() {
    const base = makePlatform();
    const native = base.native ? nativeAdapters(window.Capacitor) : null;
    if (base.native && !native) return null;
    const platform = { ...base, ...native?.platform };
    if (!SyncAuth.authorizeConfig(PesoPathSyncConfig, platform)) return null;
    if (!window.PesoPathSupabase) await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/vendor-sync.js?v=1.2.8';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
    if (!window.PesoPathSupabase) return null;
    const stores = native || { sessionStore: localStorage, callbackStore: sessionStorage };
    if (native) {
      await stores.sessionStore.getItem('pesopath:auth:generation');
      await stores.callbackStore.removeItem('pesopath:auth:attempt');
      await stores.callbackStore.removeItem('pesopath:auth:v1-code-verifier');
    }
    return SyncAuth.makeIdentity({ clientFactory: window.PesoPathSupabase.createClient, config: PesoPathSyncConfig,
      sessionStore: stores.sessionStore, callbackStore: stores.callbackStore, platform });
  }
  return { load, nativeAdapters };
})();

if (typeof module !== 'undefined') module.exports = PesoPathSignIn;

if (typeof window !== 'undefined' && window.PesoPath) {
  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  void PesoPathSignIn.load().then(async (identity) => {
    if (identity) await PesoPath.enableAccountSync({ identity, transportFor: (owner) => SyncTransport.makeSyncTransport(identity.rpcFor(owner)), cache: await SyncCache.openSyncCache(indexedDB) });
  }).catch(() => {});
}
