const SyncLock = (() => {
  const opened = (factory) => new Promise((resolve, reject) => {
    const request = factory.open('pesopath-auth-lock-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('lock');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error('Sign-in storage unavailable.'));
  });
  function create(factory, locks) {
    if (locks) return async (key, timeout, work) => {
      if (timeout === 0) return locks.request(key, { ifAvailable: true }, (lock) => {
        if (!lock) throw new Error('Sign-in storage is busy.');
        return work();
      });
      if (timeout < 0) return locks.request(key, work);
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), timeout);
      try { return await locks.request(key, { signal: abort.signal }, () => { clearTimeout(timer); return work(); }); }
      finally { clearTimeout(timer); }
    };
    let database;
    return async (_key, timeout, work) => {
      if (!factory) throw new Error('Sign-in storage unavailable.');
      database = database || opened(factory);
      const db = await database;
      return new Promise((resolve, reject) => {
        const tx = db.transaction('lock', 'readwrite');
        const store = tx.objectStore('lock');
        let started = false, done = false, value, problem;
        const timer = timeout < 0 ? null : setTimeout(() => { if (!started) tx.abort(); }, timeout);
        function keepAlive() {
          const request = store.get('auth');
          request.onsuccess = () => {
            if (!started) {
              started = true;
              clearTimeout(timer);
              Promise.resolve().then(work).then((result) => { value = result; }, (error) => { problem = error; }).finally(() => { done = true; });
            }
            if (!done) keepAlive();
          };
        }
        tx.oncomplete = () => problem ? reject(problem) : resolve(value);
        tx.onabort = () => { clearTimeout(timer); reject(new Error('Sign-in storage unavailable.')); };
        keepAlive();
      });
    };
  }
  return { create };
})();
