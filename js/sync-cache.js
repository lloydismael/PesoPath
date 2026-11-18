const SyncCache = (() => {
  const error = (code) => Object.assign(new Error(`Budget storage: ${code}`), { code });
  const fresh = () => ({ cursor: 0, remote: [], records: [], pending: [], accepted: [], conflict: null, lastSync: null, activated: false });

  function openSyncCache(factory) {
    return new Promise((resolve, reject) => {
      const request = factory.open('pesopath-sync-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('journal');
      request.onblocked = request.onerror = () => reject(error('storage'));
      request.onsuccess = () => resolve(bind(request.result));
    });
  }

  function bind(db) {
    db.onversionchange = () => db.close();
    const key = (owner) => `account:${owner}`;
    function transaction(mode, job) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction('journal', mode), store = tx.objectStore('journal');
        let result, problem;
        const finish = (value) => { result = value; };
        const abort = (cause) => { problem = cause; tx.abort(); };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(problem || error('storage'));
        const read = (id, cb) => {
          const request = store.get(id);
          request.onsuccess = () => { try { cb(request.result); } catch (cause) { abort(cause); } };
        };
        try { job(store, read, finish, abort); } catch (cause) { abort(cause); }
      });
    }
    const active = () => transaction('readonly', (_, read, finish) => read('lease', (value) => finish(value || null)));
    const activate = (owner) => transaction('readwrite', (store, read, finish) => {
      if (!owner) throw error('workspace');
      read('lease', (lease) => {
        const next = lease?.owner === owner ? lease : { owner, epoch: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('') };
        store.put(next, 'lease');
        read(key(owner), (journal) => { if (!journal) store.put(fresh(), key(owner)); finish(next); });
      });
    });
    const forOwner = (mode, owner, epoch, job) => transaction(mode, (store, read, finish) => {
      read('lease', (lease) => {
        if (!epoch || lease?.owner !== owner || lease.epoch !== epoch) throw error('workspace');
        read(key(owner), (journal) => {
          if (!journal) throw error('workspace');
          job(store, journal, finish);
        });
      });
    });
    const read = (owner, epoch) => forOwner('readonly', owner, epoch, (_, journal, finish) => finish(journal));
    const commit = (owner, epoch, apply) => forOwner('readwrite', owner, epoch, (store, journal, finish) => {
      const result = apply(journal);
      if (result && typeof result.then === 'function') throw error('storage');
      store.put(journal, key(owner)); finish(journal);
    });
    const forget = (owner, epoch, { discard = true } = {}) => forOwner('readwrite', owner, epoch, (store, journal) => {
      if (journal.pending.length && !discard) throw error('pending');
      store.delete(key(owner)); store.delete('lease');
    });
    const deactivate = (owner, epoch) => forOwner('readwrite', owner, epoch, (store) => store.delete('lease'));
    const removeOwner = (owner) => transaction('readwrite', (store, read) => {
      read('lease', (lease) => {
        store.delete(key(owner));
        if (lease?.owner === owner) store.delete('lease');
      });
    });
    return { active, activate, read, commit, forget, deactivate, removeOwner, close: () => db.close() };
  }
  return { openSyncCache };
})();
if (typeof module !== 'undefined') module.exports = SyncCache;
