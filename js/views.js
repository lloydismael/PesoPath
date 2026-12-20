/* PesoPath — page views (each returns HTML; actions are wired via data-action) */
const Views = (() => {
  const { money, esc, pct, progress, shortDate, monthName, monthShort } = UI;
  const S = () => Store.get();
  const QUOTES = ['Discipline today, freedom tomorrow.', 'Every peso needs a job.', 'Small steps today. A debt-free tomorrow.', 'Don’t save what is left after spending; spend what is left after saving.', 'A better you is a debt-free you.'];
  const ACC_ICON = { bank: '🏦', ewallet: '📱', cash: '💵', credit_card: '💳', other: '📁' };
  const DEBT_TYPES = { credit_card: 'Credit card', bnpl: 'BNPL / Lending app', personal_loan: 'Personal loan', salary_loan: 'Salary loan', car_loan: 'Car loan', housing: 'Housing (Pag-IBIG)', informal: 'Family / informal', other: 'Other' };
  const INST_COLORS = ['#f43f5e', '#8b5cf6', '#0ea5e9', '#f59e0b', '#10b981', '#ec4899', '#6366f1', '#14b8a6'];
  const INST_STATUS = { done: ['ok', '✅ Completed'], late: ['bad', 'Late'], due: ['warn', 'Due soon'], ahead: ['info', 'Ahead'], ontrack: ['ok', 'On track'] };

  const emergencyGoal = () => S().goals.find((g) => g.emergency);
  const nowYm = () => Store.monthKey(Store.todayISO());
  const instList = () => S().installments.map((it, i) => ({ it, st: Installments.stats(it), color: INST_COLORS[i % INST_COLORS.length] }));
  const instDueIn = (ym) => S().installments.filter((it) => { const k = Installments.monthsBetween(it.start, ym); return k >= 0 && k < +it.terms; });
  const emptyCta = (icon, text, action, label, id = '') => `<div class="empty"><div style="font-size:34px">${icon}</div>${text}<br><button class="btn primary" data-action="${action}" ${id ? `data-id="${id}"` : ''}>${label}</button></div>`;

  function advisorSteps(ym) {
    const s = S(), debts = s.debts.filter((d) => d.balance > 0);
    const income = Store.expectedIncome(ym);
    const mins = debts.reduce((a, d) => a + +d.minPayment, 0) + Store.installmentMonthly();
    const lateInst = instList().some((x) => x.st.behind > 0);
    const ef = emergencyGoal(), efSaved = ef ? +ef.saved : 0;
    const avgExp = Store.avgMonthlyExpense(ym);
    const steps = [
      { t: 'Pay the minimum on every debt & installment', d: 'Avoids late fees, penalties and credit damage.', done: (debts.length === 0 || mins <= income) && !debts.some((d) => d.overdue) && !lateInst },
      { t: `Build a starter emergency fund (${money(s.settings.starterEF)})`, d: 'So new emergencies don’t become new debt.', done: efSaved >= s.settings.starterEF },
      { t: 'Kill high-interest debt (24%+ APR)', d: 'Credit cards, BNPL, online lending apps.', done: !debts.some((d) => d.apr >= 24) },
      { t: 'Clear overdue / penalty-bearing accounts', d: 'Collections, legal-risk debts, late installments.', done: !debts.some((d) => d.overdue) && !lateInst },
      { t: 'Pay off medium-interest debt (10–23% APR)', d: 'Personal and salary loans.', done: !debts.some((d) => d.apr >= 10 && d.apr < 24) },
      { t: 'Pay off low-interest debt (<10% APR)', d: 'Pag-IBIG housing, car loans.', done: debts.length === 0 },
      { t: `Full emergency fund (3–6 months ≈ ${money(avgExp * 3)}–${money(avgExp * 6)})`, d: 'Your safety net.', done: efSaved >= avgExp * 3 && avgExp > 0 },
      { t: 'Invest & build wealth', d: 'MP2, index funds, retirement.', done: false },
    ];
    const nowIdx = steps.findIndex((x) => !x.done);
    return steps.map((x, i) => ({ ...x, now: i === nowIdx }));
  }

  function debtPlan(extraOverride) {
    const s = S().settings;
    return DebtEngine.simulate(S().debts, { strategy: s.strategy, extra: extraOverride ?? +s.extra, customOrder: s.customOrder });
  }

  function debtDue(debt, ym) {
    const paid = Store.txInMonth(ym).reduce((sum, t) =>
      t.type === 'expense' && t.debtId === debt.id ? sum + t.amount : sum, 0);
    return roundMoney(Math.max(0, Math.min(debt.balance, debt.minPayment - paid)));
  }

  function upcomingBills(days = 7) {
    const today = new Date(), out = [];
    for (let i = 0; i <= days; i++) {
      const d = new Date(today); d.setDate(today.getDate() + i);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      S().bills.forEach((b) => { if (Math.min(b.dueDay, last) === d.getDate() && !(b.paid || {})[ym]) out.push({ ...b, inDays: i, ym, kind: 'bill' }); });
      S().debts.forEach(db => {
        if (db.balance <= 0 || Math.min(db.dueDay, last) !== d.getDate()) return;
        const amount = debtDue(db, ym);
        if (amount) out.push({ id: db.id, name: db.name, amount, ym, inDays: i, kind: 'debt' });
      });
    }
    instList().forEach(({ it, st }) => {
      if (st.done) return;
      if (st.behind > 0) out.push({ id: it.id, name: `${it.name} (${st.behind} late)`, amount: st.behind * st.monthly, inDays: 0, overdue: true, kind: 'inst' });
      else if (st.daysToNext <= days) out.push({ id: it.id, name: `${it.name} ${st.paid + 1}/${st.terms}`, amount: st.monthly, inDays: Math.max(0, st.daysToNext), kind: 'inst' });
    });
    return out.sort((a, b) => (b.overdue ? 1 : 0) - (a.overdue ? 1 : 0) || a.inDays - b.inDays);
  }

  function txRow(t, compact = false) {
    const c = Store.cat(t.categoryId), a = Store.acct(t.accountId), to = Store.acct(t.toAccountId);
    const sign = t.type === 'income' ? 'pos' : t.type === 'expense' ? 'neg' : '';
    const label = t.type === 'transfer' ? `Transfer → ${to ? to.name : '?'}` : (c ? c.name : 'Uncategorized');
    const symbol = shortcuts.find(([, name, alias]) => label === name || label === alias)?.[0] || t.type;
    return `<div class="item transaction-item"><div class="ico ${symbol}">${icon(symbol)}</div>
      <div class="grow"><div class="title">${esc(t.note || label)}</div><small>${esc(label)} · ${esc(a ? a.name : '—')} · ${shortDate(t.date)}</small></div>
      <div class="${sign}" style="font-weight:700">${t.type === 'income' ? '+' : t.type === 'expense' ? '−' : ''}${money(t.amount)}</div>
      ${compact ? '' : `<div class="row-actions"><button class="icon-btn" data-action="editTx" data-id="${t.id}" aria-label="Edit transaction ${esc(t.note || label)}" title="Edit">${icon('edit')}</button><button class="icon-btn" data-action="delTx" data-id="${t.id}" aria-label="Delete transaction ${esc(t.note || label)}" title="Delete">${icon('trash')}</button></div>`}</div>`;
  }

  const paymentKinds = { bill: ['Bill', 'payBill'], inst: ['Installment', 'payInst'], debt: ['Debt', 'payDebt'] };
  function payButton(b) {
    const [kind, action] = paymentKinds[b.kind];
    return `<button class="btn sm ${b.overdue ? 'danger' : ''}" data-action="${action}" data-id="${esc(b.id)}" data-ym="${b.ym || ''}" aria-label="Pay ${kind.toLowerCase()}: ${esc(b.name)}">Pay</button>`;
  }

  function dueRow(b) {
    const [kind] = paymentKinds[b.kind];
    const timing = b.overdue ? 'Overdue' : b.inDays === 0 ? 'Due today' : `In ${b.inDays} ${b.inDays === 1 ? 'day' : 'days'}`;
    return `<div class="item due-item"><div class="grow"><div class="title">${esc(b.name)}</div>
      <small>${kind} · <span class="${b.overdue ? 'neg' : ''}">${timing}</span></small><b class="due-amount">${money(b.amount)}</b></div>
      ${payButton(b)}</div>`;
  }

  const { icon, landscape, illustration } = ExpressArt;
  const roundMoney = value => Math.round(value * 100) / 100;
  const expenseCategories = () => S().categories.filter(c => c.group !== 'income');
  const allocation = ym => roundMoney(expenseCategories().reduce((sum, c) => sum + Store.budgetFor(c.id, ym), 0));

  const shortcuts = [
    ['food', 'Food'], ['transport', 'Transport'], ['bills', 'Bills', 'Utilities'], ['shopping', 'Shopping', 'Wants'],
  ];
  function expenseShortcuts() {
    const categories = expenseCategories();
    return shortcuts.map(([symbol, label, fallback]) => {
      const category = [label, fallback].filter(Boolean).map(name => categories.find(c => c.name.toLowerCase() === name.toLowerCase())).find(Boolean);
      if (!category) return '';
      return `<button data-action="addTx" data-id="${esc(category.id)}" aria-label="Log ${label} expense" title="${esc(category.name)}"><span class="ico ${symbol}">${icon(symbol)}</span>${label}</button>`;
    }).join('');
  }

  function journey(ym) {
    const today = Store.todayISO(), current = Store.monthKey(today);
    const days = Number(Store.dateIn(ym, 31).slice(8));
    const day = ym < current ? days : ym > current ? 1 : Number(today.slice(8));
    const x = -226 + 300 * (day - 1) / (days - 1);
    const month = monthName(ym).split(' ')[0];
    const status = day === days ? `End of ${month}` : ym > current ? `Start of ${month}` : `${days - day} day${days - day === 1 ? '' : 's'} left`;
    return `${landscape(x)}<div class="journey"><span>${icon('train')} Day ${day} of ${days}</span>${status}</div>`;
  }

  function ticket(ym, spent) {
    const budget = allocation(ym), left = roundMoney(budget - spent), hidden = S().settings.privacy;
    const over = left < 0 && !hidden;
    if (!budget) return `<div class="ticket empty-ticket"><h2>No budget yet</h2><a class="btn" href="#/budget">${icon('budget')} Set up budget</a></div>`;
    return `<a class="ticket${over ? ' over' : ''}" href="#/budget">
      <div class="ticket-top"><h2>${over ? 'Over budget' : 'Remaining budget'} ${icon('right')}</h2>
        <div class="ticket-amount" aria-live="polite">${money(Math.abs(left))}</div>
        ${hidden || over ? '' : `<span class="ticket-percent">${pct(left, budget)}% left</span>`}</div>
      <div class="perforation"></div>
      <div class="ticket-stub">${hidden ? '' : `<div class="ticket-rail" aria-hidden="true" style="--spent:${Math.min(100, 100 * spent / budget)}%"><i></i></div>`}
        <div class="ticket-legend"><span>${money(spent)} spent</span><span>of ${money(budget)}</span></div>
      </div></a>`;
  }

  /* ---------- Home ---------- */
  function dashboard(ym) {
    const s = S(), ob = s.settings.onboard, tot = Store.monthTotals(ym);
    const assets = Store.totalAssets(), debt = Store.totalDebt(), instBal = Store.installmentBalance();
    const plan = debtPlan();
    const steps = advisorSteps(ym), now = steps.find((x) => x.now);
    const bills = upcomingBills(7);
    const recent = Store.txInMonth(ym).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    const orig = s.debts.reduce((a, d) => a + (+d.original || +d.balance), 0);
    const insts = instList().filter((x) => !x.st.done);
    const setup = Guide.isActive();

    const hasIncome = tot.income > 0, left = roundMoney(tot.net);
    const overspent = hasIncome && left < 0 && !s.settings.privacy;

    let top = '';
    if (ob.demo) top += `<div class="demo-banner"><b>Demo data</b><button class="btn sm" data-action="startOwn">Start my own setup ${icon('right')}</button></div>`;
    if (setup) top += `<div class="grid g2" style="margin-bottom:16px;align-items:start">${Guide.heroHtml()}<div class="card"><div class="card-head"><h3>${icon('guide')} Setup checklist</h3><small>Most important first</small></div><div style="max-height:420px;overflow:auto;padding-right:4px">${Guide.checklistHtml()}</div></div></div>`;
    const debtCard = !s.debts.length
      ? (ob.skipped.debts ? '<div class="callout">🎉 No debts — focus on your emergency fund and goals.</div>' : emptyCta('💳', 'Add your debts to see your debt-free date.', 'go', '＋ Add debts', 'debts'))
      : debt <= 0 ? '<div class="callout">🎉 You are debt-free!</div>'
      : plan.feasible ? `<div style="font-size:26px;font-weight:800">${plan.months} <small style="font-size:14px">months</small></div>
          <small>Debt-free by <b>${DebtEngine.monthLabel(plan.months)}</b> using <b>${s.settings.strategy}</b> + ${money(s.settings.extra)}/mo extra</small>
          <div style="margin-top:10px">${progress(pct(orig - debt, orig))}</div><small>${pct(orig - debt, orig)}% of original debt paid</small>`
      : '<div class="tip">⚠️ Payments don’t cover interest. Increase minimums or extra payment.</div>';

    return `${setup ? top : ''}
    <div class="home-grid">
      <section class="express" aria-label="Monthly budget">
        ${journey(ym)}${ticket(ym, tot.expense)}
        <button class="btn primary log-expense" data-action="addTx">${icon('plus')} Log expense</button>
        <div class="shortcuts">${expenseShortcuts()}</div>
      </section>
      <div class="recent">
        ${setup ? '' : top}
        <div class="card"><div class="card-head"><h3>Recent activity</h3><a href="#/transactions">View all ${icon('right')}</a></div>
        <div class="list">${recent.map(t => txRow(t, true)).join('') || '<p class="muted">No activity this month.</p>'}</div></div>
      </div>
    </div>
    <div class="dashboard-stack">
    <div class="dashboard-lead">
      <section class="card monthly-card ${overspent ? 'overspent' : ''}" data-dashboard-section="monthly" aria-labelledby="monthlyTitle">
        <h2 id="monthlyTitle">${hasIncome ? 'Left to spend' : 'Cash on hand'}</h2>
        <div class="monthly-value ${overspent ? 'neg' : ''}">${money(hasIncome ? left : Store.liquid())}</div>
        <small>${overspent ? 'Spent more than earned · ' : hasIncome ? '' : 'No income logged · '}${monthName(ym)}</small>
        <dl class="dashboard-figures">
          <div><dt>Income</dt><dd>${money(tot.income)}${!hasIncome && s.settings.monthlyIncome ? `<small>Expected ${money(s.settings.monthlyIncome)}</small>` : ''}</dd></div>
          <div><dt>Spent</dt><dd>${money(tot.expense)}</dd></div>
        </dl>
      </section>
      <section class="card" data-dashboard-section="due" aria-labelledby="dueTitle">
        <div class="card-head"><h2 id="dueTitle">Due soon</h2><a href="#/payments">Payments ›</a></div>
        <small>Next 7 days</small>
        <div class="list">${bills.length ? bills.map(dueRow).join('')
          : s.bills.length || s.debts.length || s.installments.length ? '<div class="empty">Nothing due.</div>' : emptyCta('🧾', 'No bills yet.', 'go', '＋ Add bills', 'bills')}</div>
      </section>
    </div>

    <section class="card stat" data-dashboard-section="net-worth" aria-labelledby="netWorthTitle">
      <h2 id="netWorthTitle">Net worth</h2><div class="value">${money(Store.netWorth())}</div>
      <dl class="dashboard-figures net-worth-figures"><div><dt>Assets</dt><dd>${money(assets)}</dd></div><div><dt>Debts</dt><dd>${money(debt)}</dd></div><div><dt>Installments</dt><dd>${money(instBal)}</dd></div></dl>
    </section>

    <div class="grid g2">
      <div class="card"><div class="card-head"><h3>${icon('goals')} Debt-free countdown</h3><a href="#/debts">Plan ›</a></div>${debtCard}</div>
      <div class="card">
        <div class="card-head"><h3>${icon('guide')} Your next best step</h3><a href="#/debts">Why ›</a></div>
        ${setup ? '<div class="empty"><div style="font-size:34px">🧭</div>Finish the setup checklist to get personalized advice.</div>' : `
        ${now ? `<div class="callout"><b>${now.t}</b><br><small>${now.d}</small></div>` : ''}
        <small style="display:block;margin-top:10px">${steps.filter((x) => x.done).length} of ${steps.length} steps complete</small>
        <div style="margin-top:6px">${progress(pct(steps.filter((x) => x.done).length, steps.length))}</div>`}
      </div>
    </div>

    <div class="grid g2">
      <div class="card">
        <h3 style="margin-bottom:12px">Quick actions</h3>
        <div class="quick">
          <button data-action="addTx" data-type="income">${icon('income')}Income</button>
          <button data-action="go" data-id="installments">${icon('installments')}Installments</button>
          <button data-action="payDebtPick">${icon('debts')}Pay debt</button>
          <button data-action="afford">${icon('shopping')}Afford?</button>
        </div>
        <div class="quote" style="margin-top:14px">“${QUOTES[new Date().getDate() % QUOTES.length]}” 🌱</div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${icon('installments')} Installments</h3><a href="#/installments">View all ›</a></div>
        ${insts.length ? `<small>${money(Store.installmentMonthly())}/month · ${money(instBal)} remaining</small>
        <div style="margin-top:6px">${insts.slice(0, 4).map(({ it, st, color }) => `<div class="mini-inst"><div class="ico" style="width:34px;height:34px;background:${color}22">${esc(it.icon || '📦')}</div>
          <div style="min-width:0"><div style="display:flex;justify-content:space-between;gap:6px"><b class="title" style="font-size:13px">${esc(it.name)}</b><small>${st.paid}/${st.terms}</small></div>
          <div class="progress" style="margin-top:5px"><i style="width:${st.pct}%;background:${st.behind ? 'var(--bad)' : color}"></i></div></div>
          ${st.behind ? '<span class="badge bad">Late</span>' : `<b style="font-size:12px">${st.pct}%</b>`}</div>`).join('')}</div>`
        : '<div class="empty">No active installments 🎉</div>'}
      </div>
    </div></div>`;
  }

  function pass(art, title, amount, caption) {
    return `<section class="pass">${illustration(art)}<h2>${title}</h2>${money(amount)}<small>${caption}</small></section>`;
  }

  function destination(route, symbol, label, detail) {
    return `<a class="item destination" href="#/${route}"><span class="ico">${icon(symbol)}</span>
      <div class="grow"><strong>${label}</strong><small>${detail}</small></div>${icon('right')}</a>`;
  }

  function installmentAtMonthEnd(it, ym) {
    return Installments.stats(it, new Date(Store.dateIn(ym, 31) + 'T12:00:00'));
  }

  function payments(ym) {
    const s = S(), due = [];
    for (const debt of s.debts) {
      const amount = debtDue(debt, ym);
      if (amount) due.push({ ...debt, kind: 'debt', amount, date: Store.dateIn(ym, debt.dueDay) });
    }
    for (const it of s.installments) {
      const st = installmentAtMonthEnd(it, ym);
      if (st.behind) due.push({ ...it, kind: 'inst', amount: st.monthly * st.behind,
        name: st.behind > 1 ? `${it.name} · ${st.behind} terms` : it.name, date: Store.dateIn(st.nextYm, it.dueDay) });
    }
    const bills = s.bills.filter(b => !b.paid?.[ym]);
    for (const b of bills) due.push({ ...b, kind: 'bill', date: Store.dateIn(ym, b.dueDay) });
    due.sort((a, b) => a.date.localeCompare(b.date));
    const sum = items => items.reduce((total, b) => total + Number(b.amount), 0);
    return `${pass('payments', 'Still due', sum(due), monthName(ym))}
      <div class="grid g2"><div class="card list">
        ${destination('debts', 'debts', 'Debts', `${money(Store.totalDebt())} outstanding · Payoff plan`)}
        ${destination('installments', 'installments', 'Installments', `${money(Store.installmentBalance())} remaining`)}
        ${destination('bills', 'calendar', 'Bills & subscriptions', `${money(sum(bills))} unpaid`)}
      </div><section class="card"><h3>Payment schedule</h3><div class="list">
        ${due.map(b => `<div class="item due-row"><div class="grow"><div class="title">${esc(b.name)}</div>
          <small class="${b.date < Store.todayISO() ? 'neg' : ''}">Due ${shortDate(b.date)}</small></div>
          <strong>${money(b.amount)}</strong>${payButton({ ...b, ym })}</div>`).join('') || '<p class="muted">No payments due this month.</p>'}
      </div></section></div>`;
  }

  /* ---------- Transactions ---------- */
  function transactions(ym, ui) {
    const f = ui.txFilter || { type: '', cat: '', q: '' };
    let list = Store.txInMonth(ym).slice().sort((a, b) => b.date.localeCompare(a.date));
    if (f.type) list = list.filter((t) => t.type === f.type);
    if (f.cat) list = list.filter((t) => t.categoryId === f.cat);
    if (f.q) { const q = f.q.toLowerCase(); list = list.filter((t) => (t.note || '').toLowerCase().includes(q)); }
    const tot = list.reduce((a, t) => a + (t.type === 'income' ? t.amount : t.type === 'expense' ? -t.amount : 0), 0);
    const totals = Store.monthTotals(ym);
    return `<div class="activity-actions">
      <button class="btn" data-action="addTx" data-type="income">${icon('income')} Income</button>
      <button class="btn primary" data-action="addTx" data-type="expense">${icon('expense')} Expense</button>
      <button class="btn" data-action="addTx" data-type="transfer">${icon('transfer')} Transfer</button>
    </div><div class="card">
      <div class="card-head"><h3>${monthName(ym)}</h3><span class="pos">+${money(totals.income)}</span><span class="neg">−${money(totals.expense)}</span></div>
      <div class="toolbar">
        <select data-filter="type" aria-label="Activity type"><option value="">All types</option>${['expense', 'income', 'transfer'].map((t) => `<option ${f.type === t ? 'selected' : ''} value="${t}">${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select>
        <select data-filter="cat" aria-label="Category"><option value="">All categories</option>${S().categories.map((c) => `<option ${f.cat === c.id ? 'selected' : ''} value="${c.id}">${c.icon} ${esc(c.name)}</option>`).join('')}</select>
        <input data-filter="q" aria-label="Search notes" placeholder="Search notes…" value="${esc(f.q)}" />
        <span style="flex:1"></span>
        <button class="btn ghost sm" data-action="importCsv">${icon('upload')} Import CSV</button>
        <button class="btn ghost sm" data-action="exportCsv">${icon('download')} Export CSV</button>
      </div>
      <small>${list.length} ${list.length === 1 ? 'transaction' : 'transactions'} · Net ${money(tot)}</small>
      <div class="list" style="margin-top:6px">${list.length ? list.map(t => txRow(t)).join('') : S().transactions.length ? '<div class="empty">No matching transactions.</div>' : '<div class="empty">No transactions yet.</div>'}</div>
    </div>`;
  }

  /* ---------- Budget ---------- */
  function budget(ym, ui) {
    const s = S(), tab = ui.budgetTab || 'category';
    const spent = Store.spendByCategory(ym), tot = Store.monthTotals(ym);
    const inc = Store.expectedIncome(ym);
    const cats = expenseCategories();
    const totalBudget = allocation(ym), totalSpent = roundMoney(tot.expense);
    const [y, m] = ym.split('-').map(Number);
    const daysLeft = Math.max(0, new Date(y, m, 0).getDate() - (nowYm() === ym ? new Date().getDate() : 0));

    const head = `${!totalBudget ? `<div class="card setup-hero" style="margin-bottom:16px"><h3>No budget yet</h3>
        <div style="margin-top:12px"><button class="btn lg budget-suggest" data-action="autoBudget">✨ Suggest my budget</button></div></div>` : ''}
    <div class="grid g3">
      <div class="card" style="display:flex;gap:16px;align-items:center">${UI.ring(pct(totalSpent, totalBudget))}<div><div style="font-size:20px;font-weight:700">${money(totalSpent)}</div><small>of ${money(totalBudget)}</small></div></div>
      <div class="card stat"><div class="label">Remaining</div><div class="value ${totalBudget - totalSpent < 0 ? 'neg' : 'pos'}">${money(totalBudget - totalSpent)}</div><small>${daysLeft} day(s) left · ${money(Math.max(0, totalBudget - totalSpent) / Math.max(1, daysLeft))}/day</small></div>
      <div class="card stat"><div class="label">Unallocated income</div><div class="value ${inc - totalBudget < 0 ? 'neg' : ''}">${money(inc - totalBudget)}</div><small>${inc - totalBudget > 0 ? 'Available to budget' : inc - totalBudget === 0 ? 'Fully allocated' : 'Budget exceeds income'}</small></div>
    </div>`;

    const tabs = `<div class="toolbar" style="margin-top:16px"><div class="tabs">${[['category', 'By Category'], ['method', 'By Method'], ['paycheck', 'By Paycheck']].map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-action="tab" data-key="budgetTab" data-id="${k}">${l}</button>`).join('')}</div><span style="flex:1"></span>
      <label class="check"><input type="checkbox" data-action="toggleRollover" ${s.settings.rollover ? 'checked' : ''}/> Roll over unused budget</label>
      ${totalBudget ? '<button class="btn sm" data-action="autoBudget">✨ Re-suggest</button>' : ''}<button class="btn sm" data-action="afford">🤔 Can I afford this?</button><button class="btn sm primary" data-action="addCat">＋ Category</button></div>`;

    let body = '';
    if (tab === 'category') {
      body = `<div class="card"><div class="list">${cats.map((c) => {
        const b = Store.budgetFor(c.id, ym), sp = spent[c.id] || 0, p = pct(sp, b);
        return `<div class="item"><div class="ico" style="background:${c.color}22">${c.icon}</div><div class="grow"><div style="display:flex;justify-content:space-between;gap:8px"><span class="title">${esc(c.name)} <span class="badge info">${c.group}</span></span><small>${money(sp)} / ${b ? money(b) : 'no budget'}</small></div>
          <div style="margin-top:6px">${progress(b ? p : 0)}</div>${b && p >= 100 ? '<small class="neg">Over budget!</small>' : b && p >= 80 ? '<small style="color:var(--warn)">80% reached</small>' : ''}</div>
          <b style="width:44px;text-align:right">${b ? p + '%' : ''}</b><button class="btn sm ghost" data-action="setBudget" data-id="${c.id}">Set</button></div>`;
      }).join('')}</div></div>`;
    } else if (tab === 'method') {
      const groups = { needs: 0, wants: 0, savings: 0 };
      cats.forEach((c) => { groups[c.group] = (groups[c.group] || 0) + (spent[c.id] || 0); });
      const base = inc || 1;
      const row = (k, label, target, desc) => { const p = pct(groups[k], base); return `<div class="item"><div class="grow"><div style="display:flex;justify-content:space-between"><b>${label}</b><small>${money(groups[k])} · ${p}% of income (target ${target}%)</small></div><div style="margin-top:6px">${progress(target ? (p / target) * 100 : 0)}</div><small>${desc}</small></div>${k === 'savings' ? (p >= target ? '<span class="badge ok">On target</span>' : '<span class="badge warn">Below target</span>') : p > target ? '<span class="badge bad">Over</span>' : '<span class="badge ok">OK</span>'}</div>`; };
      body = `<div class="grid g2"><div class="card"><h3>50 / 30 / 20 rule</h3><p class="muted">Based on ${money(inc)} income this month.</p><div class="list">
        ${row('needs', 'Needs', 50, 'Housing, food, transport, utilities, health')}${row('wants', 'Wants', 30, 'Shopping, subscriptions, dining out')}${row('savings', 'Savings & debt', 20, 'Debt payments, installments, emergency fund, goals')}</div></div>
        <div class="card"><h3>Envelope budget</h3><div class="list">${cats.filter((c) => Store.budgetFor(c.id, ym)).map((c) => { const left = Store.budgetFor(c.id, ym) - (spent[c.id] || 0); return `<div class="item"><span>✉️</span><div class="grow">${c.icon} ${esc(c.name)}</div><b class="${left < 0 ? 'neg' : 'pos'}">${money(left)} left</b></div>`; }).join('') || '<div class="empty">Set a category budget first.</div>'}</div><details class="view-details"><summary>Details</summary><p class="muted">Each category has a spending limit. Stop spending when it’s reached.</p></details></div></div>`;
    } else {
      const pd = s.settings.paydays.map(Number).sort((a, b) => a - b);
      const last = new Date(y, m, 0).getDate();
      const periods = pd.map((d, i) => ({ start: Math.min(d, last), end: i < pd.length - 1 ? Math.min(pd[i + 1], last) - 1 : last + Math.min(pd[0], last) - 1 }));
      body = `<div class="grid g2">${periods.map((p, i) => {
        const inPeriod = (day) => (p.end <= last ? day >= p.start && day <= p.end : day >= p.start || day <= p.end - last);
        const due = [
          ...s.bills.map((b) => ({ n: b.name, a: b.amount, d: Math.min(b.dueDay, last) })),
          ...s.debts.filter((d) => d.balance > 0).map((d) => ({ n: d.name + ' (min)', a: d.minPayment, d: Math.min(d.dueDay, last) })),
          ...instDueIn(ym).map((it) => ({ n: '📦 ' + it.name, a: it.monthly, d: Math.min(it.dueDay, last) })),
        ].filter((x) => inPeriod(x.d)).sort((a, b) => a.d - b.d);
        const sum = due.reduce((a, x) => a + +x.a, 0);
        const pay = s.transactions.filter((t) => t.type === 'income' && Store.monthKey(t.date) === ym && inPeriod(+t.date.slice(8))).reduce((a, t) => a + t.amount, 0);
        return `<div class="card"><div class="card-head"><h3>Paycheck ${i + 1} · day ${p.start}</h3><span class="badge info">covers to day ${p.end > last ? p.end - last + ' (next mo.)' : p.end}</span></div>
          <div class="grid g2"><div class="stat"><div class="label">Income received</div><div class="value pos">${money(pay)}</div></div><div class="stat"><div class="label">Bills, minimums & installments</div><div class="value neg">${money(sum)}</div></div></div>
          <div class="list" style="margin-top:8px">${due.map((x) => `<div class="item"><small style="width:46px">Day ${x.d}</small><div class="grow">${esc(x.n)}</div><b>${money(x.a)}</b></div>`).join('') || '<div class="empty">No bills in this period</div>'}</div>
          <div class="callout" style="margin-top:8px">Free to allocate: <b>${money(pay - sum)}</b></div></div>`;
      }).join('')}</div>`;
    }
    return head + tabs + body;
  }

  /* ---------- Debts ---------- */
  function debts(ym, ui) {
    const s = S(), tab = ui.debtTab || 'list';
    const active = s.debts.filter((d) => d.balance > 0);
    const total = Store.totalDebt(), mins = active.reduce((a, d) => a + +d.minPayment, 0);
    const instM = Store.installmentMonthly();
    const income = Store.expectedIncome(ym);
    const dti = pct(mins + instM, income);
    const head = `<div class="grid g4">
      <div class="card stat hero"><div class="label">Total debt</div><div class="value">${money(total)}</div><small>${active.length} active debt(s) · + ${money(Store.installmentBalance())} in installments</small></div>
      <div class="card stat"><div class="label">Monthly minimums</div><div class="value">${money(mins)}</div><small>+ ${money(instM)} installments</small></div>
      <div class="card stat"><div class="label">Debt-to-income (payments)</div><div class="value ${dti > 36 ? 'neg' : dti > 20 ? '' : 'pos'}">${dti}%</div><small>${dti > 36 ? '🔴 High – focus on payoff' : dti > 20 ? '🟠 Moderate' : '🟢 Healthy'} · incl. installments</small></div>
      <div class="card stat"><div class="label">Strategy</div><div class="value" style="text-transform:capitalize">${s.settings.strategy}</div><small>+ ${money(s.settings.extra)}/mo extra</small></div>
    </div>
    <div class="toolbar" style="margin-top:16px"><div class="tabs">${[['list', 'Debts'], ['plan', 'Payoff Plan'], ['sim', 'Simulator'], ['priority', 'What to prioritize']].map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-action="tab" data-key="debtTab" data-id="${k}">${l}</button>`).join('')}</div><span style="flex:1"></span><button class="btn primary sm" data-action="addDebt">＋ Add debt</button></div>`;

    let body = '';
    if (tab === 'list') {
      const rows = s.debts.map((d) => {
        const flag = DebtEngine.flag(d);
        const original = +d.original || +d.balance;
        const paid = pct(original - d.balance, original);
        const name = esc(d.name), id = esc(d.id);
        return `<li class="record debt-record card">
          <div class="record-heading"><div><h3>${name}</h3><small>${esc(DEBT_TYPES[d.type] || d.type)}</small></div><span class="badge ${flag.cls}">${flag.label}</span></div>
          ${UI.recordFacts([['Balance', money(d.balance)], ['Minimum', money(d.minPayment)], ['APR', `${esc(d.apr)}%`], ['Due', `Day ${esc(d.dueDay)}`]])}
          <div class="debt-progress"><small>${paid}% paid</small>${progress(paid)}</div>
          <div class="row-actions debt-actions">
            ${d.balance > 0 ? `<button class="btn sm" data-action="payDebt" data-id="${id}" aria-label="Pay debt ${name}">Pay</button>` : ''}
            <button class="btn ghost sm" data-action="editDebt" data-id="${id}" aria-label="Edit debt ${name}">Edit</button>
            <button class="btn ghost sm" data-action="delDebt" data-id="${id}" aria-label="Delete debt ${name}">Delete</button>
          </div></li>`;
      }).join('');
      body = `${rows ? `<ul class="record-list debt-records" role="list">${rows}</ul>` : '<div class="card empty">No debts yet. Use “＋ Add debt” to start.</div>'}
      <details class="view-details"><summary>About debt status</summary><p class="muted">Overdue debts and APRs of 24% or more are urgent. Track fixed-term purchases in <a href="#/installments">Installments</a>.</p></details>`;
    } else if (tab === 'plan') {
      const plan = debtPlan();
      const ordered = DebtEngine.order(s.debts, s.settings.strategy, s.settings.customOrder);
      body = `<div class="grid g2"><div class="card">
        <div class="card-head"><h3>Recommended order</h3><select data-action="setStrategy" style="width:auto">${[['avalanche', 'Avalanche – highest interest first'], ['snowball', 'Snowball – smallest balance first'], ['custom', 'Custom order']].map(([k, l]) => `<option value="${k}" ${s.settings.strategy === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="list">${ordered.map((d, i) => { const r = plan.debts.find((x) => x.id === d.id); const f = DebtEngine.flag(d); return `<div class="item"><div class="rank">${i + 1}</div><div class="grow"><div class="title">${esc(d.name)} ${i === 0 ? '<span class="badge bad">Focus here</span>' : ''}</div><small>${money(d.balance)} @ ${d.apr}% APR · <span class="badge ${f.cls}">${f.label}</span></small></div>
          <div style="text-align:right"><small>Paid off</small><div><b>${r && r.paidOffMonth ? DebtEngine.monthLabel(r.paidOffMonth) : '—'}</b></div></div>
          ${s.settings.strategy === 'custom' ? `<div style="display:flex;flex-direction:column"><button class="icon-btn" data-action="moveDebt" data-id="${d.id}" data-dir="-1" aria-label="Move ${esc(d.name)} up">▲</button><button class="icon-btn" data-action="moveDebt" data-id="${d.id}" data-dir="1" aria-label="Move ${esc(d.name)} down">▼</button></div>` : ''}</div>`; }).join('') || '<div class="empty">No active debts 🎉</div>'}</div>
        <p class="muted">Pay all minimums first.</p><details class="view-details"><summary>Details</summary><p class="muted">Put extra money toward the first debt. Once it’s paid, roll that payment into the next debt.</p></details>
      </div>
      <div class="card"><h3>Projected total debt</h3><p class="muted">${!active.length ? 'Add debts to see your projection.' : plan.feasible ? `Debt-free in <b>${plan.months} months</b> (${DebtEngine.monthLabel(plan.months)}) · Total interest ${money(plan.totalInterest)}` : 'Not feasible with current payments – increase the extra amount.'}</p>
        ${UI.line([total, ...(plan.timeline || [])], { color: '#ef4444', labels: [[0, 'Now'], [(plan.timeline || []).length, DebtEngine.monthLabel(plan.months)]] })}
        <p class="muted">Monthly debt budget: <b>${money(plan.budget || 0)}</b> (minimums ${money(mins)} + extra ${money(s.settings.extra)})</p></div></div>`;
    } else if (tab === 'sim') {
      const extra = ui.simExtra ?? +s.settings.extra;
      const base = DebtEngine.baseline(s.debts);
      const av = DebtEngine.simulate(s.debts, { strategy: 'avalanche', extra });
      const sn = DebtEngine.simulate(s.debts, { strategy: 'snowball', extra });
      const col = (title, r, note) => `<div class="card"><h4>${title}</h4><small>${note}</small>
        <div class="grid g2" style="margin-top:10px"><div class="stat"><div class="label">Debt-free</div><div class="value" style="font-size:18px">${r.feasible ? DebtEngine.monthLabel(r.months) : 'Never ⚠️'}</div><small>${r.feasible ? r.months + ' months' : ''}</small></div>
        <div class="stat"><div class="label">Interest paid</div><div class="value neg" style="font-size:18px">${money(r.totalInterest)}</div>${r !== base && base.feasible && r.feasible && base.months ? `<small class="pos">Saves ${money(base.totalInterest - r.totalInterest)} · ${base.months - r.months} mo sooner</small>` : ''}</div></div></div>`;
      body = `<div class="card"><h3>Extra monthly payment: <span id="simVal">${money(extra)}</span></h3>
        <input type="range" min="0" max="20000" step="500" value="${extra}" data-action="simExtra" />
        <div class="row-actions" style="margin-top:8px"><button class="btn sm primary" data-action="saveExtra" data-id="${extra}">Use ${money(extra)} in my plan</button></div></div>
        <div class="grid g3" style="margin-top:16px">${col('Minimums only', base, 'No extra, no rollover')}${col('🏔️ Avalanche', av, 'Highest interest first – saves the most')}${col('⛄ Snowball', sn, 'Smallest balance first – quick wins')}</div>
        <div class="card" style="margin-top:16px">${UI.bars(['Minimums', 'Avalanche', 'Snowball'], [{ label: 'Months to debt-free', color: '#3b82f6', values: [base.months, av.months, sn.months] }], 170)}</div>`;
    } else {
      const steps = advisorSteps(ym);
      body = `<div class="grid g2"><div class="card"><h3>Your debt-freedom roadmap</h3><p class="muted">Follow these in order. The highlighted step is where you are now.</p>
        <ol class="steps">${steps.map((x, i) => `<li class="${x.done ? 'done' : x.now ? 'now' : ''}"><span class="dot">${x.done ? '✓' : i + 1}</span><div>${x.t}<br><small>${x.d}</small></div></li>`).join('')}</ol></div>
        <div class="card"><h3>Debts by urgency</h3><div class="list">${active.slice().sort((a, b) => (b.overdue - a.overdue) || b.apr - a.apr).map((d) => { const f = DebtEngine.flag(d); const tier = d.overdue ? 'Overdue – fix now' : d.apr >= 24 ? 'High interest' : d.apr >= 10 ? 'Medium interest' : 'Low interest'; const mInt = (d.balance * d.apr) / 1200; return `<div class="item"><div class="ico">${f.level === 'red' ? '🔴' : f.level === 'orange' ? '🟠' : '🟢'}</div><div class="grow"><div class="title">${esc(d.name)}</div><small>${tier} · costs you ~${money(mInt)}/month in interest</small></div><b>${d.apr}%</b></div>`; }).join('') || '<div class="empty">No active debts 🎉</div>'}</div>
        <div class="tip" style="margin-top:12px">📌 <div>Lending apps & credit cards in the PH often charge 24–60%/yr. Pay those first. Low-rate loans like Pag-IBIG can wait while you build your emergency fund. Never miss an installment — late fees on BNPL add up fast.</div></div></div></div>`;
    }
    return head + body;
  }

  /* ---------- Installments ---------- */
  function segBar(it, color) {
    const cells = Installments.cells(it);
    return `<div class="segbar" style="grid-template-columns:repeat(${cells.length},1fr)">${cells.map((c) => `<div class="seg ${c.state}" style="${c.state === 'paid' ? `background:${color}` : ''}" title="Term ${c.i} · ${monthShort(c.ym)} · ${c.state === 'paid' ? 'Paid' : c.state === 'late' ? 'LATE' : c.state === 'next' ? 'Next due' : 'Upcoming'}"></div>`).join('')}</div>`;
  }

  function instCard({ it, st, color }) {
    const [cls, label] = INST_STATUS[st.status];
    const nextTxt = st.done ? 'Done' : st.behind ? `<span class="neg">${st.behind} term(s) late</span>` : st.daysToNext === 0 ? 'Today' : `${st.nextDue.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })} · ${st.daysToNext}d`;
    return `<div class="card inst-card ${st.behind ? 'late' : ''}">
      <div class="inst-top"><div class="ico" style="background:${color}22;width:46px;height:46px;font-size:22px">${esc(it.icon || '📦')}</div>
        <div class="grow"><div class="title" style="font-size:15px">${esc(it.name)}</div><small>${esc(it.provider || '—')} · <span class="badge ${cls}">${label}</span></small></div>
        ${UI.ring(st.pct, 72, '', st.behind ? 'var(--bad)' : color)}</div>
      ${segBar(it, color)}
      <div style="display:flex;justify-content:space-between;font-size:12px"><b>${st.paid} of ${st.terms} paid</b><small>${st.left} left · ends ${monthName(st.endYm)}</small></div>
      <div class="kv">
        <div><small>Monthly</small><b>${money(st.monthly)}</b></div>
        <div><small>Paid so far</small><b class="pos">${money(st.paidAmt)}</b></div>
        <div><small>Remaining</small><b class="neg">${money(st.remaining)}</b></div>
        <div><small>Next due</small><b>${nextTxt}</b></div>
      </div>
      <div class="row-actions">
        ${st.done ? '' : `<button class="btn sm ${st.behind ? 'danger' : 'primary'}" data-action="payInst" data-id="${it.id}">${st.behind ? `Catch up (${st.behind})` : 'Pay this month'}</button>`}
        <button class="icon-btn" data-action="editInst" data-id="${it.id}" aria-label="Edit installment ${esc(it.name)}" title="Edit">${icon('edit')}</button><button class="icon-btn" data-action="delInst" data-id="${it.id}" aria-label="Delete installment ${esc(it.name)}" title="Delete">${icon('trash')}</button>
      </div>
      <details class="view-details"><summary>Cost details</summary><small>Cash price ${money(st.principal)} · Total cost ${money(st.total)} · ${st.interest > 0 ? `<span class="neg">Interest ${money(st.interest)} (${st.addOnRate.toFixed(2)}%/mo add-on)</span>` : '<span class="pos">0% interest</span>'}</small></details></div>`;
  }

  function gantt(list) {
    if (!list.length) return '<div class="empty">No installments to show</div>';
    const from = list.map((x) => x.it.start).sort()[0];
    const to = list.map((x) => x.st.endYm).sort().slice(-1)[0];
    const n = Installments.monthsBetween(from, to) + 1;
    const lw = 170, w = 980, rh = 36, top = 26, h = top + rh * list.length + 8, H = h + 16;
    const cw = (w - lw - 10) / n;
    const every = Math.max(1, Math.ceil(n / 12));
    let g = '';
    for (let k = 0; k < n; k++) {
      const x = lw + k * cw;
      if (k % every === 0) g += `<text x="${x + 2}" y="14" font-size="10" style="fill:var(--muted)">${esc(monthShort(Installments.addMonths(from, k)))}</text><line x1="${x}" y1="${top - 6}" x2="${x}" y2="${h}" class="chart-axis"/>`;
    }
    list.forEach(({ it, st, color }, r) => {
      const y = top + r * rh, x0 = lw + Installments.monthsBetween(from, it.start) * cw;
      g += `<text x="0" y="${y + rh / 2 + 4}" font-size="12" font-weight="600">${esc((it.icon || '') + ' ' + it.name).slice(0, 22)}</text>`;
      g += `<rect x="${x0}" y="${y + 6}" width="${st.terms * cw}" height="${rh - 14}" rx="6" fill="${color}" opacity=".18"/>`;
      if (st.paid) g += `<rect x="${x0}" y="${y + 6}" width="${st.paid * cw}" height="${rh - 14}" rx="6" fill="${color}"/>`;
      if (st.behind) g += `<rect x="${x0 + st.paid * cw}" y="${y + 6}" width="${st.behind * cw}" height="${rh - 14}" rx="6" fill="var(--bad)" opacity=".75"><title>${st.behind} late</title></rect>`;
      g += `<text x="${x0 + st.terms * cw + 6}" y="${y + rh / 2 + 4}" font-size="11" style="fill:var(--muted)">${st.paid}/${st.terms}</text>`;
    });
    const t = new Date(), dim = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    const tx = lw + (Installments.monthsBetween(from, nowYm()) + (t.getDate() - 1) / dim) * cw;
    if (tx >= lw && tx <= w) g += `<line x1="${tx}" y1="${top - 6}" x2="${tx}" y2="${h}" stroke="var(--bad)" stroke-width="2" stroke-dasharray="4 3"/><text x="${tx}" y="${H - 3}" text-anchor="middle" font-size="10" font-weight="700" style="fill:var(--bad)">Today</text>`;
    const records = list.map(({ it, st }) => [it.name, [
      ['Starts', esc(monthName(it.start))], ['Ends', esc(monthName(st.endYm))],
      ['Terms paid', `${st.paid} / ${st.terms}`], ['Late terms', st.behind],
    ]]);
    return `<div class="chart-scroll timeline-chart"><svg aria-hidden="true" viewBox="0 0 ${w + 40} ${H}" width="100%">${g}</svg></div><small class="chart-scroll-hint">Scroll to see the full chart</small>
      ${UI.recordDisclosure('View timeline data', records)}`;
  }

  function installments(ym, ui) {
    const tab = ui.instTab || 'active';
    const all = instList(), active = all.filter((x) => !x.st.done), done = all.filter((x) => x.st.done);
    const total = active.reduce((a, x) => a + x.st.total, 0), paidAmt = active.reduce((a, x) => a + x.st.paidAmt, 0);
    const remaining = total - paidAmt, monthly = Store.installmentMonthly();
    const income = Store.expectedIncome(ym);
    const late = active.filter((x) => x.st.behind > 0);
    const lastEnd = active.map((x) => x.st.endYm).sort().slice(-1)[0];
    const interest = all.reduce((a, x) => a + x.st.interest, 0);
    const fc = Installments.forecast(active.map((x) => x.it), nowYm(), 12);
    const series = active.map(({ it, color }) => ({ label: it.name, color, values: fc.map((m) => m.parts[it.id] || 0) }));
    const freed = active.slice().sort((a, b) => a.st.endYm.localeCompare(b.st.endYm));

    const head = `<div class="grid g4">
      <div class="card stat hero rose"><div class="label">Remaining to pay</div><div class="value">${money(remaining)}</div><small>${active.length} active · ${done.length} completed</small></div>
      <div class="card stat"><div class="label">Monthly commitment</div><div class="value">${money(monthly)}</div><small>${income ? pct(monthly, income) + '% of income' : '—'}</small></div>
      <div class="card" style="display:flex;gap:14px;align-items:center">${UI.ring(pct(paidAmt, total), 84, '', '#f43f5e')}<div class="stat"><div class="label">Overall progress</div><div style="font-weight:700">${money(paidAmt)}</div><small>of ${money(total)} paid</small></div></div>
      <div class="card stat"><div class="label">Installment-free by</div><div class="value">${lastEnd ? esc(monthName(lastEnd)) : '🎉 Now'}</div><small>Total interest across plans: ${money(interest)}</small></div>
    </div>
    ${late.length ? `<div class="tip installment-alert" style="margin-top:16px;background:var(--bad-50)">⚠️ <div><b>${late.length} installment(s) behind schedule:</b> ${late.map((x) => `${esc(x.it.name)} (${x.st.behind} term)`).join(', ')}. Pay these first to avoid late fees and credit-score damage.</div></div>` : ''}
    <div class="toolbar" style="margin-top:16px"><button class="btn primary sm" data-action="addInst">＋ Add installment</button><div class="tabs">${[['active', `Active (${active.length})`], ['timeline', 'Timeline'], ['done', `Completed (${done.length})`]].map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-action="tab" data-key="instTab" data-id="${k}">${l}</button>`).join('')}</div>
      <span style="flex:1"></span><div class="seg-legend"><span><i style="background:linear-gradient(90deg,#f43f5e,#8b5cf6,#0ea5e9)"></i>Paid</span><span><i style="background:var(--warn)"></i>Next due</span><span><i style="background:var(--bad)"></i>Late</span><span><i style="background:var(--line)"></i>Upcoming</span></div></div>`;

    let body = '';
    if (tab === 'active') {
      body = active.length ? `<div class="grid g2">${active.sort((a, b) => b.st.behind - a.st.behind || a.st.left - b.st.left).map(instCard).join('')}</div>` : '<div class="card empty">No active installments.</div>';
      if (active.length) body += `<div class="grid g2" style="margin-top:16px">
        <div class="card"><h3>Payments · next 12 months</h3>${UI.stacked(fc.map((m) => monthShort(m.ym)), series)}</div>
        <div class="card"><h3>Payments ending</h3>
          <div class="list">${freed.map(({ it, st, color }) => `<div class="item"><div class="ico" style="background:${color}22">${esc(it.icon || '📦')}</div><div class="grow"><div class="title">${esc(it.name)}</div><small>Last payment ${esc(monthName(st.endYm))} · ${st.left} to go</small></div><b class="pos">+${money(st.monthly)}/mo</b></div>`).join('')}</div>
          <details class="view-details"><summary>Details</summary><p class="muted">Explore putting ${money(monthly)}/mo toward debt in the <a href="#/debts">Simulator</a>.</p></details></div></div>`;
    } else if (tab === 'timeline') {
      body = `<div class="card"><h3>Installment timeline</h3><p class="muted">Solid = paid · light = remaining · red = late · dashed line = today</p>${gantt(all)}</div>`;
    } else {
      body = `<div class="card"><div class="list">${done.map(({ it, st, color }) => `<div class="item"><div class="ico" style="background:${color}22">${esc(it.icon || '📦')}</div><div class="grow"><div class="title">${esc(it.name)} <span class="badge ok">🎉 Fully paid</span></div><small>${esc(it.provider || '')} · ${st.terms} terms · finished ${esc(monthName(st.endYm))}</small></div><b>${money(st.total)}</b><button class="icon-btn" data-action="delInst" data-id="${it.id}" aria-label="Delete installment ${esc(it.name)}">${icon('trash')}</button></div>`).join('') || '<div class="empty">No completed installments yet — you’ll get there!</div>'}</div></div>`;
    }
    return head + body;
  }

  /* ---------- Goals ---------- */
  function goals(ym) {
    const s = S(), avg = Store.avgMonthlyExpense(ym), ef = emergencyGoal();
    const now = Date.now();
    const saved = s.goals.reduce((sum, g) => sum + Number(g.saved), 0);
    return `${pass('goals', 'Total saved', saved, 'Across all savings goals')}<div class="grid g2">
      <div class="card"><div class="card-head"><h3>${icon('lock')} Emergency fund</h3>${ef ? `<button class="btn sm primary" data-action="contribute" data-id="${ef.id}">＋ Add money</button>` : ''}</div>
        ${ef ? `<div style="font-size:22px;font-weight:700">${money(ef.saved)} <small>/ ${money(ef.target)}</small></div><div style="margin:8px 0">${progress(pct(ef.saved, ef.target))}</div>
        <div class="list"><div class="item"><div class="grow">Starter fund</div><b>${money(s.settings.starterEF)}</b>${ef.saved >= s.settings.starterEF ? '<span class="badge ok">Done</span>' : '<span class="badge warn">In progress</span>'}</div>
        <div class="item"><div class="grow">3 months of expenses</div><b>${money(avg * 3)}</b>${ef.saved >= avg * 3 && avg ? '<span class="badge ok">Done</span>' : ''}</div>
        <div class="item"><div class="grow">6 months of expenses</div><b>${money(avg * 6)}</b>${ef.saved >= avg * 6 && avg ? '<span class="badge ok">Done</span>' : ''}</div></div>
        <small>Based on your average monthly expenses of ${money(avg)}.</small>` : emptyCta('🛡️', 'No emergency fund yet. Start with a small starter fund.', 'addGoal', 'Create', 'ef')}</div>
      <div class="card"><div class="card-head"><h3>${icon('shopping')} 24-hour cooling-off wishlist</h3><button class="btn sm" data-action="addWish">＋ Add</button></div>
        <p class="muted">Add impulse buys here. Wait 24 hours before deciding — especially before signing up for a new installment.</p>
        <div class="list">${s.wishlist.map((w) => { const ready = now - w.added >= 864e5; return `<div class="item"><div class="ico">🛍️</div><div class="grow"><div class="title">${esc(w.name)}</div><small>${ready ? 'Cooling-off done – still want it?' : `Wait ${Math.ceil((864e5 - (now - w.added)) / 36e5)}h more`}</small></div><b>${money(w.price)}</b><button class="icon-btn" title="Skip it (saved!)" aria-label="Skip ${esc(w.name)}" data-action="delWish" data-id="${w.id}">✅</button></div>`; }).join('') || '<div class="empty">Nothing on the list. 👏</div>'}</div></div>
    </div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h3>Goals & sinking funds</h3><button class="btn sm primary" data-action="addGoal">＋ New goal</button></div>
      <div class="grid g3">${s.goals.filter((g) => !g.emergency).map((g) => {
        const left = g.target - g.saved;
        let perMonth = '';
        if (g.deadline && left > 0) { const ms = Math.max(1, Math.round((new Date(g.deadline) - new Date()) / (30.4 * 864e5))); perMonth = `<small>Save ${money(left / ms)}/mo to hit it by ${shortDate(g.deadline)}</small>`; }
        return `<div class="card" style="box-shadow:none"><div style="display:flex;gap:10px;align-items:center"><div class="ico">${g.icon || '🎯'}</div><div class="grow"><b>${esc(g.name)}</b><br><small>${money(g.saved)} / ${money(g.target)}</small></div><b>${pct(g.saved, g.target)}%</b></div>
          <div style="margin:10px 0">${progress(pct(g.saved, g.target))}</div>${perMonth}
          <div class="row-actions" style="margin-top:8px"><button class="btn sm" data-action="contribute" data-id="${g.id}">＋ Add money</button><button class="icon-btn" data-action="editGoal" data-id="${g.id}" aria-label="Edit goal ${esc(g.name)}">${icon('edit')}</button><button class="icon-btn" data-action="delGoal" data-id="${g.id}" aria-label="Delete goal ${esc(g.name)}">${icon('trash')}</button></div></div>`;
      }).join('') || '<div class="empty">No goals yet. Saving for Christmas, school fees or a trip? Add a goal.</div>'}</div></div>`;
  }

  /* ---------- Bills ---------- */
  function bills(ym) {
    const s = S(), [y, m] = ym.split('-').map(Number), last = new Date(y, m, 0).getDate();
    const subs = s.bills.filter((b) => b.subscription);
    const subTotal = subs.reduce((a, b) => a + +b.amount, 0);
    const events = {};
    s.bills.forEach((b) => { const d = Math.min(b.dueDay, last); (events[d] = events[d] || []).push({ n: b.name, cls: (b.paid || {})[ym] ? 'ok' : 'warn' }); });
    s.debts.filter((d) => d.balance > 0).forEach((d) => { const dd = Math.min(d.dueDay, last); (events[dd] = events[dd] || []).push({ n: d.name, cls: 'bad' }); });
    instDueIn(ym).forEach((it) => { const k = Installments.monthsBetween(it.start, ym); const dd = Math.min(it.dueDay, last); (events[dd] = events[dd] || []).push({ n: `📦 ${it.name} ${k + 1}/${it.terms}`, cls: k < it.paidTerms ? 'ok' : 'info' }); });
    const firstDow = new Date(y, m - 1, 1).getDay();
    let cal = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div style="font-size:11px;color:var(--muted);text-align:center">${d}</div>`).join('');
    for (let i = 0; i < firstDow; i++) cal += '<div></div>';
    const isCur = nowYm() === ym;
    for (let d = 1; d <= last; d++) cal += `<div style="border:1px solid var(--line);border-radius:8px;min-height:58px;padding:4px;font-size:11px;min-width:0;${isCur && d === new Date().getDate() ? 'outline:2px solid var(--primary)' : ''}"><b>${d}</b>${(events[d] || []).map((e) => `<div class="badge ${e.cls}" style="display:block;margin-top:2px;overflow:hidden;text-overflow:ellipsis">${esc(e.n)}</div>`).join('')}</div>`;

    return `<div class="grid g2">
      <div class="card"><div class="card-head"><h3>Bills · ${monthName(ym)}</h3><button class="btn sm primary" data-action="addBill">＋ Add bill</button></div>
        <div class="list">${s.bills.slice().sort((a, b) => a.dueDay - b.dueDay).map((b) => { const paid = (b.paid || {})[ym]; return `<div class="item bill-item"><div class="ico">${b.subscription ? '🔁' : '🧾'}</div><div class="grow"><div class="title">${esc(b.name)}</div><small>Due day ${b.dueDay}</small></div><b>${money(b.amount)}</b>
          <div class="row-actions bill-actions">${paid ? '<span class="badge ok">Paid</span>' : `<button class="btn sm" data-action="payBill" data-id="${b.id}" data-ym="${ym}">Mark paid</button>`}<button class="icon-btn" data-action="editBill" data-id="${b.id}" aria-label="Edit bill ${esc(b.name)}">${icon('edit')}</button><button class="icon-btn" data-action="delBill" data-id="${b.id}" aria-label="Delete bill ${esc(b.name)}">${icon('trash')}</button></div></div>`; }).join('') || '<div class="empty"><div style="font-size:34px">🧾</div>No bills yet. Add rent, Meralco, water, internet and subscriptions.</div>'}</div></div>
      <div class="card"><div class="card-head"><h3>${icon('reset')} Subscriptions</h3><span class="badge info">${money(subTotal)}/mo · ${money(subTotal * 12)}/yr</span></div>
        <div class="list">${subs.map((b) => `<div class="item"><div class="grow"><div class="title">${esc(b.name)}</div><small>${money(b.amount * 12)} per year</small></div><b>${money(b.amount)}</b><button class="btn sm danger" data-action="delBill" data-id="${b.id}">Cancel?</button></div>`).join('') || '<div class="empty">No subscriptions tracked. Tick “This is a subscription” when adding a bill.</div>'}</div>
        <div class="tip" style="margin-top:12px">✂️ <div>Cancelling subscriptions you rarely use frees up money for debt payoff. ${subTotal ? `All of these together = ${money(subTotal * 12)}/year.` : ''}</div></div></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 style="margin-bottom:10px">📅 Bill calendar</h3><div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px">${cal}</div>
      <div class="badges" style="margin-top:10px"><span class="badge warn">Unpaid bill</span><span class="badge ok">Paid</span><span class="badge bad">Debt due</span><span class="badge info">Installment due</span></div></div>`;
  }

  /* ---------- Reports ---------- */
  function reports(ym) {
    const s = S(), spent = Store.spendByCategory(ym), prevSpent = Store.spendByCategory(Store.shiftMonth(ym, -1));
    const items = Object.entries(spent).map(([id, v]) => { const c = Store.cat(id); return { label: c ? c.name : 'Other', color: c ? c.color : '#999', value: v }; }).sort((a, b) => b.value - a.value);
    const tot = Store.monthTotals(ym);
    const months = [...Array(6)].map((_, i) => Store.shiftMonth(ym, i - 5));
    const mt = months.map(Store.monthTotals);
    const leaks = Object.entries(spent).map(([id, v]) => ({ c: Store.cat(id), v, p: prevSpent[id] || 0 })).filter((x) => x.c && x.p > 0 && x.v > x.p && !['Debt Payment', 'Savings', 'Installments'].includes(x.c.name)).map((x) => ({ ...x, ch: Math.round(((x.v - x.p) / x.p) * 100) })).sort((a, b) => b.ch - a.ch).slice(0, 5);

    const today = new Date(), pd = s.settings.paydays.map(Number).sort((a, b) => a - b);
    const next = pd.find((d) => d > today.getDate());
    const nextDate = new Date(today.getFullYear(), today.getMonth() + (next ? 0 : 1), next || pd[0]);
    const daysTo = Math.max(1, Math.round((nextDate - today) / 864e5));
    const dueBefore = upcomingBills(daysTo);
    const dueSum = dueBefore.reduce((a, b) => a + +b.amount, 0);
    const liquid = Store.liquid();

    const paidOff = s.debts.filter((d) => d.balance <= 0).length;
    const days = nowYm() === ym ? today.getDate() : new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate();
    const spendDays = new Set(Store.txInMonth(ym).filter((t) => t.type === 'expense').map((t) => t.date));
    const noSpend = days - spendDays.size;
    const ef = emergencyGoal();
    const insts = instList();
    const budget = allocation(ym);
    const ach = [['🥇', '1st debt paid off', paidOff >= 1], ['🏆', 'All debts paid', s.debts.length && paidOff === s.debts.length], ['📦', 'Installment completed', insts.some((x) => x.st.done)], ['⏱️', 'No late installments', insts.length && !insts.some((x) => x.st.behind)], ['🛡️', 'Starter emergency fund', ef && ef.saved >= s.settings.starterEF], ['🧘', '5+ no-spend days', s.transactions.length && noSpend >= 5], ['📈', 'Positive cash flow', tot.net > 0], ['🎯', 'Stayed under budget', budget > 0 && roundMoney(tot.expense) <= budget]];

    return `${pass('reports', 'Net cash flow', tot.net, monthName(ym))}<div class="grid g2">
      <div class="card"><h3 style="margin-bottom:12px">Spending by category</h3>${UI.donut(items, UI.moneyText(tot.expense), 'Total expenses')}</div>
      <div class="card"><h3 style="margin-bottom:12px">Income vs expenses (6 months)</h3>${UI.bars(months.map((x) => monthName(x).slice(0, 3)), [{ label: 'Income', color: '#16a34a', values: mt.map((t) => t.income) }, { label: 'Expenses', color: '#ef4444', values: mt.map((t) => t.expense) }])}</div>
      <div class="card"><h3>🔍 Leak detector</h3><p class="muted">Categories where spending crept up vs last month.</p><div class="list">${leaks.map((l) => `<div class="item"><div class="ico" style="background:${l.c.color}22">${l.c.icon}</div><div class="grow"><div class="title">${esc(l.c.name)}</div><small>${money(l.p)} → ${money(l.v)}</small></div><span class="badge bad">↑ ${l.ch}%</span></div>`).join('') || `<div class="empty">${s.transactions.length ? 'No leaks found. Nice! 👏' : 'Needs at least 2 months of transactions.'}</div>`}</div></div>
      <div class="card"><h3>${icon('reports')} Cash-flow forecast</h3><p class="muted">Until next payday: <b>${nextDate.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}</b> (${daysTo} days)</p>
        <div class="list"><div class="item"><div class="grow">Cash on hand (all accounts)</div><b>${money(liquid)}</b></div><div class="item"><div class="grow">Bills, minimums & installments due before payday (${dueBefore.length})</div><b class="neg">−${money(dueSum)}</b></div>
        <div class="item"><div class="grow"><b>Projected balance on payday</b></div><b class="${liquid - dueSum < 0 ? 'neg' : 'pos'}">${money(liquid - dueSum)}</b></div><div class="item"><div class="grow">Safe to spend per day</div><b>${money(Math.max(0, liquid - dueSum) / daysTo)}</b></div></div></div>
      <div class="card"><h3>Net worth</h3><div class="list">${s.accounts.map((a) => `<div class="item"><div class="ico">${ACC_ICON[a.type] || '📁'}</div><div class="grow">${esc(a.name)}</div><b>${money(Store.accountBalance(a.id))}</b></div>`).join('')}
        <div class="item"><div class="ico">🎯</div><div class="grow">Savings goals</div><b>${money(s.goals.reduce((a, g) => a + +g.saved, 0))}</b></div>
        <div class="item"><div class="ico">💳</div><div class="grow">Debts</div><b class="neg">−${money(Store.totalDebt())}</b></div>
        <div class="item"><div class="ico">📦</div><div class="grow">Installments remaining</div><b class="neg">−${money(Store.installmentBalance())}</b></div>
        <div class="item"><div class="grow"><b>Net worth</b></div><b>${money(Store.netWorth())}</b></div></div></div>
      <div class="card"><h3>${icon('goals')} Milestones</h3><p class="muted">${noSpend} no-spend day(s) in ${monthName(ym)}.</p><div class="badges">${ach.map(([i, t, on]) => `<div class="ach ${on ? 'on' : ''}">${i} ${t}</div>`).join('')}</div>
        <h4 style="margin-top:16px">Weekly check-in</h4><ul class="muted" style="padding-left:18px"><li>Net this month: ${money(tot.net)}</li><li>Top category: ${items[0] ? esc(items[0].label) + ' (' + money(items[0].value) + ')' : '—'}</li><li>Debt remaining: ${money(Store.totalDebt())}</li><li>Installments remaining: ${money(Store.installmentBalance())}</li></ul></div>
    </div>`;
  }

  /* ---------- Accounts ---------- */
  function accounts() {
    const s = S();
    const symbols = { bank: 'bank', ewallet: 'phone', cash: 'cash', credit_card: 'debts' };
    const labels = { bank: 'Bank', ewallet: 'E-wallet', cash: 'Cash', credit_card: 'Credit card', other: 'Other' };
    return `${pass('wallets', 'Combined balance', Store.liquid(), `${s.accounts.length} linked account${s.accounts.length === 1 ? '' : 's'}`)}
      <div class="card"><div class="card-head"><h3>Accounts</h3><button class="btn sm primary" data-action="addAccount">${icon('plus')} Add account</button></div>
      <div class="list">${s.accounts.map(a => `<div class="item account-item">
        <div class="ico">${icon(symbols[a.type] || 'wallets')}</div>
        <div class="grow"><div class="title">${esc(a.name)}</div><small>${esc(labels[a.type] || a.type)} · opening ${money(a.opening)}</small></div>
        <b class="account-balance">${money(Store.accountBalance(a.id))}</b>
        <div class="row-actions account-actions">
          <button class="btn sm ghost" data-action="transfer" data-id="${a.id}">${icon('transfer')} Transfer</button>
          <button class="icon-btn" data-action="editAccount" data-id="${a.id}" aria-label="Edit account ${esc(a.name)}">${icon('edit')}</button>
          <button class="icon-btn" data-action="delAccount" data-id="${a.id}" aria-label="Delete account ${esc(a.name)}">${icon('trash')}</button>
        </div></div>`).join('') || '<div class="empty">Add a bank account, e-wallet or cash.</div>'}</div>
      <div class="callout" style="margin-top:12px">💡 Credit cards and loans go under <a href="#/debts">Debts</a>; fixed-term purchases go under <a href="#/installments">Installments</a>. Transfers between accounts are not counted as spending.</div></div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Categories</h3><button class="btn sm primary" data-action="addCat">＋ Add category</button></div>
      <div class="badges">${s.categories.map((c) => `<span class="badge info" style="background:${c.color}22;color:inherit;font-size:13px;padding:6px 10px">${c.icon} ${esc(c.name)} · ${c.group} <a class="category-edit" href="#" data-action="editCat" data-id="${c.id}" aria-label="Edit category ${esc(c.name)}" style="text-decoration:none">✎</a></span>`).join('')}</div></div>`;
  }

  /* ---------- Settings ---------- */
  function appearanceChoices(key, label) {
    return `<fieldset class="appearance-choices"><legend>${label}</legend><div class="appearance-options">
      ${Object.entries(Store.APPEARANCE[key]).map(([value, name]) => `<button class="btn appearance-choice" type="button" data-${key}-choice="${value}"><span class="appearance-swatch" aria-hidden="true"></span>${name}</button>`).join('')}
      </div></fieldset>`;
  }
  function settings() {
    const st = S().settings, gp = Guide.progress();
    return `<div class="grid g2"><div class="card"><h3 style="margin-bottom:12px">Financial preferences</h3>
      <form class="form" id="settingsForm">
        <label class="field">Your name<input name="name" value="${esc(st.name)}"/></label>
        <div class="two"><label class="field">Monthly take-home income<input type="number" name="monthlyIncome" value="${st.monthlyIncome}"/></label><label class="field">Paydays (comma separated)<input name="paydays" value="${esc(st.paydays.join(', '))}"/></label></div>
        <div class="two"><label class="field">Payoff strategy<select name="strategy">${['avalanche', 'snowball', 'custom'].map((k) => `<option ${st.strategy === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label class="field">Extra debt payment / month<input type="number" name="extra" value="${st.extra}"/></label></div>
        <div class="two"><label class="field">Starter emergency fund target<input type="number" name="starterEF" value="${st.starterEF}"/></label><label class="field">Currency symbol<input name="currency" value="${esc(st.currency)}"/></label></div>
        <label class="check"><input type="checkbox" name="rollover" ${st.rollover ? 'checked' : ''}/> Roll over unused category budget to next month</label>
        <div class="row-actions"><button class="btn primary">Save preferences</button></div>
      </form></div>
      <div class="card"><h3>Appearance</h3>
        <div class="list">
          <div class="item"><div class="grow">Color mode<br><small id="settingsModeHint"></small></div><button class="btn sm ghost" id="settingsThemeBtn" type="button"></button></div>
          ${appearanceChoices('palette', 'Palette')}
          ${appearanceChoices('accent', 'Accent')}
          <div class="item"><div class="grow"><label for="settingsSurfaceStyle">Surface style</label><br><small id="settingsSurfaceHint" role="status"></small></div>
            <select id="settingsSurfaceStyle" class="appearance-select" aria-describedby="settingsSurfaceHint"><option value="auto">Auto</option><option value="glass">Glass</option><option value="solid">Solid</option></select></div>
          <div class="item"><label class="check grow"><input id="settingsReduceMotion" type="checkbox"/> Reduce motion</label></div>
        </div></div>
      <div class="card"><h3>Account</h3>
        <p style="overflow-wrap:anywhere">Signed in as <b>${esc(Accounts.email)}</b></p>
        <p class="muted">Records sync automatically. PIN, privacy mode, appearance and demo data stay on this device. Signing out keeps a local copy for this account.</p>
        <p role="status" id="syncStatus">${esc(Accounts.status)}</p>
        <div class="row-actions"><button class="btn sm" data-action="syncNow">Sync now</button><button class="btn sm ghost" data-action="signOut">Sign out</button>
          ${st.onboard.demo ? '' : '<button class="btn sm danger" type="button" data-act="deleteAccount">Delete account</button>'}</div>
      </div>
      <div class="card"><h3>Setup, data &amp; privacy</h3>
        <div class="list">
          <div class="item"><div class="grow">Privacy mode<br><small>Hide summary amounts; entry fields remain visible</small></div><button class="btn sm ghost" id="settingsPrivacyBtn" type="button"></button></div>
          <div class="item"><div class="grow">${icon('guide')} Setup guide <br><small>${gp.done}/${gp.total} steps done</small></div><button class="btn sm primary" data-action="restartGuide">${Guide.isActive() ? 'Open guide' : 'Restart guide'}</button></div>
          <div class="item"><div class="grow">Backup all data (JSON)</div><button class="btn sm" data-action="exportJson">Export</button></div>
          <div class="item"><div class="grow">Restore from backup</div><button class="btn sm" data-action="importJson">Import</button></div>
          <div class="item"><div class="grow">Export transactions (CSV / Excel)</div><button class="btn sm" data-action="exportCsv">Export CSV</button></div>
          <div class="item"><div class="grow">PIN lock on open</div><button class="btn sm" data-action="setPin">${st.pin ? 'Change / remove' : 'Set PIN'}</button></div>
          <div class="item"><div class="grow">Load demo data</div><button class="btn sm danger" data-action="resetDemo">Load demo</button></div>
          <div class="item"><div class="grow">Start fresh (guided setup)</div><button class="btn sm danger" data-action="resetEmpty">Clear all</button></div>
        </div></div></div>`;
  }

  function more() {
    return `<div class="grid g2"><section class="card list"><h3>Plan & review</h3>
      ${destination('budget', 'budget', 'Budget', 'Category limits & paychecks')}
      ${destination('goals', 'goals', 'Goals & savings', 'Emergency fund & wishlist')}
      ${destination('reports', 'reports', 'Reports', 'Trends, forecasts & net worth')}
    </section><section class="card list"><h3>Manage</h3>
      ${destination('accounts', 'wallets', 'Wallets', 'Accounts & categories')}
      ${destination('payments', 'payments', 'Payments', 'Debts, installments & bills')}
      ${destination('settings', 'settings', 'Settings', 'Preferences, privacy & backup')}
      <button class="btn" data-action="restartGuide">${icon('guide')} Setup guide</button>
    </section></div>`;
  }

  return { dashboard, transactions, budget, payments, debts, installments, goals, bills, reports, accounts, settings, more, DEBT_TYPES, ACC_ICON, advisorSteps, debtDue, installmentAtMonthEnd };
})();
