// Public project settings only. Never put a secret or service-role key here.
const PesoConfig = {
  url: '',
  publishableKey: '',
  get configured() {
    return /^https:\/\/[\w.-]+$/.test(this.url) && /^sb_publishable_[\w-]+$/.test(this.publishableKey);
  },
};

// The deployment workflow runs this file with Node before packaging any clients.
if (typeof window === 'undefined' && typeof module !== 'undefined') {
  const { PESOPATH_SUPABASE_URL: url, PESOPATH_SUPABASE_PUBLISHABLE_KEY: publishableKey } = process.env;
  if (url || publishableKey) Object.assign(PesoConfig, { url, publishableKey });
  if ((require.main === module || url || publishableKey) && !PesoConfig.configured) {
    throw new Error('Set both the Supabase HTTPS project URL and public publishable key before deploying.');
  }
  module.exports = PesoConfig;
}
