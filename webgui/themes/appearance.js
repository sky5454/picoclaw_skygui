// The offline shell inlines this script in <head>, before its theme stylesheet.
(() => {
  const key = 'picoclaw.webgui.appearance';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="color-scheme"]');
  const valid = value => ['light', 'dark', 'system'].includes(value);
  const fromUrl = () => new URLSearchParams(location.search).get('theme');
  function readPreference() {
    try {
      const value = localStorage.getItem(key);
      return valid(value) ? value : 'system';
    } catch {
      return 'system';
    }
  }

  let preference = valid(fromUrl()) ? fromUrl() : readPreference();
  let toggle, chooser, frame, sample;

  function paintSample(scheme) {
    if (!sample || frame.dataset.appearance === scheme) return;
    // The static, sandboxed document has its own CSS cascade.
    const tokens = getComputedStyle(document.body);
    const style = sample.documentElement.style;
    sample.querySelector('meta[name="color-scheme"]').content = scheme;
    style.colorScheme = scheme;
    style.backgroundColor = tokens.getPropertyValue('--color-bg-2');
    style.color = tokens.getPropertyValue('--color-text-1');
    style.setProperty('--sample-line', tokens.getPropertyValue('--color-border-2'));
    frame.dataset.appearance = scheme;
    frame.srcdoc = '<!doctype html>' + sample.documentElement.outerHTML;
  }

  function render() {
    const dark = preference === 'system' ? system.matches : preference === 'dark';
    const scheme = dark ? 'dark' : 'light';
    root.dataset.appearance = scheme;
    meta.content = preference === 'system' ? 'light dark' : scheme;
    if (!document.body) return;
    if (dark) document.body.setAttribute('arco-theme', 'dark');
    else document.body.removeAttribute('arco-theme');
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(dark));
      toggle.title = dark ? '切换到日间模式' : '切换到夜间模式';
    }
    if (chooser) chooser.value = preference;
    paintSample(scheme);
  }

  function choose(value) {
    if (!valid(value)) return;
    preference = value;
    try {
      if (value === 'system') localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch { /* A private or file preview can still switch for this visit. */ }
    // Keep explicit review links usable on reload after a manual switch.
    if (valid(fromUrl())) {
      const url = new URL(location.href);
      if (value === 'system') url.searchParams.delete('theme');
      else url.searchParams.set('theme', value);
      try { history.replaceState(history.state, '', url.href); }
      catch { /* Some local file origins restrict history changes. */ }
    }
    render();
  }

  render();
  if (!document.body) {
    const bodyReady = new MutationObserver(() => {
      if (document.body) {
        bodyReady.disconnect();
        render();
      }
    });
    bodyReady.observe(root, { childList: true });
  }
  system.addEventListener('change', () => { if (preference === 'system') render(); });
  window.addEventListener('storage', event => {
    if ((event.key === key || event.key === null) && !valid(fromUrl())) {
      preference = readPreference();
      render();
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    toggle = document.getElementById('pc-theme-toggle');
    chooser = document.getElementById('pc-theme-preference');
    frame = document.getElementById('workspace-document');
    if (frame) sample = new DOMParser().parseFromString(frame.dataset.srcdoc, 'text/html');
    toggle?.addEventListener('click', () => choose(root.dataset.appearance === 'dark' ? 'light' : 'dark'));
    chooser?.addEventListener('change', () => choose(chooser.value));
    render();
  }, { once: true });
})();
