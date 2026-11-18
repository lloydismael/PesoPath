const SyncEngine = (() => {
  const codec = typeof module === 'undefined' ? SyncData : require('./sync-data.js');
  const error = (code) => Object.assign(new Error(`Budget sync: ${code}`), { code });
  const key = ({ kind, id }) => `${kind}:${id}`;
  const plain = ({ rev, ...row }) => row;
  const asMap = (rows) => new Map(rows.map((row) => [key(row), row]));
  const uuid = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };

  function project(journal) {
    const rows = asMap(journal.remote.map(plain));
    for (const batch of journal.pending) for (const change of batch.changes) rows.set(key(change.row), change.row);
    journal.records = Array.from(rows.values()).filter((row) => row.data !== null);
  }

  function mergeRemote(journal, records) {
    const result = asMap(journal.remote);
    for (const row of records) if ((result.get(key(row))?.rev ?? 0) < row.rev) result.set(key(row), row);
    journal.remote = Array.from(result.values());
  }

  function createSyncEngine({ cache, transport, owner, epoch, clock = Date.now, makeId = uuid }) {
    let running = null, stopped = false;
    const check = () => { if (stopped) throw error('workspace'); };
    const read = () => { check(); return cache.read(owner, epoch); };
    const commit = (fn) => { check(); return cache.commit(owner, epoch, (draft) => { check(); fn(draft); }); };

    async function enqueue(before, after) {
      const changes = codec.diffBudget(before, after);
      if (!changes.length) return read();
      const original = asMap(codec.validateWireRecords(before));
      return commit((draft) => {
        const current = asMap(draft.records), server = asMap(draft.remote);
        const queued = new Map();
        for (const entry of draft.pending) for (const change of entry.changes) queued.set(key(change.row), entry.id);
        const batch = { id: makeId(), changes: changes.map((row) => {
          const rowKey = key(row);
          if (codec.diffBudget(current.has(rowKey) ? [current.get(rowKey)] : [], original.has(rowKey) ? [original.get(rowKey)] : []).length) throw error('stale');
          return { row, expectedRev: server.get(rowKey)?.rev ?? 0, after: queued.get(rowKey) ?? null };
        }) };
        if (batch.changes.length > 2000 || new TextEncoder().encode(JSON.stringify(batch)).length > 1900000) throw error('validation');
        draft.pending.push(batch);
        project(draft);
      });
    }

    async function pullPages(cursor, through, onPage, maxPages = Infinity) {
      let hasMore = true;
      for (let i = 0; hasMore && i < maxPages; i++) {
        check();
        const page = through === undefined ? await transport.pull(cursor) : await transport.pull(cursor, through);
        check();
        const next = page.batches.at ? page.batches.at(-1) : page.batches[page.batches.length - 1];
        const nextCursor = next ? next.rev : cursor;
        if (nextCursor < cursor || (page.hasMore && nextCursor === cursor)) throw error('protocol');
        await onPage(page, cursor, nextCursor);
        cursor = nextCursor;
        hasMore = page.hasMore;
      }
      return hasMore;
    }

    async function sync() {
      let draft = await read();
      if (draft.conflict) return draft;
      for (let i = 0; i < 25 && draft.pending.length; i++) {
        check();
        const pending = draft.pending[0];
        const ackById = new Map(draft.accepted.map((ack) => [ack.id, ack.rev]));
        const batch = { id: pending.id, changes: pending.changes.map(({ row, expectedRev, after }) => {
          const revision = after ? ackById.get(after) : expectedRev;
          if (revision === undefined) throw error('protocol');
          return { ...row, expectedRev: revision };
        }) };
        const ack = await transport.apply(batch);
        draft = await commit((next) => {
          if (next.pending[0]?.id !== pending.id) return;
          if (ack.code === 'conflict') { next.conflict = { id: pending.id, keys: ack.keys }; return; }
          next.pending.shift();
          mergeRemote(next, batch.changes.map(({ expectedRev, ...row }) => ({ ...row, rev: ack.rev })));
          const dependsOn = new Set(next.pending.flatMap((entry) => entry.changes.map((change) => change.after)));
          next.accepted = [...next.accepted, ack].filter(({ id }) => dependsOn.has(id));
          project(next);
        });
        if (draft.conflict) return draft;
      }
      const more = await pullPages(draft.cursor, undefined, async (page, oldCursor, nextCursor) => {
        draft = await commit((next) => {
          if (next.cursor !== oldCursor || next.conflict) return;
          for (const batch of page.batches) mergeRemote(next, batch.records);
          next.cursor = nextCursor;
          project(next);
        });
      }, 8);
      return more ? draft : commit((next) => { if (!next.pending.length && !next.conflict) next.lastSync = clock(); });
    }

    function exclusive(fn) {
      if (!running) running = Promise.resolve().then(fn).finally(() => { running = null; });
      return running;
    }

    async function loadCloud(replace) {
      if (running) await running;
      return exclusive(async () => {
        const previous = await read();
        if (!replace && previous.activated) return previous;
        const head = await transport.bootstrap();
        if (!head.hasWorkspace) throw error('workspace');
        const snapshot = { remote: [], cursor: 0 };
        await pullPages(0, head.revision, (page, _oldCursor, nextCursor) => {
          for (const batch of page.batches) mergeRemote(snapshot, batch.records);
          snapshot.cursor = nextCursor;
        });
        if (snapshot.cursor !== head.revision) throw error('protocol');
        return commit((next) => {
          if (!replace && next.activated) return;
          if (next.cursor !== previous.cursor || next.pending.map(({ id }) => id).join() !== previous.pending.map(({ id }) => id).join() || (!replace && next.pending.length)) throw error('stale');
          Object.assign(next, snapshot, { activated: true, pending: [], accepted: [], conflict: null, lastSync: clock() });
          project(next);
        });
      });
    }

    return { enqueue, syncOnce: () => exclusive(sync), openCloud: () => loadCloud(false), useCloud: () => loadCloud(true),
      stop: () => { stopped = true; }, status: read };
  }

  return { createSyncEngine, uuid };
})();
if (typeof module !== 'undefined') module.exports = SyncEngine;
