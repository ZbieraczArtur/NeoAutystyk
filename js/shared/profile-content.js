/* Safe profile markup and the infobox used by Album and NeoLista. */
(() => {
  'use strict';
  const albumUrl = new URL('../../album/index.html', document.currentScript.src);
  const indexes = new WeakMap();
  const profileTypes = new WeakMap();
  const collections = { party: 'parties', ideology: 'ideologies', figure: 'figures', user: 'users' };
  const labels = {
    birth: 'Data urodzenia', birthdate: 'Data urodzenia', dateofbirth: 'Data urodzenia',
    born: 'Data urodzenia', death: 'Data śmierci', deathdate: 'Data śmierci',
    dateofdeath: 'Data śmierci', died: 'Data śmierci', country: 'Kraj', founded: 'Data założenia',
    headquarters: 'Siedziba', leader: 'Lider', ideology: 'Ideologia', status: 'Status',
    type: 'Typ', party: 'Partia', name: 'Nazwa', website: 'Strona internetowa'
  };
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l').toLowerCase().replace(/[^a-z0-9]/g, '');
  const text = value => {
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(text).filter(Boolean).join('\n');
    if (value && typeof value === 'object') return text(value.text ?? value.content ?? '');
    return '';
  };
  function indexFor(data) {
    if (!data || typeof data !== 'object') return null;
    if (indexes.has(data)) return indexes.get(data);
    const index = new Map();
    for (const [type, collection] of Object.entries(collections)) {
      for (const profile of data[collection] || []) {
        profileTypes.set(profile, type);
        const shortId = String(profile.id || '').replace(/^(party|ideology|figure|user):/i, '');
        for (const value of [profile.id, shortId, profile.key, profile.name, ...(Array.isArray(profile.aliases) ? profile.aliases : [])]) {
          const key = normalize(value);
          if (!key) continue;
          for (const scope of [type, '*']) {
            const scoped = scope + ':' + key;
            if (!index.has(scoped)) index.set(scoped, profile);
            else if (index.get(scoped) !== profile) index.set(scoped, null);
          }
        }
      }
    }
    indexes.set(data, index);
    return index;
  }
  function resolve(reference, data) {
    const index = indexFor(data);
    if (!index) return null;
    const match = String(reference).trim().match(/^(party|ideology|figure|user):\s*(.+)$/i);
    const scope = match ? match[1].toLowerCase() : '*';
    const key = normalize(match ? match[2] : reference);
    return index.get(scope + ':' + key) || null;
  }
  function appendLinkedText(host, value, options = {}) {
    const content = text(value);
    const expression = /\[\[(profile|article):([^|\]]+)(?:\|([^\]]+))?\]\]/g;
    let cursor = 0;
    for (const match of content.matchAll(expression)) {
      host.append(document.createTextNode(content.slice(cursor, match.index)));
      const [, kind, reference, label] = match;
      const profile = resolve(reference, options.data);
      if (!profile) host.append(document.createTextNode(label || reference));
      else {
        const link = document.createElement('a');
        const type = profileTypes.get(profile) || (Object.hasOwn(collections, profile.type) ? profile.type : kind);
        link.className = 'neo-profile-link album-content-link album-content-link--' + type;
        const id = profile.id || profile.key || profile.name;
        link.href = albumUrl.href + '#' + encodeURIComponent(id);
        link.textContent = label || profile.name;
        link.title = 'Otwórz profil: ' + profile.name;
        if (options.onOpen) link.addEventListener('click', event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          options.onOpen(profile);
        });
        host.append(link);
      }
      cursor = match.index + match[0].length;
    }
    host.append(document.createTextNode(content.slice(cursor)));
  }
  function fieldLabel(key) {
    const normalized = normalize(key);
    if (labels[normalized]) return labels[normalized];
    const readable = String(key).replace(/([a-ząćęłńóśźż])([A-ZĄĆĘŁŃÓŚŹŻ])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
    return readable ? readable[0].toLocaleUpperCase('pl') + readable.slice(1) : 'Informacja';
  }
  function infobox(profile, options = {}) {
    const info = profile?.infobox || profile?.metadata?.infobox;
    const entries = Array.isArray(info)
      ? info.filter(row => row && text(row.value).trim()).map(row => [row.label || 'Informacja', row.value])
      : info && typeof info === 'object' ? Object.entries(info).filter(([, value]) => text(value).trim()) : [];
    const aside = document.createElement('aside');
    aside.className = 'neo-infobox';
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Brak dodatkowych informacji.';
      aside.append(empty);
      return aside;
    }
    const title = document.createElement('h3');
    title.className = 'infobox-title';
    title.textContent = 'Najważniejsze informacje';
    const list = document.createElement('dl');
    entries.forEach(([key, value]) => {
      const term = document.createElement('dt');
      term.textContent = fieldLabel(key);
      const definition = document.createElement('dd');
      appendLinkedText(definition, value, options);
      list.append(term, definition);
    });
    aside.append(title, list);
    return aside;
  }
  window.NeoProfileContent = { appendLinkedText, infobox, resolve, fieldLabel, text };
})();
