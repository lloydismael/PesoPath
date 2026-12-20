/* Supabase storage adapter. Keep session material out of localStorage and JSON backups.
   The non-exportable key protects stored bytes, not against scripts running on this origin. */
async function openSessionVault(sessionKey) {
  const capacitor = window.Capacitor;
  if (capacitor?.isNativePlatform?.() && capacitor.getPlatform() === 'ios') {
    const plugin = capacitor.Plugins?.PesoPathAuth;
    if (!plugin) throw new Error('Keychain unavailable');
    const vault = {
      getItem: async key => (await plugin.getItem({ key })).value,
      setItem: (key, value) => plugin.setItem({ key, value }),
      removeItem: key => plugin.removeItem({ key }),
    };
    // Upgrade existing installations only after each Keychain write succeeds.
    if (sessionKey && !localStorage.getItem(sessionKey + ':keychain')) {
      const old = await browserVault();
      for (const key of await sessionVaultKeys(old, sessionKey)) {
        const value = await old.getItem(key);
        if (value !== null && await vault.getItem(key) === null) await vault.setItem(key, value);
        await old.removeItem(key);
      }
      localStorage.setItem(sessionKey + ':keychain', '1');
    }
    return vault;
  }
  return browserVault();
}

// Supabase mirrors the latest verifier and indexes any concurrent PKCE attempts.
async function sessionVaultKeys(vault, sessionKey) {
  const index = sessionKey + '-flows-code-verifier';
  const ids = JSON.parse(await vault.getItem(index));
  const keys = [sessionKey, sessionKey + '-code-verifier', sessionKey + '-user'];
  if (Array.isArray(ids)) {
    for (const id of ids) {
      if (typeof id === 'string' && /^[\w-]{8,64}$/.test(id)) keys.push(`${sessionKey}-flow-${id}-code-verifier`);
    }
  }
  return [...keys, index];
}

async function browserVault() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('pesopath-auth', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  function transaction(mode, run) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sessions', mode);
      const request = run(tx.objectStore('sessions'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }
  const algorithm = name => ({ name: 'AES-GCM', additionalData: new TextEncoder().encode(name) });
  return {
    async getItem(name) {
      const record = await transaction('readonly', store => store.get(name));
      if (!record) return null;
      const bytes = await crypto.subtle.decrypt({ ...algorithm(name), iv: record.iv }, record.key, record.bytes);
      return new TextDecoder().decode(bytes);
    },
    async setItem(name, value) {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt({ ...algorithm(name), iv }, key, new TextEncoder().encode(value));
      await transaction('readwrite', store => store.put({ key, iv, bytes }, name));
    },
    removeItem: name => transaction('readwrite', store => store.delete(name)),
  };
}
