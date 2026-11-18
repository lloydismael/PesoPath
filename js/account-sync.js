const AccountSync = (() => {
  const signal = 'pesopath:sync-change';
  const fail = (code) => { throw Object.assign(new Error('Unable to sync this budget.'), { code }); };

  function create({ identity, transportFor, cache, onChange, canShow = () => true }) {
    let session = null, context = null, journal = null, head = null;
    let busy = false, issue = null, flight = null, activated = false;
    const visible = () => document.visibilityState !== 'hidden' && canShow();
    const state = () => ({ session, epoch: context?.epoch, active: activated, head, busy, issue, syncing: !!flight,
      initializing: journal?.initializing?.mode || null, pending: journal?.pending.length || 0,
      conflict: journal?.conflict || null, lastSync: journal?.lastSync || null });
    const tell = (data = false) => onChange(state(), data);
    const broadcast = () => { try { localStorage.setItem(signal, SyncEngine.uuid()); } catch {} };
    const same = (a, b) => !!a && !!b && a.owner === b.owner && a.epoch === b.epoch;
    function leave() {
      const old = context;
      old?.engine.stop();
      context = journal = head = null;
      session = null;
      activated = false;
      if (old) Store.showGuest(old);
      tell(!!old);
      return old;
    }
    function publish(ctx, next) {
      if (context !== ctx || !canShow()) return;
      const changed = !activated || SyncData.diffBudget(journal.records, next.records).length > 0;
      journal = next;
      activated = true;
      if (changed) Store.showAccount(ctx, journal.records);
      tell(changed);
    }
    async function checkLease(ctx) {
      if (context !== ctx) return false;
      const lease = await cache.active();
      if (context !== ctx) return false;
      if (same(ctx, lease)) return true;
      leave();
      return false;
    }
    async function report(error, ctx) {
      if (context !== ctx) return;
      issue = error.code || 'storage';
      if (ctx && issue === 'workspace') { await checkLease(ctx); }
      if (ctx && issue === 'auth') {
        leave();
        try { await cache.deactivate(ctx.owner, ctx.epoch); broadcast(); } catch {}
      }
      tell();
    }
    async function syncNow() {
      if (!visible() || busy || !activated) return;
      if (flight) return flight;
      const ctx = context;
      flight = (async () => {
        try {
          if (!await checkLease(ctx)) return;
          const next = await ctx.engine.syncOnce();
          if (context !== ctx) return;
          issue = null;
          publish(ctx, next);
          broadcast();
        } catch (error) { await report(error, ctx); }
      })().finally(() => { flight = null; tell(); });
      tell();
      return flight;
    }
    async function select(user) {
      if (!canShow()) return;
      if (!user) {
        const old = leave();
        if (old) try { await cache.deactivate(old.owner, old.epoch); broadcast(); } catch {}
        return;
      }
      if (context?.owner === user.owner && await checkLease(context)) return;
      leave();
      const lease = await cache.activate(user.owner);
      const transport = transportFor(user.owner);
      const ctx = { ...lease, transport, engine: SyncEngine.createSyncEngine({ cache, transport, ...lease }),
        async persist(draft, base) {
          if (context !== ctx || busy || !canShow()) fail('workspace');
          const next = await ctx.engine.enqueue(SyncData.projectBudget(base), SyncData.projectBudget(draft));
          if (context !== ctx) fail('workspace');
          publish(ctx, next);
          broadcast();
          void syncNow();
        },
      };
      session = user;
      context = ctx;
      journal = await ctx.engine.status();
      broadcast();
      if (journal.activated) { publish(ctx, journal); return; }
      head = await transport.bootstrap();
      tell();
    }
    async function exclusive(run) {
      if (busy || !canShow()) return;
      busy = true;
      issue = null;
      tell();
      try { await run(); }
      catch (error) { await report(error, context); }
      finally { busy = false; tell(); }
    }
    const openExisting = () => exclusive(async () => {
      if (!context || !head?.hasWorkspace) return;
      const ctx = context;
      const next = await ctx.engine.openCloud();
      publish(ctx, next); broadcast();
    });
    const initialize = (upload, confirmed) => exclusive(async () => {
      const ctx = context;
      if (!ctx || !head || activated) return;
      if (upload && (!same(ctx, confirmed) || !await checkLease(ctx) || (await identity.current())?.owner !== ctx.owner)) fail('stale');
      const mode = upload ? 'upload' : 'blank';
      let attempt = (await ctx.engine.status()).initializing;
      if (!attempt && (head.hasWorkspace || (upload && Store.get().settings.onboard.demo))) return;
      if (attempt && attempt.mode !== mode) fail('initializing');
      if (!attempt) {
        const records = SyncData.projectBudget(upload ? Store.get() : Store.blankBudget());
        const batch = { id: SyncEngine.uuid(), changes: records.map((record) => ({ ...record, expectedRev: 0 })) };
        if (records.length > 2000 || new TextEncoder().encode(JSON.stringify(batch)).length > 1900000) fail('validation');
        const saved = await cache.commit(ctx.owner, ctx.epoch, (next) => { if (!next.initializing) next.initializing = { mode, batch }; });
        journal = saved;
        attempt = saved.initializing;
        if (attempt.mode !== mode) fail('initializing');
      }
      const receipt = await ctx.transport.create(attempt.batch);
      head = { hasWorkspace: true };
      if (receipt.code !== 'exists') publish(ctx, await ctx.engine.openCloud());
      journal = await cache.commit(ctx.owner, ctx.epoch, (next) => { delete next.initializing; });
      broadcast();
    });
    const signOut = (discard = false) => exclusive(async () => {
      const ctx = context;
      const forget = async () => {
        if (ctx) await cache.forget(ctx.owner, ctx.epoch, { discard });
      };
      try { await identity.signOut(forget, ctx?.owner); }
      catch (error) { if (error.code === 'pending') { issue = 'pending'; return; } throw error; }
      leave();
      if (ctx) broadcast();
    });
    const useCloud = () => exclusive(async () => {
      const ctx = context;
      if (!activated || !ctx) return;
      const next = await ctx.engine.useCloud();
      publish(ctx, next); broadcast();
    });
    const deleteAccount = () => exclusive(async () => {
      const ctx = context;
      if (!ctx || !identity.reauthenticate || !await checkLease(ctx)) return;
      const result = await identity.reauthenticate(ctx.owner);
      if (result?.deleted && context === ctx) { leave(); broadcast(); }
    });
    const resume = () => exclusive(async () => {
      if (!visible()) return;
      const user = await identity.current();
      if (user && context?.owner === user.owner && await checkLease(context)) {
        if (!activated) { head = await context.transport.bootstrap(); tell(); }
      } else if (!user || !context) await select(user);
      else await select(user);
    }).then(syncNow);
    identity.onChange?.(() => {
      if (!canShow()) return;
      void exclusive(async () => {
        const user = await identity.current();
        if (context?.owner !== user?.owner) await select(user);
      }).then(syncNow);
    });
    window.addEventListener('storage', (event) => {
      if (event.key !== signal || !context) return;
      const ctx = context;
      void (async () => {
        try { if (await checkLease(ctx) && activated) publish(ctx, await ctx.engine.status()); }
        catch (error) { await report(error, ctx); }
      })();
    });
    window.addEventListener('online', () => { if (activated) void syncNow(); else if (session) void resume(); });
    document.addEventListener('visibilitychange', () => { if (visible() && activated) void syncNow(); });
    setInterval(() => { if (activated) void syncNow(); }, 30000);
    return { state, resume, startSignIn: () => exclusive(async () => {
      const user = await identity.signIn();
      if (user) await select(user);
    }).then(syncNow), openExisting, createBlank: () => initialize(false), uploadGuest: (confirmed) => initialize(true, confirmed), syncNow, useCloud, signOut,
      deleteAccount: identity.reauthenticate ? deleteAccount : null };
  }

  return { create };
})();
