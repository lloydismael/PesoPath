(() => {
  const platform = window.Capacitor?.getPlatform?.();
  if (platform === 'ios' || platform === 'android') document.documentElement.classList.add(`${platform}-app`);
})();
