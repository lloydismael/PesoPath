/* PesoPath — app shell: routing, actions, forms */
(() => {
  const { $, esc, form, toast, confirm, openModal, closeModal } = UI;
  Store.load();
  const S = () => Store.get();
  const ui = { ym: Store.monthKey(Store.todayISO()) };
  let sync = null, preferencesBase = null, settingsDirty = false;
  const Edit = Store.edit;

  const ROUTES = {
    dashboard: 'Dashboard',
    transactions: 'Transactions',
    budget: 'Budget',
    debts: 'Debts',
    installments: 'Installments',
    goals: 'Goals',
    bills: 'Bills',
    reports: 'Reports',
    accounts: 'Accounts',
    settings: 'Settings',
    more: 'More',
  };
  const ROUTE_ORDER = Object.keys(ROUTES);
  const BOTTOM = { dashboard: 'Home', transactions: 'Activity', debts: 'Debts', installments: 'Plans', more: 'More' };
  const BOTTOM_ORDER = Object.keys(BOTTOM);
  const NAV_ICONS = {
    dashboard: '<path d="M3 10.5 12 3l9 7.5M5.5 9.5V21h13V9.5M9.5 21v-6h5v6"/>',
    transactions: '<path d="M5 4h14v16l-2.5-1.5L14 20l-2-1.5L9.5 20 7 18.5 5 20V4ZM8 8h8M8 12h8"/>',
    debts: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
    installments: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M8 14h3M8 17h3"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    budget: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    goals: '<path d="M12 20 4.5 12.5a4.2 4.2 0 0 1 6-6L12 8l1.5-1.5a4.2 4.2 0 0 1 6 6Z"/>',
    bills: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-11 7 2 2 4-5"/>',
    reports: '<path d="M4 4v16h16M8 16v-4m4 4V8m4 8v-6m4 6V5"/>',
    accounts: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M21 10h-6v4h6M7 9h3"/>',
    settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--surface-icon-bg, var(--card))"/><circle cx="15" cy="17" r="2.5" fill="var(--surface-icon-bg, var(--card))"/>',
  };
  const navIcon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${NAV_ICONS[name]}</svg>`;
  const EYE_ICON = '<path d="M2 12c2-4 5.5-7 10-7s8 3 10 7c-2 4-5.5 7-10 7s-8-3-10-7Z"/><circle cx="12" cy="12" r="3"/>';
  const DISPLAY_ICONS = {
    show: EYE_ICON,
    hide: EYE_ICON + '<path d="M3 3l18 18"/>',
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    dark: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/>',
  };
  const displayIcon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${DISPLAY_ICONS[name]}</svg>`;
  const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2024, i, 1).toLocaleDateString('en-PH', { month: 'long' }));
  const route = () => { const r = location.hash.replace('#/', ''); return Object.prototype.hasOwnProperty.call(ROUTES, r) ? r : 'dashboard'; };

  const reducedTransparency = matchMedia('(prefers-reduced-transparency: reduce)');
  const forcedColors = matchMedia('(forced-colors: active)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const supportsBlur = () => window.CSS && (CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)'));

  /* ---------- Render ---------- */
  function syncDisplayButton(id, text, title, pressed, icon, lessMotion) {
    const button = $('#' + id);
    if (!button) return;
    const before = button.getAttribute('aria-pressed');
    const next = String(pressed);
    if (before === next) return;
    button.innerHTML = icon ? displayIcon(icon) : `<span>${text}</span>`;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.setAttribute('aria-pressed', next);
    if (before !== null && !lessMotion) button.firstElementChild.classList.add('display-pop');
  }
  function syncDisplaySettings() {
    const { theme, palette, accent, privacy, surfaceStyle, reduceMotion } = S().settings;
    const root = document.documentElement;
    const appearanceChanged = root.dataset.theme !== theme || root.dataset.palette !== palette;
    const fallback = surfaceStyle !== 'solid' && (reducedTransparency.matches || forcedColors.matches || !supportsBlur());
    root.dataset.theme = theme;
    root.dataset.palette = palette;
    root.dataset.accent = accent;
    root.dataset.surface = surfaceStyle === 'solid' || fallback ? 'solid' : 'glass';
    const lessMotion = reduceMotion || reducedMotion.matches;
    root.dataset.reduceMotion = String(lessMotion);
    if (lessMotion) {
      $('#view > .route-entry')?.classList.remove('route-entry');
      $('#modal').classList.remove('sheet-entry');
      document.querySelectorAll('.display-pop, .amount-pop').forEach((el) => el.classList.remove('display-pop', 'amount-pop'));
    }
    const surface = $('#settingsSurfaceStyle'), motion = $('#settingsReduceMotion'), hint = $('#settingsSurfaceHint');
    if (surface) surface.value = surfaceStyle;
    if (motion) motion.checked = reduceMotion;
    if (hint) hint.textContent = fallback ? 'Using Solid on this device.' : 'Applies to navigation and controls.';
    for (const [key, value] of [['palette', palette], ['accent', accent]]) {
      document.querySelectorAll(`[data-${key}-choice]`).forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset[`${key}Choice`] === value));
      });
    }
    const modeHint = $('#settingsModeHint');
    if (modeHint) modeHint.textContent = theme === 'light' ? 'Light' : palette === 'classic' ? 'OLED Black' : 'Dark';
    document.body.classList.toggle('privacy', !!privacy);
    if (appearanceChanged) $('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
    const privacyLabel = privacy ? 'Show' : 'Hide';
    const privacyTitle = `${privacyLabel} amounts`;
    syncDisplayButton('privacyBtn', privacy ? '👁 Show' : '🙈 Privacy', privacyTitle, !!privacy, null, lessMotion);
    syncDisplayButton('iosPrivacyBtn', privacyLabel, privacyTitle, !!privacy, privacy ? 'show' : 'hide', lessMotion);
    syncDisplayButton('settingsPrivacyBtn', privacyLabel, privacyTitle, !!privacy, null, lessMotion);
    const dark = theme === 'dark', themeLabel = dark ? 'Light' : 'Dark';
    const themeTitle = `Switch to ${themeLabel.toLowerCase()} theme`;
    syncDisplayButton('themeBtn', `${dark ? '☀️' : '🌙'} ${themeLabel}`, themeTitle, dark, null, lessMotion);
    syncDisplayButton('iosThemeBtn', themeLabel, themeTitle, dark, themeLabel.toLowerCase(), lessMotion);
    syncDisplayButton('settingsThemeBtn', themeLabel, themeTitle, dark, null, lessMotion);
  }
  function syncMonth() {
    const label = UI.monthName(ui.ym);
    $('#monthLabelText').textContent = label;
    $('#monthLabel').setAttribute('aria-label', `Choose month, ${label}`);
    $('#prevMonth').disabled = ui.ym === '1000-01';
    $('#nextMonth').disabled = ui.ym === '9999-12';
  }
  function mountNavigation() {
    $('#nav').innerHTML = Object.entries(ROUTES).filter(([k]) => k !== 'more').map(([k, label]) =>
      `<a class="nav-link" href="#/${k}">${navIcon(k)}${label}${k === 'installments' ? ' <span class="badge bad" id="navLateCount" style="margin-left:auto" hidden></span>' : ''}</a>`).join('');
    $('#bottomNav').innerHTML = '<span class="nav-selection" aria-hidden="true"></span>' + BOTTOM_ORDER.map((k) => {
      const label = BOTTOM[k], name = label === ROUTES[k] ? '' : ` aria-label="${label}, ${ROUTES[k]}"`;
      return `<a href="#/${k}"${name}>${navIcon(k)}<span>${label}</span></a>`;
    }).join('');
  }
  function syncNavigation(r) {
    const bottomRoute = Object.prototype.hasOwnProperty.call(BOTTOM, r) ? r : 'more';
    $('#bottomNav').style.setProperty('--nav-slot', BOTTOM_ORDER.indexOf(bottomRoute));
    for (const [selector, selected] of [['#nav a', r], ['#bottomNav a', bottomRoute]]) {
      document.querySelectorAll(selector).forEach((link) => {
        const active = link.hash === `#/${selected}`;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      });
    }
    const lateCount = S().installments.filter((it) => Installments.stats(it).behind > 0).length;
    const badge = $('#navLateCount');
    badge.hidden = lateCount === 0;
    badge.textContent = lateCount || '';
  }
  function render() {
    const r = route();
    syncDisplaySettings();
    syncNavigation(r);
    $('#pageTitle').textContent = ROUTES[r];
    syncMonth();
    const view = $('#view'), previous = view.dataset.route;
    if (previous !== r) {
      const content = document.createElement('div');
      if (previous && document.documentElement.dataset.reduceMotion !== 'true') {
        content.className = 'route-entry';
        content.style.setProperty('--route-shift', ROUTE_ORDER.indexOf(r) > ROUTE_ORDER.indexOf(previous) ? '5px' : '-5px');
        content.addEventListener('animationend', (event) => {
          if (event.target === content && event.animationName === 'route-enter') content.classList.remove('route-entry');
        });
      }
      view.textContent = '';
      view.appendChild(content);
      view.dataset.route = r;
    }
    view.firstElementChild.innerHTML = Views[r](ui.ym, ui);
    if (r === 'settings') { bindSettings(); syncDisplaySettings(); paintSync(); }
    Guide.afterRender();
  }
  const refresh = (msg) => { render(); if (msg) toast(msg); };
  async function saveEdit(mutate, base, message) {
    const scope = Store.scope();
    const result = await Store.commit(mutate, { base });
    if (scope !== Store.scope()) return false;
    if (result !== false) refresh(message);
    return result;
  }
  const guestOnly = () => {
    if (!Store.inAccount()) return true;
    toast('Switch to Guest to restore, reset, or load demo data.');
    return false;
  };
  function setMonth(ym) {
    ui.ym = ym;
    if (route() === 'settings') syncMonth(); else render();
  }
  function chooseMonth() {
    const [selectedYear, selectedMonth] = ui.ym.split('-').map(Number);
    const buttons = MONTHS.map((name, i) => `<button type="button" data-month="${i + 1}">${esc(name.slice(0, 3))}</button>`).join('');
    openModal('Choose month', `<div class="month-select-year">
      <button class="icon-btn" type="button" id="monthPickerPreviousYear" aria-label="Previous year">‹</button>
      <label class="field" for="monthPickerYear">Year<input id="monthPickerYear" type="number" inputmode="numeric" min="1000" max="9999" step="1" value="${selectedYear}" required /></label>
      <button class="icon-btn" type="button" id="monthPickerNextYear" aria-label="Next year">›</button>
    </div><div class="month-select-grid" id="monthPickerMonths" role="group" aria-label="Choose a month">${buttons}</div>
    <div class="row-actions"><button class="btn ghost" type="button" id="monthPickerToday">This month</button></div>`, (body) => {
      const year = $('#monthPickerYear', body), previous = $('#monthPickerPreviousYear', body), next = $('#monthPickerNextYear', body);
      const months = $('#monthPickerMonths', body);
      const update = () => {
        const valid = year.checkValidity(), value = Number(year.value);
        previous.disabled = valid && value <= 1000;
        next.disabled = valid && value >= 9999;
        months.querySelectorAll('button').forEach((button) => {
          const month = Number(button.dataset.month);
          button.setAttribute('aria-label', `${MONTHS[month - 1]}${valid ? ` ${value}` : ''}`);
          button.setAttribute('aria-pressed', String(valid && value === selectedYear && month === selectedMonth));
        });
      };
      const changeYear = (delta) => {
        if (!year.reportValidity()) { year.focus(); return; }
        year.value = String(Number(year.value) + delta); update();
      };
      year.addEventListener('input', update);
      previous.onclick = () => changeYear(-1);
      next.onclick = () => changeYear(1);
      months.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-month]');
        if (!button) return;
        if (!year.reportValidity()) { year.focus(); return; }
        const ym = `${Number(year.value)}-${button.dataset.month.padStart(2, '0')}`;
        closeModal(); setMonth(ym);
      });
      $('#monthPickerToday', body).onclick = () => { closeModal(); setMonth(Store.monthKey(Store.todayISO())); };
      update();
    }, { noFocus: true });
  }

  /* ---------- Option helpers ---------- */
  const accOpts = () => S().accounts.map((a) => [a.id, `${Views.ACC_ICON[a.type] || ''} ${a.name}`]);
  const catOpts = (type) => S().categories.filter((c) => (type === 'income' ? c.group === 'income' : c.group !== 'income')).map((c) => [c.id, `${c.icon} ${c.name}`]);
  /** No account yet? Guide the user to add one instead of failing silently */
  const needAccount = () => {
    if (S().accounts.length) return false;
    toast('First, add where your money is 🏦');
    Guide.start('account');
    return true;
  };

  /* ---------- Budget suggestion (50/30/20, respects bills, debts & installments) ---------- */
  function suggestBudget() {
    const s = S(), inc = Store.expectedIncome(ui.ym); if (!inc) return null;
    const by = (n) => Store.catByName(n);
    const billsIn = (n) => { const c = by(n); return c ? s.bills.filter((b) => b.categoryId === c.id).reduce((a, b) => a + +b.amount, 0) : 0; };
    const needs = inc * 0.5, wants = inc * 0.3, save = inc * 0.2;
    const debtMin = s.debts.filter((d) => d.balance > 0).reduce((a, d) => a + +d.minPayment, 0), inst = Store.installmentMonthly();
    const r50 = (x) => Math.max(0, Math.round(x / 50) * 50);
    const out = {}, set = (n, v) => { const c = by(n); if (c) out[c.id] = r50(v); };
    set('Housing', Math.max(billsIn('Housing'), needs * 0.4)); set('Food', needs * 0.3); set('Transport', needs * 0.15);
    set('Utilities', Math.max(billsIn('Utilities'), needs * 0.1)); set('Health', needs * 0.05);
    const subs = Math.max(billsIn('Subscriptions'), wants * 0.1);
    let wantsLeft = wants - subs, savings = save - debtMin - inst, warn = '';
    if (savings < 0) { wantsLeft += savings; savings = 0; warn = `Your debt minimums + installments (${UI.money(debtMin + inst)}) are more than 20% of income, so we took the difference from “Wants”.`; }
    if (wantsLeft < 0) { wantsLeft = 0; warn = `⚠️ Debt + installment payments (${UI.money(debtMin + inst)}) are very high for your income. Avoid new debt and consider extra income or restructuring.`; }
    set('Subscriptions', subs); set('Wants', wantsLeft); set('Debt Payment', debtMin); set('Installments', inst); set('Savings', savings);
    return { inc, out, warn, debtMin, inst };
  }

  /* ---------- Actions ---------- */
  const A = {
    go: (id) => { location.hash = '#/' + id; },
    tab: (id, el) => { ui[el.dataset.key] = id; render(); },

    /* Setup guide */
    openProfile: () => profileForm(),
    guideStart: (id) => Guide.start(id),
    restartGuide: () => (Guide.isActive() ? Guide.openPanel() : Guide.restart()),
    startOwn: () => guestOnly() && confirm('Remove the demo data and start your own guided setup?', () => { Store.reset('empty'); location.hash = '#/dashboard'; render(); Guide.start('profile'); }, 'Start my setup'),

    addTx: () => txForm(null),
    editTx: (id) => txForm(S().transactions.find((t) => t.id === id)),
    delTx: (id) => confirm('Delete this transaction?', (base) => saveEdit((draft) => Edit.remove(draft, 'transactions', id), base, 'Transaction deleted')),

    setBudget: (id) => { const c = Store.cat(id); form({ title: `Monthly budget · ${c.icon} ${c.name}`, fields: [{ name: 'amount', label: 'Amount per month', type: 'number', value: S().budgets[id] || '', min: 0 }], onSubmit: (v, base) => saveEdit((draft) => { draft.budgets[id] = v.amount; }, base, 'Budget saved') }); },
    autoBudget: () => {
      const sug = suggestBudget();
      if (!sug) { toast('Tell us your monthly income first'); return profileForm(); }
      const cats = S().categories.filter((c) => c.group !== 'income');
      const grp = { needs: 'Needs · 50%', wants: 'Wants · 30%', savings: 'Savings & debt · 20%' };
      form({ title: '✨ Your suggested budget', submitLabel: 'Apply budget', wide: true,
        intro: `<div class="callout" style="margin-bottom:12px">Based on <b>${UI.money(sug.inc)}</b>/month: Needs ${UI.money(sug.inc * 0.5)} · Wants ${UI.money(sug.inc * 0.3)} · Savings & debt ${UI.money(sug.inc * 0.2)}.<br><small>Bills you added set the minimum for their category. Debt Payment = your minimums; Installments = your monthly amortizations.</small></div>${sug.warn ? `<div class="tip" style="margin-bottom:12px">${sug.warn}</div>` : ''}`,
        fields: cats.map((c) => ({ name: c.id, label: `${c.icon} ${c.name} (${grp[c.group] || c.group})`, type: 'number', value: sug.out[c.id] ?? (S().budgets[c.id] || 0), min: 0, half: true })),
        onChange: (v) => { const t = Object.values(v).reduce((a, x) => a + (+x || 0), 0), d = sug.inc - t; return `<div class="callout">Total budgeted <b>${UI.money(t)}</b> of ${UI.money(sug.inc)} · ${d === 0 ? '✅ every peso has a job' : d > 0 ? `<span class="pos">${UI.money(d)} unassigned</span>` : `<span class="neg">${UI.money(-d)} over income</span>`}</div>`; },
        onSubmit: (v, base) => saveEdit((draft) => { Object.entries(v).forEach(([id, amt]) => { draft.budgets[id] = +amt || 0; }); }, base, 'Budget applied 🎯') });
    },
    toggleRollover: () => saveEdit((draft) => { draft.settings.rollover = !draft.settings.rollover; }),
    addCat: () => catForm(), editCat: (id) => catForm(Store.cat(id)),

    afford: () => form({ title: '🤔 Can I afford this?', submitLabel: 'Check', fields: [{ name: 'name', label: 'What is it?', placeholder: 'e.g. New shoes' }, { name: 'price', label: 'Price', type: 'number', required: true, min: 1 }, { name: 'cat', label: 'Category', type: 'select', options: catOpts('expense'), value: (Store.catByName('Wants') || {}).id }],
      onSubmit: (v, base) => { setTimeout(() => { if (base.scope === Store.scope()) affordResult(v); }, 0); } }),

    addDebt: () => debtForm(), editDebt: (id) => debtForm(S().debts.find((d) => d.id === id)),
    delDebt: (id) => confirm('Delete this debt?', (base) => saveEdit((draft) => Edit.remove(draft, 'debts', id), base, 'Debt deleted')),
    payDebt: (id) => { if (needAccount()) return; const d = S().debts.find((x) => x.id === id); form({ title: `Pay ${d.name}`, submitLabel: 'Record payment', fields: [{ name: 'amount', label: `Amount (balance ${UI.moneyText(d.balance)})`, type: 'number', value: d.minPayment, required: true, min: 1 }, { name: 'acc', label: 'Pay from', type: 'select', options: accOpts() }, { name: 'date', label: 'Date', type: 'date', value: Store.todayISO() }],
      onSubmit: (v, base) => saveEdit((draft) => Edit.payDebt(draft, id, v.amount, v.acc, v.date), base, v.amount >= d.balance ? `🎉 ${d.name} is PAID OFF!` : 'Payment recorded') }); },
    payDebtPick: () => { const act = S().debts.filter((d) => d.balance > 0); if (!act.length) return S().debts.length ? toast('No active debts 🎉') : Guide.start('debts'); A.payDebt(DebtEngine.order(act, S().settings.strategy, S().settings.customOrder)[0].id); },
    setStrategy: (_, el) => saveEdit((draft) => { draft.settings.strategy = el.value; if (!Store.inAccount()) draft.settings.onboard.done.strategy = true; }, undefined, `Strategy set to ${el.value}`),
    moveDebt: (id, el) => saveEdit((draft) => { const s = draft.settings, ordered = DebtEngine.order(draft.debts, 'custom', s.customOrder).map((d) => d.id); const i = ordered.indexOf(id), j = i + Number(el.dataset.dir); if (i < 0 || j < 0 || j >= ordered.length) return false; [ordered[i], ordered[j]] = [ordered[j], ordered[i]]; s.customOrder = ordered; }),
    saveExtra: (id) => saveEdit((draft) => { draft.settings.extra = Number(id); }, undefined, 'Extra payment saved to your plan'),

    addInst: () => instForm(), editInst: (id) => instForm(S().installments.find((x) => x.id === id)),
    delInst: (id) => confirm('Delete this installment? (Past payment transactions are kept.)', (base) => saveEdit((draft) => { draft.transactions.forEach((t) => { if (t.installmentId === id) { delete t.installmentId; delete t.instTerms; } }); Edit.remove(draft, 'installments', id); }, base, 'Installment deleted')),
    payInst: (id) => {
      if (needAccount()) return;
      const it = S().installments.find((x) => x.id === id), st = Installments.stats(it);
      if (st.done) return toast('Already fully paid 🎉');
      const opts = [[1, `1 term (${st.paid + 1}/${st.terms})`]];
      if (st.behind > 1) opts.push([st.behind, `Catch up: ${st.behind} late terms`]);
      if (st.left > 1) opts.push([st.left, `Pay off all ${st.left} remaining terms`]);
      form({ title: `Pay ${it.icon || ''} ${it.name}`, submitLabel: 'Record payment',
        intro: st.behind ? `<div class="tip" style="margin-bottom:12px;background:var(--bad-50)">⚠️ ${st.behind} term(s) overdue. Paying now stops further late fees.</div>` : '',
        fields: [{ name: 'count', label: 'How many terms?', type: 'select', options: opts, value: st.behind > 1 ? st.behind : 1 }, { name: 'acc', label: 'Pay from', type: 'select', options: accOpts(), value: it.accountId }, { name: 'date', label: 'Date', type: 'date', value: Store.todayISO() }],
        onChange: (v) => { const n = +v.count; const after = Math.min(st.terms, st.paid + n); return `<div class="callout">Amount: <b>${UI.money(n * st.monthly)}</b><div style="margin:8px 0">${UI.progress(UI.pct(after, st.terms))}</div><small>After this: ${after}/${st.terms} paid (${UI.pct(after, st.terms)}%) · ${UI.money((st.terms - after) * st.monthly)} remaining</small></div>`; },
        onSubmit: (v, base) => saveEdit((draft) => Edit.payInstallment(draft, id, +v.count, v.acc, v.date), base, +v.count >= st.left ? `🎉 ${it.name} is FULLY PAID!` : `Paid · ${st.paid + +v.count}/${st.terms} done`) });
    },

    addGoal: (id) => goalForm(null, id === 'ef'), editGoal: (id) => goalForm(S().goals.find((g) => g.id === id)),
    delGoal: (id) => confirm('Delete this goal?', (base) => saveEdit((draft) => Edit.remove(draft, 'goals', id), base)),
    contribute: (id) => { if (needAccount()) return; const g = S().goals.find((x) => x.id === id); form({ title: `Add money to ${g.name}`, fields: [{ name: 'amount', label: 'Amount', type: 'number', required: true, min: 1 }, { name: 'acc', label: 'From account', type: 'select', options: accOpts() }], onSubmit: (v, base) => saveEdit((draft) => Edit.contributeGoal(draft, id, v.amount, v.acc), base, g.saved + v.amount >= g.target ? `🎉 Goal reached: ${g.name}!` : 'Saved!') }); },
    addWish: () => form({ title: 'Add to cooling-off wishlist', fields: [{ name: 'name', label: 'Item', required: true }, { name: 'price', label: 'Price', type: 'number', required: true }], onSubmit: (v, base) => saveEdit((draft) => { draft.wishlist.push({ id: Store.uid(), ...v, added: Date.now() }); }, base, 'Added. Revisit in 24 hours.') }),
    delWish: (id) => saveEdit((draft) => Edit.remove(draft, 'wishlist', id), undefined, 'Removed from wishlist 💪'),

    addBill: () => billForm(), editBill: (id) => billForm(S().bills.find((b) => b.id === id)),
    delBill: (id) => confirm('Remove this bill/subscription?', (base) => saveEdit((draft) => Edit.remove(draft, 'bills', id), base, 'Removed')),
    payBill: (id, el) => { if (needAccount()) return; return saveEdit((draft) => Edit.payBill(draft, id, el.dataset.ym || ui.ym), undefined, 'Bill marked as paid'); },

    addAccount: () => accountForm(), editAccount: (id) => accountForm(Store.acct(id)),
    delAccount: (id) => { if (S().transactions.some((t) => t.accountId === id || t.toAccountId === id)) return toast('Account has transactions – delete those first'); confirm('Delete this account?', (base) => saveEdit((draft) => { if (S().transactions.some((t) => t.accountId === id || t.toAccountId === id)) { toast('Account has transactions – delete those first'); return false; } Edit.remove(draft, 'accounts', id); }, base)); },
    transfer: (id) => { if (S().accounts.length < 2) return toast('Add a second account to transfer between them'); form({ title: 'Transfer between accounts', fields: [{ name: 'from', label: 'From', type: 'select', options: accOpts(), value: id }, { name: 'to', label: 'To', type: 'select', options: accOpts(), value: S().accounts.find((a) => a.id !== id).id }, { name: 'amount', label: 'Amount', type: 'number', required: true, min: 1 }, { name: 'date', label: 'Date', type: 'date', value: Store.todayISO() }],
      onSubmit: (v, base) => { if (v.from === v.to) { toast('Pick two different accounts'); return false; } return saveEdit((draft) => { Edit.upsert(draft, 'transactions', { type: 'transfer', amount: v.amount, accountId: v.from, toAccountId: v.to, categoryId: null, date: v.date, note: 'Transfer' }); }, base, 'Transfer saved'); } }); },

    exportCsv: () => {
      const rows = [['Date', 'Type', 'Category', 'Account', 'To Account', 'Amount', 'Note']].concat(S().transactions.slice().sort((a, b) => a.date.localeCompare(b.date)).map((t) => [t.date, t.type, (Store.cat(t.categoryId) || {}).name || '', (Store.acct(t.accountId) || {}).name || '', (Store.acct(t.toAccountId) || {}).name || '', t.amount, t.note || '']));
      UI.download(`pesopath-transactions-${Store.todayISO()}.csv`, rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    },
    importCsv: () => { if (needAccount()) return; openModal('Import bank statement (CSV)', `<div class="form"><p class="muted">CSV with headers <b>Date, Description, Amount</b> (optional <b>Category</b>). Negative amounts = expenses, positive = income. Dates as YYYY-MM-DD.</p>
      <label class="field">Account<select id="impAcc">${accOpts().map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label><input type="file" id="impFile" accept=".csv,text/csv"/><div class="row-actions"><button class="btn primary" id="impGo">Import</button></div></div>`, (b) => {
      const base = Store.snapshot();
      $('#impGo', b).onclick = async (event) => {
        const button = event.currentTarget, f = $('#impFile', b).files[0], acc = $('#impAcc', b).value;
        if (!f) return toast('Choose a file');
        button.disabled = true;
        try {
          const txt = await f.text();
          if (!button.isConnected || base.scope !== Store.scope()) return;
          const n = await Store.commit((draft) => importCsv(draft, txt, acc), { base });
          if (button.isConnected && n !== false) { closeModal(); refresh(`Imported ${n} transaction(s)`); }
        } catch (error) { if (button.isConnected) UI.saveError(error); }
        finally { button.disabled = false; }
      };
    }); },
    exportJson: () => UI.download(`pesopath-backup-${Store.todayISO()}.json`, JSON.stringify(Store.inAccount() ? SyncData.exportBudget(S()) : S(), null, 2), 'application/json'),
    importJson: () => { if (!guestOnly()) return; const scope = Store.scope(); const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json'; inp.onchange = async () => { if (!inp.files[0]) return; try { const t = await inp.files[0].text(); if (scope !== Store.scope() || !guestOnly()) return; const d = JSON.parse(t); if (!d.settings || !d.transactions) throw 0; Store.replace(d); refresh('Backup restored'); } catch { toast('Invalid backup file'); } }; inp.click(); },
    resetDemo: () => guestOnly() && confirm('Replace everything with demo data?', () => { Store.reset('demo'); location.hash = '#/dashboard'; refresh('Demo data loaded'); }),
    resetEmpty: () => guestOnly() && confirm('Delete ALL data and start a fresh guided setup?', () => { Store.reset('empty'); location.hash = '#/dashboard'; render(); Guide.start('profile'); }, 'Clear & start setup'),
    setPin: () => form({ title: 'PIN lock', fields: [{ name: 'pin', label: 'New 4–6 digit PIN (leave blank to remove)', type: 'password' }], onSubmit: (v) => { if (v.pin && !/^\d{4,6}$/.test(v.pin)) { toast('PIN must be 4–6 digits'); return false; } S().settings.pin = v.pin || ''; Store.save(); refresh(v.pin ? 'PIN set' : 'PIN removed'); } }),
  };

  /* ---------- Forms ---------- */
  function profileForm() {
    const st = S().settings;
    const preset = ['15,30', '5,20', '10,25', '30', '15'];
    const cur = st.paydays.join(',');
    form({ title: '👤 About you', submitLabel: 'Save & continue', guideKey: 'profile',
      intro: '<p class="muted" style="margin:0 0 12px">This helps PesoPath suggest a budget and plan around your paydays. You can change it later in Settings.</p>',
      fields: [
        { name: 'name', label: 'Your first name', value: st.name, placeholder: 'e.g. Juan' },
        { name: 'monthlyIncome', label: 'Monthly take-home income', type: 'number', value: st.monthlyIncome || '', required: true, min: 1, placeholder: 'e.g. 35000' },
        { name: 'payFreq', label: 'When do you get paid?', type: 'select', value: preset.includes(cur) ? cur : 'custom',
          options: [['15,30', 'Twice a month — 15th & 30th (kinsenas)'], ['5,20', 'Twice a month — 5th & 20th'], ['10,25', 'Twice a month — 10th & 25th'], ['30', 'Once a month — 30th'], ['15', 'Once a month — 15th'], ['custom', 'Other days…']] },
        { name: 'paydaysCustom', label: 'Paydays (day of month, comma separated)', value: preset.includes(cur) ? '' : cur, placeholder: 'e.g. 7, 22', show: (v) => v.payFreq === 'custom' },
        { name: 'currency', label: 'Currency symbol', value: st.currency, half: true },
        { name: 'starterEF', label: 'Starter emergency fund goal', type: 'number', value: st.starterEF, half: true, min: 0 },
      ],
      onSubmit: (v, base) => {
        const raw = v.payFreq === 'custom' ? v.paydaysCustom : v.payFreq;
        const pd = raw.split(',').map((x) => parseInt(x, 10)).filter((x) => x >= 1 && x <= 31);
        if (!pd.length) { toast('Enter at least one payday (1–31)'); return false; }
        return saveEdit((draft) => {
          Object.assign(draft.settings, { name: v.name.trim(), monthlyIncome: v.monthlyIncome, paydays: pd, currency: v.currency.trim() || '₱', starterEF: v.starterEF || 0 });
          if (!Store.inAccount()) draft.settings.onboard.done.profile = true;
        }, base, `Nice to meet you${v.name.trim() ? ', ' + v.name.trim() : ''}! 👋`);
      } });
  }
  function txForm(t) {
    if (needAccount()) return;
    const isEdit = !!(t && t.id);
    const type = (t && t.type) || 'expense';
    const s = S().settings;
    form({
      title: isEdit ? 'Edit transaction' : 'Add transaction',
      fields: [
        { name: 'type', label: 'Type', type: 'select', options: [['expense', '➖ Expense'], ['income', '➕ Income'], ['transfer', '🔁 Transfer']], value: type },
        { name: 'amount', label: 'Amount', type: 'number', value: t ? t.amount : '', required: true, min: 0.01, half: true, placeholder: !t && s.monthlyIncome && !s.privacy ? `e.g. ${Math.round(s.monthlyIncome / Math.max(1, s.paydays.length))}` : '' },
        { name: 'date', label: 'Date', type: 'date', value: t ? t.date : Store.todayISO(), required: true, half: true },
        { name: 'categoryId', label: 'Category', type: 'select', options: catOpts('expense'), value: t && t.categoryId, show: (v) => v.type === 'expense' },
        { name: 'incomeCat', label: 'Income source', type: 'select', options: catOpts('income'), value: t && t.categoryId, show: (v) => v.type === 'income' },
        { name: 'accountId', label: 'Account', type: 'select', options: accOpts(), value: t && t.accountId },
        { name: 'toAccountId', label: 'To account', type: 'select', options: accOpts(), value: t && t.toAccountId, show: (v) => v.type === 'transfer' },
        { name: 'note', label: 'Note', value: t ? t.note : '', placeholder: 'e.g. Groceries at SM, Salary' },
        { name: 'recurring', label: 'Make this recurring monthly (adds it to Bills)', type: 'checkbox', show: (v) => v.type === 'expense' && !isEdit },
      ],
      onSubmit: async (v, base) => {
        if (v.type === 'transfer' && v.accountId === v.toAccountId) { toast('Pick two different accounts'); return false; }
        if (isEdit && (t.debtId || t.installmentId || t.goalId || t.billId) && (v.type !== t.type || v.amount !== t.amount)) {
          toast('Delete and record the payment again to change its amount or type.'); return false;
        }
        const rec = { type: v.type, amount: v.amount, date: v.date, accountId: v.accountId, note: v.note.trim(), categoryId: v.type === 'expense' ? v.categoryId : v.type === 'income' ? v.incomeCat : null, toAccountId: v.type === 'transfer' ? v.toAccountId : null };
        if (!rec.note && v.type === 'income') rec.note = (Store.cat(v.incomeCat) || {}).name || 'Income';
        if (isEdit) rec.id = t.id;
        await saveEdit((draft) => {
          Edit.upsert(draft, 'transactions', rec);
          if (v.recurring && v.type === 'expense' && !isEdit) {
            const c = draft.categories.find((row) => row.id === v.categoryId);
            const ym = v.date.slice(0, 7);
            const bill = Edit.upsert(draft, 'bills', { name: v.note || (c ? c.name : 'Bill'), amount: v.amount, dueDay: +v.date.slice(8), categoryId: v.categoryId, accountId: v.accountId, subscription: c?.name === 'Subscriptions', paid: { [ym]: true } });
            Object.assign(rec, { billId: bill.id, billMonth: ym });
          }
        }, base, isEdit ? 'Transaction updated' : 'Transaction added');
        if (base.scope === Store.scope()) checkOverspend(rec);
      },
    });
  }
  function checkOverspend(t) {
    if (t.type !== 'expense' || !t.categoryId) return;
    const ym = t.date.slice(0, 7), b = Store.budgetFor(t.categoryId, ym); if (!b) return;
    const p = UI.pct(Store.spendByCategory(ym)[t.categoryId] || 0, b), c = Store.cat(t.categoryId);
    const scope = Store.scope();
    if (p >= 80) setTimeout(() => { if (scope === Store.scope()) toast(p >= 100 ? `🔴 ${c.name} is over budget (${p}%)` : `🟠 ${c.name} budget at ${p}%`); }, 2400);
  }
  function instForm(it) {
    if (needAccount()) return;
    form({ title: it ? 'Edit installment' : 'Add installment',
      intro: it ? '' : '<div class="tip" style="margin-bottom:12px">💡 For gadgets, appliances, furniture etc. bought via Home Credit, SPayLater, BillEase, Atome or credit-card installment.</div>',
      fields: [
        { name: 'name', label: 'Item', value: it && it.name, required: true, placeholder: 'e.g. iPhone 16, Ref, Sofa' },
        { name: 'icon', label: 'Emoji', value: (it && it.icon) || '📦', half: true },
        { name: 'provider', label: 'Provider', value: it && it.provider, placeholder: 'Home Credit, SPayLater…', half: true },
        { name: 'principal', label: 'Cash price', type: 'number', value: it && it.principal, required: true, min: 1, half: true },
        { name: 'monthly', label: 'Monthly amortization', type: 'number', value: it && it.monthly, required: true, min: 1, half: true },
        { name: 'terms', label: 'Terms (months)', type: 'number', value: it ? it.terms : 12, required: true, min: 1, max: 120, step: 1, half: true },
        { name: 'dueDay', label: 'Due day of month', type: 'number', value: it ? it.dueDay : 15, required: true, min: 1, max: 31, step: 1, half: true },
        { name: 'start', label: 'First payment month', type: 'month', value: it ? it.start : Store.monthKey(Store.todayISO()), required: true, half: true },
        { name: 'paidTerms', label: 'Terms already paid', type: 'number', value: it ? it.paidTerms : 0, min: 0, step: 1, half: true },
        { name: 'accountId', label: 'Usually paid from', type: 'select', options: accOpts(), value: it && it.accountId },
      ],
      onChange: (v) => {
        if (!v.monthly || !v.terms || !v.start) return '';
        const st = Installments.stats({ ...v, paidTerms: Math.min(v.paidTerms, v.terms) });
        return `<div class="callout"><div style="display:flex;justify-content:space-between"><span>Total you’ll pay</span><b>${UI.money(st.total)}</b></div>
          <div style="display:flex;justify-content:space-between"><span>Interest / markup</span><b class="${st.interest ? 'neg' : 'pos'}">${st.interest ? UI.money(st.interest) + ` (${st.addOnRate.toFixed(2)}%/mo)` : '0% ✅'}</b></div>
          <div style="display:flex;justify-content:space-between"><span>Last payment</span><b>${UI.monthName(st.endYm)}</b></div>
          <div style="margin-top:8px">${UI.progress(st.pct)}</div><small>${st.paid}/${st.terms} paid${st.behind ? ` · <span class="neg">${st.behind} behind schedule</span>` : ''}</small></div>`;
      },
      onSubmit: (v, base) => {
        if (v.paidTerms > v.terms) { toast('Paid terms can’t exceed total terms'); return false; }
        if (v.dueDay < 1 || v.dueDay > 31) { toast('Due day must be 1–31'); return false; }
        if (v.monthly * v.terms < v.principal) { toast('Monthly × terms is less than the cash price — check the numbers'); return false; }
        return saveEdit((draft) => { Edit.upsert(draft, 'installments', { ...(it ? { id: it.id } : {}), ...v, terms: Math.round(v.terms), paidTerms: Math.round(v.paidTerms), dueDay: Math.round(v.dueDay) }); }, base, 'Installment saved');
      } });
  }
  function catForm(c) {
    const deleteBase = Store.snapshot();
    form({ title: c ? 'Edit category' : 'New category', fields: [{ name: 'name', label: 'Name', value: c && c.name, required: true }, { name: 'icon', label: 'Emoji icon', value: (c && c.icon) || '🏷️', half: true }, { name: 'color', label: 'Color', type: 'color', value: (c && c.color) || '#16a34a', half: true }, { name: 'group', label: 'Group', type: 'select', options: [['needs', 'Needs'], ['wants', 'Wants'], ['savings', 'Savings & debt'], ['income', 'Income']], value: c && c.group }],
      extraButtons: c ? `<button type="button" class="btn danger" id="delCat">Delete</button>` : '',
      onSubmit: (v, base) => saveEdit((draft) => { Edit.upsert(draft, 'categories', { ...(c ? { id: c.id } : {}), ...v }); }, base, 'Category saved') });
    if (c) $('#delCat').onclick = async (event) => {
      const button = event.currentTarget;
      if (S().transactions.some((t) => t.categoryId === c.id)) return toast('Category is in use');
      button.disabled = true;
      try {
        await saveEdit((draft) => { Edit.remove(draft, 'categories', c.id); delete draft.budgets[c.id]; }, deleteBase, 'Category deleted');
        if (button.isConnected) closeModal();
      } catch (error) { if (button.isConnected) UI.saveError(error); }
      finally { button.disabled = false; }
    };
  }
  function debtForm(d) {
    form({ title: d ? 'Edit debt' : 'Add debt',
      intro: d ? '' : '<div class="tip" style="margin-bottom:12px">💡 Monthly rate × 12 = APR. e.g. 3%/month ≈ 36% APR. Not sure? Credit cards ≈ 36%, lending apps 36–60%, salary loans ≈ 10–12%.</div>',
      fields: [
        { name: 'name', label: 'Creditor / name', value: d && d.name, required: true, placeholder: 'e.g. BPI Credit Card' },
        { name: 'type', label: 'Type', type: 'select', options: Object.entries(Views.DEBT_TYPES), value: d && d.type },
        { name: 'balance', label: 'Current balance', type: 'number', value: d && d.balance, required: true, min: 0, half: true },
        { name: 'apr', label: 'Interest rate (APR % per year)', type: 'number', value: d && d.apr, required: true, min: 0, half: true },
        { name: 'minPayment', label: 'Minimum monthly payment', type: 'number', value: d && d.minPayment, required: true, min: 0, half: true },
        { name: 'dueDay', label: 'Due day of month', type: 'number', value: (d && d.dueDay) || 15, required: true, min: 1, step: 1, half: true },
        { name: 'overdue', label: 'Currently overdue / in collections', type: 'checkbox', value: d && d.overdue },
      ], onSubmit: (v, base) => {
        if (v.dueDay < 1 || v.dueDay > 31) { toast('Due day must be 1–31'); return false; }
        const tip = v.apr > 0 && v.minPayment <= (v.balance * v.apr) / 1200 ? ' ⚠️ Minimum doesn’t cover interest!' : '';
        return saveEdit((draft) => { Edit.upsert(draft, 'debts', { ...(d ? { id: d.id, original: Math.max(+d.original || 0, v.balance) } : { original: v.balance }), ...v }); }, base, (d ? 'Debt saved' : 'Debt added — add another or continue') + tip);
      } });
  }
  function goalForm(g, emergency) {
    const avg = Store.avgMonthlyExpense(ui.ym) || (+S().settings.monthlyIncome * 0.8);
    form({ title: g ? 'Edit goal' : emergency ? 'Create emergency fund' : 'New goal', fields: [
      { name: 'name', label: 'Goal name', value: g ? g.name : emergency ? 'Emergency Fund' : '', required: true },
      { name: 'icon', label: 'Emoji', value: (g && g.icon) || (emergency ? '🛡️' : '🎯'), half: true },
      { name: 'deadline', label: 'Target date (optional)', type: 'date', value: g && g.deadline, half: true },
      { name: 'target', label: 'Target amount', type: 'number', value: g ? g.target : emergency ? Math.round((avg * 3) / 1000) * 1000 || 60000 : '', required: true, min: 1, half: true },
      { name: 'saved', label: 'Already saved', type: 'number', value: g ? g.saved : 0, min: 0, half: true },
    ], onSubmit: (v, base) => saveEdit((draft) => { Edit.upsert(draft, 'goals', { ...(g ? { id: g.id } : { emergency: !!emergency }), ...v }); }, base, 'Goal saved') });
  }
  function billForm(b) {
    form({ title: b ? 'Edit bill' : 'Add bill / subscription', fields: [
      { name: 'name', label: 'Name', value: b && b.name, required: true, placeholder: 'e.g. Meralco' },
      { name: 'amount', label: 'Amount', type: 'number', value: b && b.amount, required: true, half: true },
      { name: 'dueDay', label: 'Due day', type: 'number', value: (b && b.dueDay) || 15, required: true, min: 1, step: 1, half: true },
      { name: 'categoryId', label: 'Category', type: 'select', options: catOpts('expense'), value: (b && b.categoryId) || (Store.catByName('Housing') || {}).id },
      { name: 'accountId', label: 'Paid from', type: 'select', options: accOpts(), value: b && b.accountId },
      { name: 'subscription', label: 'This is a subscription (Netflix, Spotify…)', type: 'checkbox', value: b && b.subscription },
    ], onSubmit: (v, base) => {
      if (v.dueDay < 1 || v.dueDay > 31) { toast('Due day must be 1–31'); return false; }
      return saveEdit((draft) => { Edit.upsert(draft, 'bills', { ...(b ? { id: b.id } : { paid: {} }), ...v }); }, base, b ? 'Bill saved' : 'Bill added — add another or continue');
    } });
    // Smart category guess from the bill name (until the user picks one themselves)
    const f = $('#mform'); let touched = !!b;
    f.elements.categoryId.addEventListener('change', (e) => { if (e.isTrusted) touched = true; });
    const RULES = [[/rent|upa|condo|apartment|dorm|amortization|association/i, 'Housing', false], [/meralco|electric|veco|water|maynilad|manila water|pldt|globe|smart|converge|sky|internet|wifi|fiber|gas|lpg|postpaid/i, 'Utilities', false],
      [/netflix|spotify|youtube|disney|hbo|prime|apple|icloud|google one|viu|iwant|canva|chatgpt|gym/i, 'Subscriptions', true], [/insurance|philhealth|hmo|maxicare|medicine/i, 'Health', false], [/tuition|school/i, 'Housing', false]];
    f.elements.name.addEventListener('input', () => {
      if (touched) return;
      const hit = RULES.find(([re]) => re.test(f.elements.name.value)); if (!hit) return;
      const c = Store.catByName(hit[1]); if (!c) return;
      f.elements.categoryId.value = c.id; f.elements.subscription.checked = hit[2];
      f.elements.categoryId.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  function accountForm(a) {
    form({ title: a ? 'Edit account' : 'Add account', fields: [
      { name: 'name', label: 'Account name', value: a && a.name, required: true, placeholder: 'e.g. BDO Savings, GCash' },
      { name: 'type', label: 'Type', type: 'select', options: [['bank', '🏦 Bank'], ['ewallet', '📱 E-wallet'], ['cash', '💵 Cash'], ['other', '📁 Other']], value: a && a.type },
      { name: 'opening', label: 'Current balance', type: 'number', value: a ? a.opening : '', placeholder: '0' },
    ], onSubmit: (v, base) => saveEdit((draft) => { Edit.upsert(draft, 'accounts', { ...(a ? { id: a.id } : {}), ...v }); }, base, 'Account saved') });
  }

  function affordResult(v) {
    const s = S(), ym = Store.monthKey(Store.todayISO());
    const b = Store.budgetFor(v.cat, ym), sp = Store.spendByCategory(ym)[v.cat] || 0, left = b - sp;
    const tot = Store.monthTotals(ym), free = Store.expectedIncome(ym) - tot.expense;
    const ef = s.goals.find((g) => g.emergency), efOk = ef && ef.saved >= s.settings.starterEF;
    const highDebt = s.debts.some((d) => d.balance > 0 && d.apr >= 24);
    const lateInst = s.installments.some((it) => Installments.stats(it).behind > 0);
    const checks = [
      [b ? left >= v.price : false, b ? `Category budget left: ${UI.money(left)}` : 'No budget set for this category'],
      [free >= v.price, `Left to spend this month: ${UI.money(free)}`],
      [efOk, efOk ? 'Starter emergency fund is in place' : 'Starter emergency fund not complete'],
      [!highDebt, highDebt ? 'You still have high-interest (24%+) debt' : 'No high-interest debt'],
      [!lateInst, lateInst ? 'You have late installment payments' : 'All installments are on schedule'],
    ];
    const score = checks.filter((c) => c[0]).length;
    const verdict = score === checks.length ? ['ok', '✅ Yes, you can afford it.'] : score >= 3 ? ['warn', '🟠 Maybe — wait 24h and decide.'] : ['bad', '🔴 Not right now.'];
    openModal(`${v.name || 'This purchase'} · ${UI.moneyText(v.price)}`, `<div class="callout" style="font-size:16px"><span class="badge ${verdict[0]}" style="font-size:14px">${verdict[1]}</span></div>
      <div class="list" style="margin-top:8px">${checks.map(([ok, t]) => `<div class="item"><span>${ok ? '✅' : '❌'}</span><div class="grow">${t}</div></div>`).join('')}</div>
      <div class="row-actions" style="margin-top:12px"><button class="btn ghost" id="toWish">Add to 24h wishlist</button><button class="btn primary" id="okBtn">Got it</button></div>`, (b2) => {
      $('#okBtn', b2).onclick = closeModal;
      const base = Store.snapshot();
      $('#toWish', b2).onclick = async (event) => {
        const button = event.currentTarget; button.disabled = true;
        try { await saveEdit((draft) => { draft.wishlist.push({ id: Store.uid(), name: v.name || 'Item', price: v.price, added: Date.now() }); }, base, 'Added to wishlist'); if (button.isConnected) closeModal(); }
        catch (error) { if (button.isConnected) UI.saveError(error); }
        finally { button.disabled = false; }
      };
    });
  }

  function importCsv(draft, txt, acc) {
    if (!S().accounts.some((account) => account.id === acc)) { toast('Account is no longer available.'); return false; }
    const lines = txt.trim().split(/\r?\n/); if (lines.length < 2) return 0;
    const split = (l) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim());
    const head = split(lines[0]).map((h) => h.toLowerCase());
    const di = head.findIndex((h) => h.includes('date')), ni = head.findIndex((h) => /desc|note|details|particular/.test(h)), ai = head.findIndex((h) => h.includes('amount')), ci = head.findIndex((h) => h.includes('category'));
    if (di < 0 || ai < 0) { toast('CSV needs Date and Amount columns'); return false; }
    let n = 0;
    lines.slice(1).forEach((l) => {
      const c = split(l); const amt = parseFloat(String(c[ai]).replace(/[^\d.-]/g, '')); const d = new Date(c[di]);
      if (!isFinite(amt) || isNaN(d)) return;
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const cat = ci >= 0 ? draft.categories.find((x) => x.name.toLowerCase() === String(c[ci]).toLowerCase()) : null;
      draft.transactions.push({ id: Store.uid(), type: amt < 0 ? 'expense' : 'income', amount: Math.abs(amt), categoryId: cat ? cat.id : null, accountId: acc, toAccountId: null, date: iso, note: ni >= 0 ? c[ni] : '' });
      n++;
    });
    return n;
  }

  function paintSync() {
    const panel = $('#accountSync');
    if (!panel || !sync) return;
    const { session, active, head, busy, issue, syncing, initializing, pending, conflict, lastSync } = sync.state();
    const button = (action, label, style = 'ghost') => `<button class="btn sm ${style}" type="button" data-action="${action}" ${busy ? 'disabled' : ''}>${label}</button>`;
    const status = conflict ? 'Sync paused for review.' : issue === 'auth' ? 'Sign in again with the same Google account.' : issue === 'network' ? 'Offline or service unavailable. Edits stay on this device.' : issue === 'pending' ? 'Some edits haven’t synced yet.' : issue === 'reauth' ? 'Confirm with the same Google account.' : issue === 'validation' ? 'This budget exceeds sync limits or contains unsupported values.' : issue === 'initializing' ? 'Retry the original setup choice to finish.' : issue ? 'Sync could not finish. Try again.' : syncing || busy ? 'Syncing…' : active && lastSync ? `Last synced ${new Date(lastSync).toLocaleString()}` : active ? 'Ready to sync.' : session ? 'Choose how to start.' : '';
    const heading = active ? 'Cloud budget' : 'Guest budget';
    const details = session ? `<p class="muted">${esc(session.email || 'Google account')}</p>` : '';
    let controls;
    if (active) {
      controls = `${button('syncNow', 'Sync now')}${button('syncSignOut', 'Sign out')}${sync.deleteAccount ? button('syncDelete', 'Delete PesoPath account', 'danger') : ''}`;
      if (conflict) {
        const labels = conflict.keys.map(({ kind, id }) => (Array.isArray(S()[kind]) ? S()[kind].find((row) => row.id === id)?.name : null) || `${kind}: ${id}`);
        controls += `</div><p>Review: ${labels.map(esc).join(', ')}</p><div class="row-actions">${button('syncExport', 'Export local copy')}${button('syncCloud', 'Use cloud copy')}`;
      }
    } else if (session) {
      if (initializing && head) controls = initializing === 'blank' ? button('syncBlank', 'Retry blank budget', 'primary') : button('syncUpload', 'Retry upload', 'primary');
      else controls = head?.hasWorkspace ? button('syncOpen', 'Open cloud budget', 'primary') : head ? `${S().settings.onboard.demo ? '' : button('syncUpload', 'Upload my budget', 'primary')}${button('syncBlank', 'Start blank')}` : button('syncRetry', 'Try again');
      controls += button('syncSignOut', 'Sign out');
    } else controls = button('syncSignIn', 'Continue with Google', 'primary');
    const markup = `<h3>Account &amp; sync</h3><p><b>${heading}</b></p>${details}<p id="syncStatus" class="muted" role="status">${esc(status)}${pending ? ` · ${pending} edit batch(es) waiting` : ''}</p><p class="muted">Google signs you in. Supabase stores synced records, including notes. Sync is not end-to-end encrypted. Your Guest budget stays separate.</p><div class="row-actions">${controls}</div>`;
    if (panel.dataset.content !== markup) { panel.innerHTML = markup; panel.dataset.content = markup; }
  }
  function accountNotice(title, message, action, label) {
    openModal(title, `<p>${esc(message)}</p><div class="row-actions"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn" type="button" data-action="syncExport">Export local copy</button><button class="btn danger" type="button" data-action="${action}">${label}</button></div>`, (body) => {
      $('[data-close]', body).onclick = closeModal;
    });
  }
  Object.assign(A, {
    syncSignIn: () => sync.startSignIn(), syncRetry: () => sync.resume(), syncOpen: () => sync.openExisting(),
    syncUpload: () => {
      const { session, epoch } = sync.state();
      if (session) confirm(`Upload this Guest budget, including financial records and notes, to ${session.email || 'the signed-in Google account'}? The Guest copy stays on this device.`, () => sync.uploadGuest({ owner: session.owner, epoch }), 'Upload my budget');
    },
    syncBlank: () => sync.createBlank(), syncNow: () => sync.syncNow(), syncExport: () => A.exportJson(),
    syncCloud: () => accountNotice('Use cloud copy', 'This replaces the local cloud budget and discards all pending edits. Export a copy first if needed.', 'syncReplace', 'Replace with cloud copy'),
    syncReplace: async () => { closeModal(); await sync.useCloud(); },
    syncSignOut: async () => {
      await sync.signOut();
      if (sync.state().issue === 'pending') accountNotice('Sign out with pending edits?', 'Stay signed in to sync later, or export a copy. Discarding removes pending changes from this device.', 'syncDiscard', 'Discard & sign out');
    },
    syncDiscard: async () => { closeModal(); await sync.signOut(true); },
    syncDelete: () => accountNotice('Delete PesoPath account?', 'Signing in again with the same Google account deletes your cloud budget and unsynced edits. Export a copy first. Your Google account and Guest budget stay intact.', 'syncConfirmDelete', 'Confirm with Google'),
    syncConfirmDelete: async () => { closeModal(); await sync.deleteAccount(); },
  });

  function bindSettings() {
    $('#settingsPrivacyBtn').onclick = togglePrivacy;
    $('#settingsThemeBtn').onclick = toggleTheme;
    for (const key of Object.keys(Store.APPEARANCE)) {
      document.querySelectorAll(`[data-${key}-choice]`).forEach((button) => {
        button.onclick = () => {
          const value = button.dataset[`${key}Choice`];
          if (S().settings[key] === value) return;
          S().settings[key] = value; Store.save(); syncDisplaySettings();
        };
      });
    }
    $('#settingsSurfaceStyle').onchange = (event) => {
      S().settings.surfaceStyle = event.target.value; Store.save(); syncDisplaySettings();
    };
    $('#settingsReduceMotion').onchange = (event) => {
      S().settings.reduceMotion = event.target.checked; Store.save(); syncDisplaySettings();
    };
    const form = $('#settingsForm'), submit = $('button[type=submit], button:not([type])', form);
    preferencesBase = Store.snapshot();
    settingsDirty = false;
    form.oninput = () => { settingsDirty = true; };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const f = form.elements, base = preferencesBase;
      submit.disabled = true;
      try {
        await saveEdit(({ settings: st }) => {
          st.name = f.name.value.trim(); st.currency = f.currency.value.trim() || '₱';
          st.monthlyIncome = Number(f.monthlyIncome.value) || 0;
          const pd = f.paydays.value.split(',').map((x) => parseInt(x, 10)).filter((x) => x >= 1 && x <= 31);
          st.paydays = pd.length ? pd : [15, 30];
          st.strategy = f.strategy.value; st.extra = Number(f.extra.value) || 0; st.starterEF = Number(f.starterEF.value) || 0; st.rollover = f.rollover.checked;
        }, base, 'Preferences saved');
      } catch (error) { if (form.isConnected) UI.saveError(error); }
      finally { submit.disabled = false; }
    };
  }

  /* ---------- Events ---------- */
  async function runAction(el) {
    const action = el.dataset.action;
    if (document.body.dataset.locked || !Object.prototype.hasOwnProperty.call(A, action)) return;
    try { await A[action](el.dataset.id, el); }
    catch (error) { UI.saveError(error); }
  }
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.tagName === 'SELECT' || el.type === 'range') return;
    if (el.tagName === 'A') e.preventDefault();
    void runAction(el);
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.matches('select[data-action]')) void runAction(el);
    if (el.matches('[data-filter]')) { ui.txFilter = { ...(ui.txFilter || { type: '', cat: '', q: '' }), [el.dataset.filter]: el.value }; render(); }
    if (el.matches('input[type=range][data-action="simExtra"]')) { ui.simExtra = Number(el.value); render(); }
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches('input[type=range][data-action="simExtra"]')) $('#simVal').innerHTML = UI.money(el.value);
    if (el.matches('input[data-filter="q"]')) {
      ui.txFilter = { ...(ui.txFilter || { type: '', cat: '' }), q: el.value };
      clearTimeout(el._t);
      el._t = setTimeout(() => {
        if (!el.isConnected || route() !== 'transactions' || UI.isModalOpen()) return;
        const wasFocused = document.activeElement === el;
        render();
        if (wasFocused) {
          const search = $('input[data-filter="q"]');
          search.focus();
          search.setSelectionRange(search.value.length, search.value.length);
        }
      }, 250);
    }
  });
  const canClose = () => !document.body.dataset.locked && $('#modalClose').hidden === false;
  $('#modalClose').onclick = () => { if (canClose()) closeModal(); };
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' && canClose()) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && canClose()) closeModal(); });
  $('#prevMonth').onclick = () => setMonth(Store.shiftMonth(ui.ym, -1));
  $('#nextMonth').onclick = () => setMonth(Store.shiftMonth(ui.ym, 1));
  $('#monthLabel').onclick = chooseMonth;
  $('#quickAdd').onclick = () => A.addTx();
  const togglePrivacy = () => {
    S().settings.privacy = !S().settings.privacy; Store.save();
    const view = $('#view');
    if (view.dataset.route === 'settings' && route() === 'settings') { syncDisplaySettings(); return; }
    render();
    if (document.documentElement.dataset.reduceMotion !== 'true') {
      view.querySelectorAll('span.amt').forEach((el) => el.classList.add('amount-pop'));
    }
  };
  const toggleTheme = () => { S().settings.theme = S().settings.theme === 'dark' ? 'light' : 'dark'; Store.save(); syncDisplaySettings(); };
  $('#privacyBtn').onclick = $('#iosPrivacyBtn').onclick = togglePrivacy;
  $('#themeBtn').onclick = $('#iosThemeBtn').onclick = toggleTheme;
  [reducedTransparency, forcedColors, reducedMotion].forEach((query) => {
    if (query.addEventListener) query.addEventListener('change', syncDisplaySettings);
    else if (query.addListener) query.addListener(syncDisplaySettings);
  });
  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); render(); });

  /* ---------- PIN lock ---------- */
  function lock(after) {
    document.body.dataset.locked = '1';
    openModal('🔒 Enter PIN', `<form class="form" id="pinForm"><input type="password" inputmode="numeric" name="pin" placeholder="PIN" autofocus/><button class="btn primary block">Unlock</button></form>`, (b) => {
      $('#pinForm', b).onsubmit = (e) => { e.preventDefault(); if (e.target.pin.value === S().settings.pin) { delete document.body.dataset.locked; closeModal(); if (after) after(); } else toast('Wrong PIN'); };
    }, { noClose: true });
  }

  /* ---------- Boot ---------- */
  Guide.init({ ui, render, A });
  mountNavigation();
  render();
  let displayedScope = Store.scope();
  async function enableAccountSync(options) {
    if (sync) return;
    sync = AccountSync.create({ ...options, canShow: () => !document.body.dataset.locked, onChange: (_status, changed) => {
      if (displayedScope !== Store.scope()) {
        displayedScope = Store.scope();
        Guide.workspaceChanged();
        if (UI.isModalOpen()) closeModal();
        $('#toast').textContent = '';
        delete ui.txFilter;
        delete ui.simExtra;
        render();
      } else if (changed && !(route() === 'settings' && settingsDirty)) render();
      else paintSync();
    } });
    render();
    await sync.resume();
  }
  const boot = () => { if (S().settings.onboard.welcome && !Store.inAccount()) Guide.welcome(); if (sync) void sync.resume(); };
  if (S().settings.pin) lock(boot); else boot();
  window.PesoPath = { Store, DebtEngine, Installments, Guide, render, enableAccountSync };
  window.addEventListener('hashchange', () => { displayedScope = Store.scope(); });
})();
