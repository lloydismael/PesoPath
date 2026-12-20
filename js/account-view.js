/* PesoPath — account screens. The caller owns navigation and account state. */
const AccountView = (() => {
  const landscape = `<svg viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <circle cx="294" cy="63" r="56" fill="#fbe6a3"/>
    <path fill="#226d50" d="M0 78 Q75 38 166 86 T400 60 V168H0Z"/>
    <path fill="#39a269" d="M0 119 Q120 94 186 106 T400 72 V168H0Z"/>
    <path fill="#84d79a" d="M0 92 Q86 94 190 130 T400 110 V168H0Z"/>
    <path fill="#fff1be" d="M81 168 C108 139 245 136 256 116 S208 101 283 85 C242 102 288 101 278 119 S179 148 175 168Z"/>
    <g fill="#074936">
      <path d="M41 127q-1-43-36-45 2 37 36 45m0 0q39-12 39-49-38 6-39 49m1-20q16-37-5-53-15 32 5 53"/>
      <path d="M354 165q0-36-40-43 1 33 40 43m0 0q38-14 40-56-37 3-40 56"/>
    </g>
    <path fill="none" stroke="#f0f6d6" stroke-width="2" stroke-linecap="round" d="M137 37q8-1 13 6 5-7 13-6m12-17q5 0 9 4 4-4 9-4"/>
  </svg>`;

  const button = (action, label, style = '') =>
    `<button type="button" data-account-action="${action}" class="account-button ${style}">${label}</button>`;
  const link = (action, label) => `<button type="button" data-account-action="${action}" class="account-link">${label}</button>`;
  const social = (wide) => {
    const prefix = wide ? 'Continue with ' : '';
    return `<div class="${wide ? 'account-social' : 'account-duo'}">
      ${button('google', `<span aria-hidden="true" class="account-google">G</span>${prefix}Google`)}
      ${button('facebook', `<span aria-hidden="true" class="account-facebook">f</span>${prefix}Facebook`)}
    </div>`;
  };

  function form(step, submit) {
    const login = step === 'login';
    const email = `<label for="accountEmail">Email address</label>
      <input id="accountEmail" name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" required>`;
    const password = `<label for="accountPassword">${step === 'update' ? 'New password' : 'Password'}</label>
      <input id="accountPassword" name="password" type="password" autocomplete="${login ? 'current-password' : 'new-password'}" required>
      ${login ? link('reset', 'Forgot password?') : ''}`;
    return `<form method="post">
      ${step === 'update' ? '' : email}
      ${step === 'reset' ? '' : password}
      <button type="submit" data-account-action="submit-${step}" class="account-button account-primary">${submit}</button>
    </form>`;
  }

  function screen(step, { email, localCount, remoteCount, review = {}, pinRequired, canUndo = step === 'complete' }) {
    const records = (count = 0) => `${count} ${count === 1 ? 'record' : 'records'}`;
    const signOut = `<div class="account-links">${link('logout', 'Sign out')}</div>`;
    const undo = canUndo ? button('undo', 'Undo last decision') : '';
    switch (step) {
      case 'welcome':
        return {
          title: 'Keep your budget with you',
          intro: 'Sign up or log in to see the same budgets, debts and savings on every device.',
          controls: `${social(true)}${button('signup', 'Sign up with email', 'account-primary')}
            <div class="account-links">Already have an account? ${link('login', 'Log in')}</div>`,
        };
      case 'signup':
      case 'login': {
        const signup = step === 'signup';
        return {
          title: signup ? 'Create your account' : 'Welcome back',
          intro: signup ? 'Save your progress and pick up on any device.' : 'Log in to see your latest budget.',
          controls: `${form(step, signup ? 'Create account' : 'Log in')}
            <div class="account-rule">or continue with</div>${social(false)}
            <div class="account-links">${signup ? `Already registered? ${link('login', 'Log in')}` : `New to PesoPath? ${link('signup', 'Sign up')}`}</div>
            <p class="account-note">Your records will sync across devices when you’re online.</p>`,
        };
      }
      case 'reauth':
        return {
          title: 'Verify your account',
          intro: `Sign in again as ${email} to continue. Nothing will be deleted until you confirm.`,
          controls: `${social(true)}<form method="post">
            <label for="accountPassword">Current password</label>
            <input id="accountPassword" name="password" type="password" autocomplete="current-password" required>
            <button type="submit" data-account-action="submit-reauth" class="account-button account-primary">Verify password</button>
          </form>${button('cancel-delete', 'Cancel')}`,
        };
      case 'delete':
        return {
          title: 'Permanently delete account?',
          intro: `This will delete ${email}, all its cloud records and its data on this device. This cannot be undone.`,
          controls: button('cancel-delete', 'Cancel', 'account-primary') + button('confirm-delete', 'Delete account permanently'),
        };
      case 'retained':
        return {
          title: 'Cloud account deleted',
          intro: 'Local records changed or could not be removed. They remain on this device. You have been signed out.',
          controls: button('retry', 'Back to sign in'),
        };
      case 'delete-error':
        return { title: 'Account deletion paused', controls: button('cancel-delete', 'Back to PesoPath') };
      case 'reset':
        return {
          title: 'Reset your password', intro: 'Enter your email and we’ll send a link to reset your password.',
          controls: `${form(step, 'Send reset link')}<div class="account-links">${link('login', 'Back to log in')}</div>`,
        };
      case 'update':
        return { title: 'Choose a new password', controls: form(step, 'Update password') + signOut };
      case 'confirm':
        return {
          title: 'Sync this device', intro: email ? `Signed in as ${email}` : '',
          local: records(localCount), remote: records(remoteCount),
          controls: `<p class="account-notice">Only continue if these are your records. PesoPath will upload and combine them automatically, then flag possible duplicates for review.</p>
            <form method="post">
              ${pinRequired ? `<label for="accountPin">Device PIN (4–6 digits)</label>
                <input id="accountPin" name="pin" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{4,6}" required>` : ''}
              <button type="submit" data-account-action="sync" class="account-button account-primary">Sync my records</button>
            </form>${button('logout', 'Use another account')}`,
        };
      case 'review':
        return {
          title: review.title, local: review.localLabel, remote: review.remoteLabel,
          controls: button('local', '', 'account-primary') + button('remote', '') + undo + signOut,
        };
      case 'complete':
        return {
          title: 'Review complete', intro: 'Continue to save your choices. They’ll sync when you’re online.',
          controls: button('continue', 'Continue', 'account-primary') + undo,
        };
      case 'setup':
        return {
          title: 'Account setup required', intro: 'Sign-in isn’t configured for this version of PesoPath.',
          controls: '<p class="account-notice">To enable sign-in, run <code>npm ci</code>, configure <code>js/config.js</code>, then reload PesoPath.</p>',
        };
      case 'loading':
        return { title: 'Loading your account…' };
      default:
        return { title: 'Couldn’t load your account', controls: button('retry', 'Try again', 'account-primary') + signOut };
    }
  }

  function show(step, options = {}) {
    const gate = document.getElementById('accountGate');
    const { title, intro, local, remote, controls } = screen(step, options);
    const full = step === 'welcome' || step === 'setup';
    const compare = step === 'confirm' || step === 'review';
    gate.innerHTML = `<section class="account-card" aria-labelledby="accountTitle">
      <div class="account-banner${full ? '' : ' account-short'}">
        <div class="account-brand"><b aria-hidden="true">₱</b>PesoPath</div>
        <button type="button" class="account-theme"></button>
        ${landscape}
      </div>
      <div class="account-content">
        <h1 id="accountTitle" tabindex="-1" aria-describedby="accountIntro accountMessage"></h1>
        <p id="accountIntro"></p>
        <p id="accountMessage" class="account-notice" role="status"></p>
        ${compare ? `<dl class="account-compare">
          <div><dt>${step === 'review' ? 'First version' : 'On this device'}</dt><dd></dd></div>
          <div><dt>${step === 'review' ? 'Second version' : 'In your account'}</dt><dd></dd></div>
        </dl>` : ''}
        ${controls || ''}
      </div>
    </section>`;
    const content = gate.querySelector('.account-content');
    const message = content.querySelector('#accountMessage');
    const heading = content.querySelector('h1');
    const email = content.querySelector('#accountEmail');
    const password = content.querySelector('#accountPassword');
    const pin = content.querySelector('#accountPin');
    heading.textContent = title;
    content.querySelector('#accountIntro').textContent = intro || '';
    message.textContent = options.message || '';
    if (email) email.value = options.email || '';
    if (compare) {
      const labels = content.querySelectorAll('dd');
      labels[0].textContent = local;
      labels[1].textContent = remote;
    }
    if (step === 'review') {
      content.querySelector('[data-account-action="local"]').textContent = options.review.localAction;
      content.querySelector('[data-account-action="remote"]').textContent = options.review.remoteAction;
    }

    const theme = gate.querySelector('.account-theme');
    function setTheme(mode) {
      gate.dataset.theme = mode;
      theme.textContent = mode === 'dark' ? 'Light mode' : 'Dark mode';
    }
    setTheme(gate.dataset.theme || document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    theme.onclick = () => setTheme(gate.dataset.theme === 'dark' ? 'light' : 'dark');

    async function dispatch(action) {
      if (content.ariaBusy === 'true') return;
      const values = { email: email?.value.trim() || '', password: action.startsWith('submit-') ? password?.value || '' : '' };
      if (action === 'sync' && pin) values.pin = pin.value;
      const fields = content.querySelectorAll('button, input');
      const previous = document.activeElement;
      content.ariaBusy = 'true';
      fields.forEach(field => { field.disabled = true; });
      message.textContent = 'Please wait…';
      try {
        await options.onAction(action, values);
        message.textContent = '';
      } catch {
        message.textContent = 'Something went wrong. Please try again.';
      } finally {
        content.ariaBusy = 'false';
        fields.forEach(field => { field.disabled = false; });
        if (content.isConnected && document.activeElement === document.body) previous?.focus();
      }
    }

    content.onclick = event => {
      const target = event.target.closest('button[type="button"][data-account-action]');
      if (target) dispatch(target.dataset.accountAction);
    };
    content.onsubmit = event => {
      event.preventDefault();
      dispatch(event.target.querySelector('button[type="submit"]').dataset.accountAction);
    };
    window.scrollTo({ top: 0, behavior: 'instant' });
    heading.focus({ preventScroll: true });
  }

  return { show };
})();
