const SyncTransport = (() => {
  const dataCodec = typeof module === 'undefined' ? SyncData : require('./sync-data.js');
  const revision = (value) => Number.isSafeInteger(value) && value >= 0;
  const fail = (code) => { throw Object.assign(new Error(`Budget sync: ${code}`), { code }); };
  const protocol = () => fail('protocol');

  function makeSyncTransport(client) {
    async function call(name, args) {
      let result;
      try { result = await client.rpc(name, args); }
      catch { fail('network'); }
      if (!result) protocol();
      const { data, error, status } = result;
      if (error) {
        if (status === 401 || status === 403 || error.code === '42501' || error.code === 'PGRST301' || error.code === 'PGRST303') fail('auth');
        if (error.code === '22023' || status === 413) fail('validation');
        if (status === 0 || status === 429 || status >= 500) fail('network');
        protocol();
      }
      if (!data || typeof data !== 'object') protocol();
      return data;
    }

    async function bootstrap() {
      const { hasWorkspace, revision: rev } = await call('budget_bootstrap');
      if (typeof hasWorkspace !== 'boolean' || !revision(rev) || (!hasWorkspace && rev !== 0)) protocol();
      return { hasWorkspace, revision: rev };
    }

    async function write(method, batch) {
      const data = await call(method, { p_batch: batch });
      if (method === 'budget_create' && data.code === 'exists') return { code: 'exists' };
      if (method === 'budget_apply' && data.code === 'conflict') {
        if (!Array.isArray(data.keys) || !data.keys.length) protocol();
        try {
          return { code: 'conflict', keys: dataCodec.validateWireRecords(data.keys.map(({ kind, id }) => ({ kind, id, data: null }))).map(({ kind, id }) => ({ kind, id })) };
        } catch { protocol(); }
      }
      if (data.id !== batch.id || !revision(data.rev) || data.rev === 0) protocol();
      return { id: data.id, rev: data.rev };
    }

    async function pull(after, through = null) {
      const { batches, hasMore } = await call('budget_pull', { p_after: after, p_through: through });
      if (!Array.isArray(batches) || batches.length > 50 || typeof hasMore !== 'boolean' || (hasMore && !batches.length)) protocol();
      let cursor = after;
      const clean = batches.map(({ rev, records }) => {
        if (!revision(rev) || rev !== ++cursor || (through !== null && rev > through) || !Array.isArray(records) || records.length > 2000) protocol();
        try {
          const checked = dataCodec.validateWireRecords(records.map(({ rev: recordRev, ...row }) => {
            if (recordRev !== rev) protocol();
            return row;
          }));
          return { rev, records: checked.map((row) => ({ ...row, rev })) };
        } catch { protocol(); }
      });
      if (through !== null && (hasMore ? cursor >= through : cursor !== through)) protocol();
      return { batches: clean, hasMore };
    }

    return { bootstrap, create: (batch) => write('budget_create', batch), apply: (batch) => write('budget_apply', batch), pull };
  }
  return { makeSyncTransport };
})();
if (typeof module !== 'undefined') module.exports = SyncTransport;
