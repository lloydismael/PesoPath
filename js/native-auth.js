const NativeAuth = (() => {
  const capacitor = window.Capacitor;
  const isNative = !!capacitor?.isNativePlatform?.();
  const redirect = 'ph.pesopath.app://auth/callback';

  async function listen(callback) {
    if (!isNative) return;
    const { App, Browser } = capacitor.Plugins;
    let last;
    async function receive(event) {
      const url = event?.url;
      if (typeof url !== 'string' || url === last || url.split(/[?#]/, 1)[0] !== redirect) return;
      last = url;
      try { await Browser.close(); } catch { /* Android and cold launches have no closable window. */ }
      await callback(url);
    }
    await App.addListener('appUrlOpen', receive);
    await receive(await App.getLaunchUrl());
  }
  async function open(url) {
    if (!isNative || new URL(url).protocol !== 'https:') throw new Error('Expected an HTTPS sign-in URL');
    await capacitor.Plugins.Browser.open({ url });
  }
  return { isNative, redirect, listen, open };
})();
