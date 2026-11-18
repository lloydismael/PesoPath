const PesoPathSignIn = (() => {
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
    const platform = makePlatform();
    if (!SyncAuth.authorizeConfig(PesoPathSyncConfig, platform)) return null;
    if (!window.PesoPathSupabase) await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/vendor-sync.js?v=1.2.8';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
    if (!window.PesoPathSupabase) return null;
    return SyncAuth.makeIdentity({ clientFactory: window.PesoPathSupabase.createClient, config: PesoPathSyncConfig, platform,
      sessionStore: localStorage, callbackStore: sessionStorage });
  }
  return { load };
})();

if (window.PesoPath) {
  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  void PesoPathSignIn.load().then(async (identity) => {
    if (identity) await PesoPath.enableAccountSync({ identity, transportFor: (owner) => SyncTransport.makeSyncTransport(identity.rpcFor(owner)), cache: await SyncCache.openSyncCache(indexedDB) });
  }).catch(() => {});
}
