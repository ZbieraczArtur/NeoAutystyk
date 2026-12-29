/* One theme preference for every NeoAutystyk page. */
(() => {
  'use strict';
  const modes = ['light', 'dark', 'night'];
  const labels = { light: 'Jasny', dark: 'Ciemny', night: 'Nocny' };
  const icons = { light: '☀', dark: '◐', night: '☾' };
  let current = 'light';
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = value => { try { localStorage.setItem('theme', value); } catch { /* Session only. */ } };
  function preferred() {
    const saved = read('theme');
    if (modes.includes(saved)) return saved;
    const legacy = read('neolista.theme');
    if (modes.includes(legacy)) { write(legacy); return legacy; }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function apply(mode) {
    current = modes.includes(mode) ? mode : 'light';
    const root = document.documentElement;
    root.dataset.theme = current;
    root.classList.toggle('dark', current !== 'light');
    root.classList.toggle('light', current === 'light');
    document.body?.classList.toggle('dark', current !== 'light');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = { light: '#F9D909', dark: '#10172b', night: '#101010' }[current];
    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      button.textContent = icons[current] + ' ' + labels[current];
      button.setAttribute('aria-label', 'Motyw: ' + labels[current] + '. Zmień na ' + labels[modes[(modes.indexOf(current) + 1) % modes.length]] + '.');
      button.title = button.getAttribute('aria-label');
    });
  }
  apply(preferred());
  document.addEventListener('DOMContentLoaded', () => {
    apply(current);
    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      button.addEventListener('click', () => {
        const next = modes[(modes.indexOf(current) + 1) % modes.length];
        write(next);
        apply(next);
      });
    });
  });
  window.addEventListener('storage', event => { if (event.key === 'theme' || event.key === null) apply(preferred()); });
})();
