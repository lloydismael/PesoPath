// Loaded only by the loopback preview server, after the simulated Supabase responses.
(() => {
  document.title = 'Local preview · ' + document.title;
  const note = document.createElement('aside');
  note.textContent = 'Local preview · Simulated accounts and sync. Use test data only.';
  note.style.cssText = 'text-align:center;padding:6px;background:#fff1be;color:#14231b;font:14px system-ui';
  document.getElementById('accountGate').before(note);

  // Simulate both providers with the same local test account, never a real redirect.
  document.addEventListener('click', event => {
    const action = event.target.closest('[data-account-action]')?.dataset.accountAction;
    if (action !== 'google' && action !== 'facebook') return;
    event.stopPropagation();
    document.querySelector('#accountGate [data-account-action="login"]')?.click();
    document.getElementById('accountEmail').value = 'member@example.test';
    document.getElementById('accountPassword').value = 'test-only';
    document.querySelector('#accountGate form').requestSubmit();
  }, true);
})();
