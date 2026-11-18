const SyncData = (() => {
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fail = () => { throw Object.assign(new Error('This budget contains records that cannot be synced.'), { code: 'validation' }); };
  const text = (max) => (value) => typeof value === 'string' && value.length <= max && !value.includes('\u0000');
  const choice = (...values) => (value) => values.includes(value);
  const number = (min, max) => (value) => Number.isFinite(value) && value >= min && value <= max;
  const integer = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max;
  const bool = (value) => typeof value === 'boolean';
  const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value) && !own(Object.prototype, value);
  const link = (value) => value === null || value === '' || id(value);
  const month = (value) => typeof value === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value);
  const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && month(value.slice(0, 7)) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  const name = text(256), icon = text(64), longText = text(4000);
  const money = number(0, 1e12), signedMoney = number(-1e12, 1e12), day = integer(1, 31);
  const paidHistory = (value) => object(value) && Object.keys(value).length <= 2000 &&
    Object.entries(value).every(([key, paid]) => month(key) && bool(paid));
  const list = (check, min, max) => (value) => Array.isArray(value) && value.length >= min && value.length <= max &&
    Array.from(value).every(check);
  const optional = (check) => ({ check, optional: true });
  const fields = {
    accounts: { name, type: choice('bank', 'ewallet', 'cash', 'other'), opening: signedMoney },
    categories: { name, icon, color: (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), group: choice('needs', 'wants', 'savings', 'income') },
    transactions: { type: choice('income', 'expense', 'transfer'), amount: money, date, note: optional(longText), accountId: optional(link), toAccountId: optional(link), categoryId: optional(link), debtId: optional(id), goalId: optional(id), installmentId: optional(id), instTerms: optional(integer(1, 120)), billId: optional(id), billMonth: optional(month) },
    debts: { name, type: choice('credit_card', 'bnpl', 'personal_loan', 'salary_loan', 'car_loan', 'housing', 'informal', 'other'), balance: money, apr: money, minPayment: money, dueDay: day, original: optional(money), overdue: optional(bool) },
    installments: { name, icon, provider: text(256), principal: money, monthly: money, terms: integer(1, 120), paidTerms: integer(0, 120), dueDay: day, start: month, accountId: optional(link) },
    goals: { name, icon, target: money, saved: money, deadline: (value) => value === '' || date(value), emergency: bool },
    bills: { name, amount: signedMoney, dueDay: day, accountId: optional(link), categoryId: optional(link), subscription: optional((value) => value === null || bool(value)), paid: optional(paidHistory) },
    wishlist: { name, price: signedMoney, added: integer(0, Number.MAX_SAFE_INTEGER) },
  };
  const settingFields = {
    currency: text(32), monthlyIncome: signedMoney, paydays: list(day, 1, 31), strategy: choice('avalanche', 'snowball', 'custom'),
    customOrder: list(id, 0, 2000), extra: signedMoney, starterEF: signedMoney, rollover: bool,
  };
  const settingDefaults = () => ({ currency: '₱', monthlyIncome: 0, paydays: [15, 30], strategy: 'avalanche', customOrder: [], extra: 0, starterEF: 20000, rollover: false });
  const deviceFields = ['name', 'theme', 'palette', 'accent', 'surfaceStyle', 'reduceMotion', 'privacy', 'pin'];
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const sortedObject = (value) => Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  const keyOf = (record) => `${record.kind}:${record.id}`;
  const sortRecords = (records) => records.sort((a, b) => compare(keyOf(a), keyOf(b)));

  function copyFields(source, schema, strict) {
    if (!object(source) || (strict && Object.keys(source).some((key) => !own(schema, key)))) fail();
    const result = {};
    for (const [key, rule] of Object.entries(schema)) {
      if (!own(source, key)) { if (!rule.optional) fail(); continue; }
      const value = source[key];
      if (!(rule.check || rule)(value)) fail();
      result[key] = object(value) ? sortedObject(value) : value;
    }
    return result;
  }

  function buildRecord(kind, recordId, source, strict) {
    if (!id(recordId) || !(own(fields, kind) || kind === 'settings' || kind === 'budgets')) fail();
    if (kind === 'settings' && !own(settingFields, recordId)) fail();
    let data;
    if (source === null) data = null;
    else if (kind === 'settings') {
      if (!settingFields[recordId](source)) fail();
      data = Array.isArray(source) ? source.slice() : source;
    } else if (kind === 'budgets') {
      if (!money(source)) fail();
      data = source;
    } else {
      data = copyFields(source, fields[kind], strict);
      if (kind === 'installments' && data.paidTerms > data.terms) fail();
      if (kind === 'transactions' && (own(data, 'billId') !== own(data, 'billMonth') || (data.billId && data.type !== 'expense'))) fail();
      if (kind === 'transactions' && data.type === 'transfer' && (!id(data.accountId) || !id(data.toAccountId) || data.accountId === data.toAccountId)) fail();
    }
    return { kind, id: recordId, data };
  }

  function validateWireRecords(records) {
    if (!Array.isArray(records)) fail();
    const seen = new Set();
    return Array.from(records, (record) => {
      if (!object(record) || typeof record.kind !== 'string' || Object.keys(record).length !== 3 ||
        !own(record, 'kind') || !own(record, 'id') || !own(record, 'data')) fail();
      const clean = buildRecord(record.kind, record.id, record.data, true);
      const key = keyOf(clean);
      if (seen.has(key)) fail();
      seen.add(key);
      return clean;
    });
  }

  function projectBudget(state) {
    if (!object(state) || state.version !== 1 || !object(state.settings) || state.settings.onboard?.demo || !object(state.budgets)) fail();
    const records = [];
    for (const kind of Object.keys(fields)) {
      if (!Array.isArray(state[kind])) fail();
      for (const row of state[kind]) {
        if (!object(row) || !own(row, 'id')) fail();
        records.push(buildRecord(kind, row.id, row, false));
      }
    }
    for (const [key, value] of Object.entries(state.budgets)) {
      if (value === null) fail();
      records.push(buildRecord('budgets', key, value, false));
    }
    const settings = { ...settingDefaults(), ...state.settings };
    for (const key of Object.keys(settingFields)) {
      if (settings[key] === null) fail();
      records.push(buildRecord('settings', key, settings[key], false));
    }
    return validateWireRecords(records);
  }

  function composeBudget(deviceState, records) {
    const budget = { version: 1, settings: settingDefaults(), budgets: {} };
    for (const kind of Object.keys(fields)) budget[kind] = [];
    for (const key of deviceFields) if (deviceState?.settings && own(deviceState.settings, key)) budget.settings[key] = deviceState.settings[key];
    budget.settings.onboard = { active: false, welcome: false, demo: false, panel: false, done: {}, skipped: {}, finished: true };
    for (const { kind, id, data } of validateWireRecords(records)) {
      if (data === null) continue;
      if (kind === 'settings') budget.settings[id] = data;
      else if (kind === 'budgets') budget.budgets[id] = data;
      else budget[kind].push({ id, ...data });
    }
    return budget;
  }

  function diffBudget(before, after) {
    const previous = new Map(validateWireRecords(before).map((row) => [keyOf(row), row]));
    const changes = [];
    for (const row of validateWireRecords(after)) {
      const key = keyOf(row), old = previous.get(key);
      if (JSON.stringify(old?.data ?? null) !== JSON.stringify(row.data)) changes.push(row);
      previous.delete(key);
    }
    for (const row of previous.values()) if (row.data !== null) changes.push({ ...row, data: null });
    return sortRecords(changes);
  }

  const exportBudget = (state) => composeBudget(null, projectBudget(state));
  return { projectBudget, validateWireRecords, composeBudget, diffBudget, exportBudget };
})();
if (typeof module !== 'undefined') module.exports = SyncData;
