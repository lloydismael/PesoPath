(() => {
  void SyncAuth.consumeCallback({ href: location.href, replace: (path) => history.replaceState(null, '', path),
    async finish(url) {
      const identity = await PesoPathSignIn.load();
      if (!identity) throw new Error('Sign-in unavailable.');
      await identity.finishCallback(url);
      location.replace('/#/settings');
    },
  }).catch(() => {
    document.getElementById('callbackStatus').textContent = 'Sign-in could not finish. Return to PesoPath and try again from the same window.';
  });
})();
