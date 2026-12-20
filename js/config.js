// Public project settings only. Never put a secret or service-role key here.
const PesoConfig = {
  url: '',
  publishableKey: '',
  get configured() {
    return /^https:\/\/[\w.-]+$/.test(this.url) && /^sb_publishable_[\w-]+$/.test(this.publishableKey);
  },
};

// The deployment workflow runs this file with Node before packaging any clients.
if (typeof window === 'undefined' && !PesoConfig.configured) {
  throw new Error('Set the Supabase project URL and publishable key in js/config.js before deploying.');
}
