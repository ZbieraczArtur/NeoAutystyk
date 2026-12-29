/* Shared navigation for the standalone application pages. */
(() => {
  'use strict';
  const root = new URL('../../', document.currentScript.src);
  const pages = {
    quiz: { label: 'Test', path: 'index.html' },
    album: { label: 'Album', path: 'album/index.html' },
    list: { label: 'NeoLista', path: 'neolista.html' }
  };
  const titles = { ...Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, page.label])),
    comparison: 'Porównywarka', compass: 'Kompas', map: 'Mapa zależności' };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function link(label, path, className = '') {
    const anchor = element('a', className, label);
    anchor.href = new URL(path, root).href;
    return anchor;
  }
  for (const host of document.querySelectorAll('[data-site-header]')) {
    const active = host.dataset.siteHeader;
    const extras = [...host.querySelectorAll('[data-header-extra]')];
    const inner = element('div', 'site-header-inner');
    const brand = element('div', 'site-header-brand');
    const logo = element('img', 'site-header-logo');
    logo.src = new URL('images/ALogo.svg', root).href;
    logo.alt = '';
    const name = element('span', 'site-header-name', 'NeoAutystyk');
    const current = element('span', 'site-header-current', titles[active] || 'NeoAutystyk');
    current.setAttribute('aria-current', 'page');
    brand.append(logo, name, current);
    const nav = element('nav', 'site-header-nav');
    nav.setAttribute('aria-label', 'Pozostałe widoki');
    for (const [key, page] of Object.entries(pages)) {
      if (key === active) continue;
      const path = key === 'quiz' && (active === 'comparison' || active === 'compass')
        ? 'index.html#results' : page.path;
      const anchor = link(page.label, path, 'site-header-link');
      // The quiz previously opened these tools separately to keep the test open.
      if (active === 'quiz') {
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.setAttribute('aria-label', page.label + ' (otwórz w nowej karcie)');
        const indicator = element('span', 'site-header-external', '↗');
        indicator.setAttribute('aria-hidden', 'true');
        anchor.append(indicator);
      }
      nav.append(anchor);
    }
    if (active === 'compass') nav.append(link('Porównywarka', 'comparison.html', 'site-header-link'));
    const controls = element('div', 'site-header-controls');
    controls.append(...extras);
    const theme = element('button', 'site-header-theme', 'Motyw');
    theme.type = 'button';
    theme.dataset.themeToggle = '';
    theme.setAttribute('aria-label', 'Zmień motyw');
    controls.append(theme);
    inner.append(brand, nav, controls);
    host.replaceChildren(inner);
    const measure = () => document.documentElement.style.setProperty('--site-header-height', host.offsetHeight + 'px');
    measure();
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(host);
    else window.addEventListener('resize', measure);
  }
})();
