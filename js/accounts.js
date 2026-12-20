const Accounts = (() => {
  const gate = document.getElementById('accountGate');
  const shell = document.getElementById('financeApp');
  const redirect = NativeAuth.isNative ? NativeAuth.redirect : location.origin + location.pathname;
  let client, vault, sessionKey, user, workspace, confirmation, timer, running;
  let status = 'Sync pending', stopping = false, reviewing = false, draft, undo;
  let deleting = false, verifiedDeletion, deletionKey;

  function show(step, values = {}) {
    shell.hidden = true;
    gate.hidden = false;
    AccountView.show(step, { email: user?.email || user?.id, onAction: action, ...values });
  }
  function reveal() {
    gate.hidden = true;
    gate.replaceChildren();
    shell.hidden = false;
  }
  function setStatus(text) {
    status = text;
    const label = document.getElementById('syncStatus');
    if (label) label.textContent = status;
  }
  function result({ data, error }) {
    if (error) throw error;
    return data;
  }

  // Always filter on the original owner, even if another tab switches sessions mid-request.
  function backend(owner) {
    const table = () => client.from('peso_workspaces');
    return {
      async read(revision) {
        const rows = result(await table().select('revision,payload').eq('owner_id', owner).gt('revision', revision));
        return rows[0];
      },
      async write(revision, payload) {
        const request = revision ? table().update({ payload }).eq('owner_id', owner).eq('revision', revision)
          : table().insert({ owner_id: owner, payload });
        const response = await request.select('revision');
        if (!revision && response.error?.code === '23505') return false;
        return result(response).length === 1;
      },
    };
  }

  function refresh() {
    if (stopping || deleting || !window.PesoPath || reviewing || UI.isModalOpen() || document.body.dataset.locked) return;
    if (workspace.stale()) {
      if (document.activeElement.closest('form')) return;
      Store.load();
      PesoPath.render();
    }
    if (Store.get().reviews?.length) {
      reviewing = true;
      draft = Store.get();
      review();
    }
  }
  function review() {
    const next = draft.reviews?.[0];
    show(next ? 'review' : 'complete', { review: next, canUndo: !!undo });
  }
  function schedule() {
    clearTimeout(timer);
    setStatus(navigator.onLine ? 'Sync pending' : 'Offline · Saved on this device');
    timer = setTimeout(sync, 600);
  }
  async function sync() {
    if (stopping || deleting || !window.PesoPath || reviewing) return;
    if (running) return running;
    if (!navigator.onLine) return setStatus('Offline · Saved on this device');
    setStatus('Syncing…');
    running = workspace.sync().then(() => {
      setStatus('Synced');
      refresh();
    }).catch(() => setStatus('Not synced · Saved here, retrying automatically')).finally(() => { running = null; });
    return running;
  }
  function enter() {
    if (stopping || window.PesoPath) return;
    Store.load(workspace);
    reveal();
    startPesoPath();
    window.addEventListener('online', sync);
    window.addEventListener('offline', schedule);
    window.addEventListener('storage', e => {
      if (e.key === workspace.key) e.newValue === null ? reload() : refresh();
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
    setInterval(() => { if (!document.hidden) sync(); }, 30000);
    sync();
  }
  async function connect(session) {
    if (!session) return show('welcome');
    show('loading');
    const identity = session.user;
    const owner = `${PesoConfig.url}:${identity.id}`;
    workspace = Workspace.open(owner, backend(identity.id), schedule);
    const cached = workspace.cached();
    try {
      if (navigator.onLine) {
        const verified = result(await client.auth.getUser()).user;
        if (verified.id !== identity.id) return reload();
        user = verified;
      } else if (cached) user = identity;
      else throw new Error('First sign-in needs a connection');
      if (!cached) {
        confirmation = await workspace.prepare();
        if (confirmation) return show('confirm', confirmation);
      }
      enter();
    } catch (error) {
      if (cached && !window.PesoPath && error.name === 'AuthRetryableFetchError') {
        user = identity;
        return enter();
      }
      if (!stopping) show('error', { message: 'Check your connection and account setup. Your records have not been cleared.' });
    }
  }
  function reload() {
    stopping = true;
    shell.hidden = true;
    location.reload();
  }
  async function logout() {
    stopping = true;
    show('loading');
    clearTimeout(timer);
    try {
      if (navigator.onLine) await client.auth.signOut({ scope: 'local' });
    } finally {
      await clearSession();
    }
  }
  async function clearSession(retained = false) {
    try {
      const keys = await sessionVaultKeys(vault, sessionKey);
      await Promise.all([...keys, deletionKey].map(key => vault.removeItem(key)));
      localStorage.setItem(sessionKey + ':logout', String(Date.now()));
    } catch {
      return show('error', { message: 'Could not clear this session. Check device storage and sign out again.' });
    }
    if (retained) return show('retained');
    reload();
  }
  async function deleteAccount() {
    if (stopping || deleting || reviewing || !user || !window.PesoPath || document.body.dataset.locked) return;
    deleting = true;
    show('loading');
    await running;
    try {
      if (!navigator.onLine) throw new Error('Offline');
      workspace.deletionRevision();
      show('reauth');
    } catch {
      show('delete-error', { message: 'Go online, sync pending changes and finish any reviews before deleting your account.' });
    }
  }

  // Never replace the signed-in session when a provider returns a different identity.
  function verificationClient(verifier) {
    const storageKey = 'peso-verify:' + crypto.randomUUID();
    const verifierKey = storageKey + '-code-verifier';
    const memory = new Map();
    if (verifier) memory.set(verifierKey, verifier);
    const flow = supabase.createClient(PesoConfig.url, PesoConfig.publishableKey, { auth: {
      flowType: 'pkce', detectSessionInUrl: false, autoRefreshToken: false, storageKey,
      storage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); },
        removeItem: key => memory.delete(key) },
    } });
    return { flow, verifier: () => memory.get(verifierKey) };
  }
  async function verifyDeletion(flow, session, revision) {
    const fresh = result(await flow.auth.getUser(session.access_token)).user;
    if (stopping || fresh.id !== user.id || session.user.id !== user.id || workspace.deletionRevision() !== revision) {
      throw new Error('Account or workspace changed');
    }
    verifiedDeletion = { flow, revision };
    show('delete');
  }
  async function reauthenticate(name, password) {
    const { flow, verifier } = verificationClient();
    try {
      const revision = workspace.deletionRevision();
      if (name === 'submit-reauth') {
        await vault.removeItem(deletionKey);
        const { session } = result(await flow.auth.signInWithPassword({ email: user.email, password }));
        return await verifyDeletion(flow, session, revision);
      }
      const { url } = result(await flow.auth.signInWithOAuth({ provider: name, options: {
        redirectTo: redirect, skipBrowserRedirect: true,
        queryParams: name === 'google' ? { prompt: 'select_account' } : { auth_type: 'reauthenticate' },
      } }));
      if (!verifier()) throw new Error('Missing verifier');
      await vault.setItem(deletionKey, JSON.stringify({ owner: user.id, revision, start: Date.now(), verifier: verifier() }));
      if (NativeAuth.isNative) await NativeAuth.open(url);
      else location.assign(url);
    } catch {
      await vault.removeItem(deletionKey);
      show('reauth', { message: 'Could not verify this account. Check your sign-in details and connection.' });
    } finally {
      if (verifiedDeletion?.flow !== flow) await flow.auth.dispose();
    }
  }
  async function finishDeletionLogin(params, pending) {
    deleting = true;
    show('loading');
    let flow;
    try {
      await vault.removeItem(deletionKey);
      const { owner, start, revision, verifier } = JSON.parse(pending);
      const age = Date.now() - start;
      if (!(age >= 0 && age < 600000) || !verifier || params.has('error') || params.has('recovery') ||
          params.getAll('code').length !== 1 || !params.get('code')) throw new Error('Invalid callback');
      const current = result(await client.auth.getUser()).user;
      if (current.id !== owner || (user && user.id !== owner)) throw new Error('Account changed');
      user = current;
      workspace ||= Workspace.open(`${PesoConfig.url}:${owner}`, backend(owner), schedule);
      flow = verificationClient(verifier).flow;
      const { session } = result(await flow.auth.exchangeCodeForSession(params.get('code')));
      await verifyDeletion(flow, session, revision);
    } catch {
      await flow?.auth.dispose();
      show('delete-error', { message: 'Could not verify the same account and records. Sign in again and retry.' });
    }
  }
  async function confirmDeletion() {
    if (!verifiedDeletion || stopping) return;
    const { flow, revision } = verifiedDeletion;
    verifiedDeletion = null;
    show('loading');
    try {
      const current = result(await client.auth.getUser()).user;
      if (stopping || current.id !== user.id || workspace.deletionRevision() !== revision ||
          result(await flow.rpc('peso_delete_account', { expected_revision: revision })) !== true) throw new Error('Not confirmed');
    } catch {
      return show('delete-error', { message: 'Deletion was not confirmed. Check your connection, sync and sign in again.' });
    } finally {
      await flow.auth.dispose();
    }
    stopping = true;
    await client.auth.dispose();
    try { workspace.removeSynced(revision); }
    catch { return clearSession(true); }
    await clearSession();
  }
  async function action(name, { email, password, pin } = {}) {
    if (name === 'cancel-delete') {
      await vault.removeItem(deletionKey);
      return reload();
    }
    if (deleting && name === 'confirm-delete') return confirmDeletion();
    if (deleting && ['submit-reauth', 'google', 'facebook'].includes(name)) return reauthenticate(name, password);
    if (name === 'retry') return reload();
    if (name === 'logout') return logout();
    if (name === 'sync') {
      try { workspace.confirm(pin); }
      catch (error) {
        if (error.message === 'Incorrect PIN') return show('confirm', { ...confirmation, message: 'Incorrect device PIN.' });
        return show('error', { message: 'Could not save this import. Check device storage and try again.' });
      }
      return enter();
    }
    if (name === 'local' || name === 'remote') {
      undo = draft;
      draft = PesoMerge.resolve(draft, draft.reviews[0].id, name);
      return review();
    }
    if (name === 'undo') { draft = undo; undo = null; return review(); }
    if (name === 'continue') {
      Store.replace(draft);
      reviewing = false;
      draft = undo = null;
      reveal();
      PesoPath.render();
      return sync();
    }
    if (!name.startsWith('submit-') && !['google', 'facebook'].includes(name)) return show(name, { email });
    const auth = client.auth;
    try {
      await vault.removeItem(deletionKey);
      if (name === 'google' || name === 'facebook') {
        const { url } = result(await auth.signInWithOAuth({ provider: name,
          options: { redirectTo: redirect, skipBrowserRedirect: NativeAuth.isNative } }));
        if (NativeAuth.isNative) await NativeAuth.open(url);
        return;
      }
      if (name === 'submit-reset') {
        result(await auth.resetPasswordForEmail(email, { redirectTo: redirect + '?recovery=1' }));
        return show('login', { email, message: 'If the account exists, open the reset link on this device.' });
      }
      if (name === 'submit-update') {
        result(await auth.updateUser({ password }));
        return connect(result(await auth.getSession()).session);
      }
      const { session } = result(name === 'submit-signup'
        ? await auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
        : await auth.signInWithPassword({ email, password }));
      if (!session) return show('login', { email, message: 'Check your email for a confirmation link. Open it on this device.' });
      return connect(session);
    } catch (error) {
      const step = name.startsWith('submit-') ? name.slice(7) : 'welcome';
      const message = error.status === 429 ? 'Too many attempts. Please wait and try again.'
        : step === 'login' ? 'Could not log in. Check your email, password and connection.'
        : 'Could not complete this request. Check your details and connection, then try again.';
      show(step, { message, email });
    }
  }
  async function callback(href) {
    if (stopping) return;
    const params = new URL(href).searchParams;
    if (!NativeAuth.isNative) history.replaceState(null, '', location.pathname);
    const pending = await vault.getItem(deletionKey);
    if (pending) return finishDeletionLogin(params, pending);
    if (window.PesoPath || user || deleting) return;
    show('loading');
    try {
      if (!params.has('code')) throw new Error('No authorization code');
      const data = result(await client.auth.exchangeCodeForSession(params.get('code')));
      if (data.redirectType === 'recovery' || params.get('recovery') === '1') return show('update');
      return connect(data.session);
    } catch {
      show('welcome', { message: 'Sign-in link expired or cancelled. Try again on the device where you started.' });
    }
  }
  async function start() {
    if (typeof PesoConfig === 'undefined' || !PesoConfig.configured || !window.supabase || !crypto.subtle) return show('setup');
    show('loading');
    try {
      sessionKey = `peso-auth:${PesoConfig.url}`;
      deletionKey = sessionKey + ':deletion';
      vault = await openSessionVault(sessionKey);
      client = supabase.createClient(PesoConfig.url, PesoConfig.publishableKey, { auth: {
        flowType: 'pkce', detectSessionInUrl: false, storage: vault, storageKey: sessionKey,
      } });
      window.addEventListener('storage', event => { if (event.key === sessionKey + ':logout') reload(); });
      client.auth.onAuthStateChange((event, session) => {
        if (stopping || event === 'INITIAL_SESSION') return;
        if (event === 'SIGNED_OUT' || (user && session?.user.id !== user.id)) reload();
      });
      let returned = false;
      await NativeAuth.listen(url => { returned = true; return callback(url); });
      if (returned) return;
      const params = new URLSearchParams(location.search);
      if (!NativeAuth.isNative && (params.has('code') || params.has('error'))) return callback(location.href);
      const session = navigator.onLine ? result(await client.auth.getSession()).session : JSON.parse(await vault.getItem(sessionKey));
      return connect(session);
    } catch {
      show('error', { message: 'Could not open your account. Enable device storage and check your connection.' });
    }
  }
  return { start, logout, deleteAccount, sync, refresh, get email() { return user.email || user.id; }, get status() { return status; } };
})();
Accounts.start();
