const path = require('node:path');
const fs = require('node:fs');
const { authorizeConfig } = require('../js/sync-auth.js');

function bundleSync(out, env = process.env) {
  const { PESOPATH_SUPABASE_URL: url, PESOPATH_SUPABASE_PUBLISHABLE_KEY: publishableKey, PESOPATH_SYNC_WEB_ORIGIN: webOrigin,
    PESOPATH_SYNC_ALLOW_DELETION: allowDeletion, PESOPATH_SYNC_NATIVE_IOS: nativeIOS } = env;
  if (!url && !publishableKey && !webOrigin && !allowDeletion && !nativeIOS) return;
  const config = { url, publishableKey, webOrigin, allowDeletion: allowDeletion === '1', nativeIOS: nativeIOS === '1' };
  if (!authorizeConfig(config, { location: webOrigin, sha256: true })) throw new Error('Invalid public sync configuration. Use a dedicated HTTPS origin, Supabase project URL, and publishable key.');
  const directory = path.join(out, 'js');
  require('esbuild').buildSync({ stdin: { contents: "export { createClient } from '@supabase/supabase-js'", resolveDir: path.resolve(__dirname, '..') },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'PesoPathSupabase', target: ['safari13', 'ios13'],
    supported: { destructuring: true }, minify: true,
    legalComments: 'linked', outfile: path.join(directory, 'vendor-sync.js') });
  fs.writeFileSync(path.join(directory, 'sync-config.js'), `const PesoPathSyncConfig = ${JSON.stringify(config)};\n`);
  if (config.nativeIOS) fs.writeFileSync(path.join(out, 'peso-sync.json'), JSON.stringify({ host: new URL(url).hostname }));
  const worker = path.join(out, 'sw.js');
  fs.writeFileSync(worker, fs.readFileSync(worker, 'utf8').replace('  // Configured builds add the local SDK here.', "  './js/vendor-sync.js?v=1.2.8',"));
}
module.exports = { bundleSync };
