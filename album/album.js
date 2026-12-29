(() => {
  'use strict';

  const TYPES = { party: 'parties', ideology: 'ideologies', figure: 'figures', user: 'users' };
  const TYPE_LABEL = { party: 'Partie', ideology: 'Ideologie', figure: 'Postacie', user: 'Użytkownicy' };
  const TYPE_SINGULAR = { party: 'Partia polityczna', ideology: 'Ideologia', figure: 'Postać polityczna', user: 'Profil użytkownika' };
  const LABELS = {
    party: { intro: 'Wprowadzenie i geneza', history: 'Historia partii', program: 'Ideologia, program i postulaty', elections: 'Działalność wyborcza i parlamentarna', government: 'Udział w rządzeniu i realizacja programu', opposition: 'Działalność opozycyjna', politicians: 'Kierownictwo, frakcje i najważniejsi politycy' },
    ideology: { intro: 'Wstęp', history: 'Geneza i rozwój historyczny', values: 'Główne założenia i postulowany porządek społeczny', currents: 'Główne nurty i spory wewnętrzne', impact: 'Wpływ na praktykę polityczną', representatives: 'Najważniejsi przedstawiciele', organizations: 'Partie i organizacje', readings: 'Najważniejsze teksty i literatura', terms: 'Glosariusz i kluczowe pojęcia' },
    figure: { intro: 'Wprowadzenie', history: 'Historia', views: 'Poglądy', publicActivity: 'Działalność publiczna', readings: 'Lektury', legacy: 'Dziedzictwo', quotes: 'Cytaty' }
  };
  const $ = selector => document.querySelector(selector);
  const projectRootUrl = new URL('../', location.href);
  const root = $('#album-grid');
  const dialog = $('#profile-dialog');
  const view = $('#profile-view');
  const collator = new Intl.Collator('pl', { sensitivity: 'base', numeric: true });
  const transparencyCache = new Map();
  const selectedTags = new Map();
  const groupLogic = new Map();
  let db = null;
  let active = 'party';
  let activeTagTab = null;
  let tagLogic = 'or';
  let minimumTags = 1;
  let savedScrollY = 0;
  const profileHistory = [];
  let currentProfileId = null;
  let favorites = new Set();
  try { favorites = new Set(JSON.parse(localStorage.getItem('neoAutystykFavorites') || '[]')); } catch (_) { /* local storage can be unavailable */ }

  const profiles = () => db?.[TYPES[active]] || [];
  const allProfiles = () => Object.values(TYPES).flatMap(key => db?.[key] || []);
  const profileId = profile => String(profile.id || profile.key || profile.name);
  const profileTags = profile => [...(window.NeoTagCatalog?.profileTags(profile) || profile.tags || [])];
  const make = (tag, className, content) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content !== undefined) element.textContent = content;
    return element;
  };

  function profileText(value) {
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(profileText).filter(Boolean).join('\n\n');
    if (value && typeof value === 'object') return profileText(value.text ?? value.content ?? '');
    return '';
  }

  function findProfile(reference) {
    const normalized = String(reference || '').trim().toLocaleLowerCase('pl');
    return allProfiles().find(profile => [profileId(profile), profile.id, profile.key, profile.name, ...(profile.aliases || [])]
      .some(value => String(value || '').trim().toLocaleLowerCase('pl') === normalized));
  }

  function appendLinkedText(host, value) {
    window.NeoProfileContent.appendLinkedText(host, value, { data: db, onOpen: profile => openProfile(profileId(profile)) });
  }

  function appendProfileContent(host, value, paragraphClass = '') {
    const content = profileText(value).trim();
    if (!content) return false;
    const paragraphs = content.split(/\n\s*\n+/).map(part => part.trim()).filter(Boolean);
    paragraphs.forEach(part => {
      const paragraph = make('p', paragraphClass);
      appendLinkedText(paragraph, part);
      host.append(paragraph);
    });
    return true;
  }

  function dateBadge(profile, placement = '') {
    const date = String(profile.asOfDate || '').trim();
    if (!date) return null;
    const badge = make('button', `profile-as-of-badge ${placement}`, date);
    badge.type = 'button';
    badge.title = `Stan na: ${date}`;
    badge.setAttribute('aria-label', `Pokaż datę aktualności profilu ${profile.name}: ${date}`);
    badge.onclick = event => {
      event.stopPropagation();
      if (dialog.open) {
        let inlineNotice = view.querySelector('.profile-date-notice');
        if (!inlineNotice) {
          inlineNotice = make('p', 'profile-date-notice');
          badge.after(inlineNotice);
        }
        inlineNotice.textContent = `Stan na: ${date}`;
        return;
      }
      const status = $('#album-status');
      status.textContent = `Stan na: ${date}`;
      status.hidden = false;
      clearTimeout(status.hideTimer);
      status.hideTimer = setTimeout(() => { status.hidden = true; }, 3500);
    };
    return badge;
  }

  function hasTransparency(img) {
    const url = img.currentSrc || img.src;
    if (transparencyCache.has(url)) return transparencyCache.get(url);
    // Sample alpha only for formats that commonly carry a transparent background.
    const candidate = /\.(png|svg)(?:[?#]|$)/i.test(url) || /^data:image\/(png|svg\+xml)/i.test(url);
    let transparent = false;
    if (candidate) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 32, 32);
        const pixels = ctx.getImageData(0, 0, 32, 32).data;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] < 245) { transparent = true; break; }
        }
      } catch {
        // Cross-origin images may display while their pixels cannot be read.
        transparent = true;
      }
    }
    transparencyCache.set(url, transparent);
    return transparent;
  }

  function image(profile, className) {
    const initial = (profile.name || '?').trim().slice(0, 1).toLocaleUpperCase('pl');
    if (!profile.logo) return make('div', `profile-placeholder ${className || ''}`, initial);
    const img = document.createElement('img');
    img.className = className || '';
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('load', () => img.classList.toggle('transparent-avatar', hasTransparency(img)), { once: true });
    img.addEventListener('error', () => img.replaceWith(make('div', `profile-placeholder ${className || ''}`, initial)), { once: true });
    try { img.src = new URL(profile.logo, projectRootUrl).href; }
    catch { return make('div', `profile-placeholder ${className || ''}`, initial); }
    return img;
  }

  function dateValue(profile) {
    const info = profile.infobox || {};
    const candidates = [profile.date, profile.founded, profile.foundationDate, profile.established, profile.birthDate, profile.birthdate, profile.born, info.birthDate, info.birthdate, info.born, info.founded, info.foundationDate, info.established];
    for (const value of candidates) {
      const match = String(value || '').match(/(?:^|\D)((?:1[0-9]{3}|20[0-9]{2}))(?:\D|$)/);
      if (match) return Number(match[1]);
    }
    return null;
  }

  // Accept the date formats used in the data, rejecting impossible calendar dates.
  function updatedValue(value) {
    const raw = String(value ?? '').trim();
    let year, month, day;
    let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/);
    if (match) [, year, month, day] = match;
    else {
      match = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
      if (!match) return null;
      [, day, month, year] = match;
      if (year.length === 2) year = Number(year) + (Number(year) < 70 ? 2000 : 1900);
    }
    year = Number(year); month = Number(month); day = Number(day);
    if (year < 1000 || year > 9999) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
      ? date.getTime() : null;
  }

  function dateDescription(profile) {
    const info = profile.infobox || {};
    const source = profile.birthDate || profile.birthdate || profile.born || info.birthDate || info.birthdate || info.born || profile.founded || profile.foundationDate || profile.established || info.founded || info.foundationDate || info.established;
    if (!source) return '';
    return profile.type === 'figure' || profile.type === 'user' ? `ur. ${String(source).replace(/\s*r\.?(?=$|\s)/, '').trim()}` : String(source);
  }

  function tagGroups() {
    const catalog = window.NeoTagCatalog?.groupsFor(active) || window.NeoTagCatalog?.catalog || {};
    // Karty filtrów pokazują wyłącznie właściwe tagi, nie długie pola opisowe z infoboksu.
    const present = new Set(profiles().flatMap(profile => [...(window.NeoTagCatalog?.profileTags(profile, { includeInfobox: false }) || [])]));
    const groups = Object.entries(catalog)
      .map(([name, tags]) => [name, active === 'party' || active === 'ideology' ? tags : tags.filter(tag => present.has(tag))])
      .filter(([, tags]) => tags.length);
    const catalogTags = new Set(Object.values(catalog).flat());
    const others = [...present].filter(tag => !catalogTags.has(tag)).sort(collator.compare);
    if (others.length) groups.push(['Pozostałe', others]);
    return groups;
  }

  function selectedTagCount() { return [...selectedTags.values()].reduce((sum, tags) => sum + tags.size, 0); }
  function matchesSelectedTags(profile) {
    return window.NeoTagCatalog?.matches(profile, selectedTags, {
      logic: tagLogic,
      minimumTags,
      groupLogic,
      year: $('#album-year').value.trim()
    }) ?? true;
  }

  function updateYearStatus() {
    const value = $('#album-year').value.trim();
    const valid = window.NeoTagCatalog?.parseYearQuery(value) || !value;
    $('#album-year-status').textContent = !valid
      ? 'Wpisz rok lub zakres, np. 2020 albo 1910–1920.'
      : value && active === 'party'
        ? 'Partie z tagiem obowiązującym w tym okresie.'
        : value && active === 'figure'
          ? 'Postacie żyjące w tym okresie.'
          : value
            ? 'Filtr roczny działa dla partii i postaci.'
            : 'Wszystkie lata';
  }

  function updateLogicControls() {
    const count = selectedTagCount();
    const threshold = $('#threshold-control');
    const slider = $('#tag-threshold');
    slider.max = String(Math.max(1, count));
    minimumTags = Math.max(1, Math.min(minimumTags, count || 1));
    slider.value = String(Math.min(minimumTags, count || 1));
    $('#threshold-value').value = slider.value;
    $('#threshold-value').textContent = slider.value;
    threshold.hidden = tagLogic !== 'threshold' || !count;
    document.querySelectorAll('.group-logic-control').forEach(control => { control.hidden = tagLogic !== 'conditional' || !selectedTags.has(control.dataset.group); });
    document.querySelectorAll('[name="tag-logic"]').forEach(input => { input.checked = input.value === tagLogic; });
  }

  function renderActiveFilters() {
    const host = $('#active-filters');
    host.replaceChildren();
    const entries = [];
    if ($('#album-search').value.trim()) entries.push(['search', `Szukaj: ${$('#album-search').value.trim()}`]);
    if ($('#album-strict-search').checked) entries.push(['strict', 'Tryb ścisły']);
    if ($('#album-year').value.trim()) entries.push(['year', `Rok: ${$('#album-year').value.trim()}`]);
    if ($('#album-favorites-only').checked) entries.push(['favorites', 'Tylko zapisane']);
    selectedTags.forEach((tags, group) => tags.forEach(tag => entries.push([`tag:${group}:${tag}`, tag])));
    if (selectedTagCount() && tagLogic !== 'or') {
      const rule = tagLogic === 'threshold' ? `minimum ${minimumTags} z ${selectedTagCount()}` : ({ and: 'AND', not: 'NOT', conditional: 'grupy warunkowe' }[tagLogic]);
      entries.push(['logic', `Logika: ${rule}`]);
    }
    if (tagLogic === 'conditional') groupLogic.forEach((operation, group) => { if (operation !== 'or' && selectedTags.has(group)) entries.push([`group:${group}`, `${group}: ${operation.toUpperCase()}`]); });
    host.hidden = entries.length === 0;
    entries.forEach(([key, label]) => {
      const chip = make('button', 'active-filter-chip', `${label} ×`);
      chip.type = 'button'; chip.setAttribute('aria-label', `Usuń filtr: ${label}`);
      chip.onclick = () => {
        if (key === 'search') $('#album-search').value = '';
        else if (key === 'strict') $('#album-strict-search').checked = false;
        else if (key === 'year') { $('#album-year').value = ''; updateYearStatus(); }
        else if (key === 'favorites') $('#album-favorites-only').checked = false;
        else if (key === 'logic') { tagLogic = 'or'; updateLogicControls(); }
        else if (key.startsWith('group:')) { groupLogic.set(key.slice(6), 'or'); renderTags(); }
        else { const [, group, ...rest] = key.split(':'); const tag = rest.join(':'); const values = selectedTags.get(group); values?.delete(tag); if (!values?.size) selectedTags.delete(group); renderTags(); }
        renderGrid();
      };
      host.append(chip);
    });
    const activeCount = entries.length;
    $('#filter-badge').hidden = activeCount === 0;
    $('#filter-badge').textContent = String(activeCount);
  }

  function renderTags() {
    const groups = tagGroups();
    const tabs = $('#album-tag-tabs');
    const choices = $('#album-tags');
    const status = $('#tag-filter-status');
    const clear = $('#clear-tags');
    tabs.replaceChildren(); choices.replaceChildren();
    if (!groups.length) {
      activeTagTab = null;
      choices.append(make('p', 'tag-empty', 'Brak tagów dla tej kategorii.'));
      status.textContent = 'Ta kategoria nie ma jeszcze tagów.';
      clear.disabled = true;
      return;
    }
    if (!groups.some(([name]) => name === activeTagTab)) activeTagTab = groups[0][0];
    groups.forEach(([name, tags]) => {
      const button = make('button', 'tag-tab', name);
      button.type = 'button';
      button.setAttribute('role', 'tab');
      const isActive = name === activeTagTab;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-selected', String(isActive));
      const chosen = selectedTags.get(name)?.size || 0;
      if (chosen) button.append(make('span', 'tag-tab-count', String(chosen)));
      button.onclick = () => { activeTagTab = name; renderTags(); };
      tabs.append(button);
      if (!isActive) return;
      const logicLabel = make('label', 'group-logic-control');
      logicLabel.dataset.group = name;
      logicLabel.hidden = tagLogic !== 'conditional' || !selectedTags.has(name);
      logicLabel.append(make('span', '', `Reguła grupy „${name}”`));
      const logicSelect = document.createElement('select'); logicSelect.setAttribute('aria-label', `Reguła logiczna tagów: ${name}`);
      [['or','OR — dowolny tag'],['and','AND — wszystkie tagi'],['not','NOT — żaden tag']].forEach(([value,label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; logicSelect.append(option); });
      logicSelect.value = groupLogic.get(name) || 'or';
      logicSelect.onchange = () => { groupLogic.set(name, logicSelect.value); renderGrid(); };
      logicLabel.append(logicSelect); choices.append(logicLabel);
      const selected = selectedTags.get(name) || new Set();
      tags.forEach(tag => {
        const chip = make('button', 'tag-chip', tag);
        chip.type = 'button';
        const isSelected = selected.has(tag);
        chip.classList.toggle('active', isSelected);
        chip.setAttribute('aria-pressed', String(isSelected));
        chip.onclick = () => {
          const next = new Set(selectedTags.get(name) || []);
          next.has(tag) ? next.delete(tag) : next.add(tag);
          next.size ? selectedTags.set(name, next) : selectedTags.delete(name);
          renderTags(); renderGrid();
        };
        choices.append(chip);
      });
    });
    const count = selectedTagCount();
    status.textContent = count ? `${count} ${count === 1 ? 'aktywny tag' : 'aktywne tagi'} · ${tagLogic === 'conditional' ? 'grupy łączą się przez AND.' : 'reguła dotyczy wszystkich wybranych tagów.'}` : 'Wybierz tagi w zakładkach.';
    clear.disabled = !count;
    updateLogicControls();
  }

  function filtered() {
    const query = $('#album-search').value.trim().toLocaleLowerCase('pl');
    const year = $('#album-year').value.trim();
    const validYear = !year || Boolean(window.NeoTagCatalog?.parseYearQuery(year));
    const favoritesOnly = $('#album-favorites-only').checked;
    const strictSearch = $('#album-strict-search').checked;
    const sort = $('#album-sort').value;
    const result = profiles().filter(profile => {
      const fields = Object.keys(LABELS[profile.type] || {});
      const searchFields = strictSearch
        ? [profile.id, profile.key, profile.name]
        : [profile.name, profile.description, ...fields.map(field => profileText(profile[field])), ...profileTags(profile)];
      const haystack = searchFields.filter(value => value !== null && value !== undefined).join(' ').toLocaleLowerCase('pl');
      return validYear && (!query || haystack.includes(query)) && (!favoritesOnly || favorites.has(profileId(profile))) && (!year || window.NeoTagCatalog.matchesYear(profile, year)) && matchesSelectedTags(profile);
    });
    result.sort((a, b) => {
      if (sort === 'name') return collator.compare(a.name, b.name);
      if (sort === 'updated-desc') {
        const first = updatedValue(a.asOfDate), second = updatedValue(b.asOfDate);
        if (first === null) return second === null ? 0 : 1;
        if (second === null) return -1;
        return second - first; // Stable Array.sort preserves input order for ties.
      }
      const first = dateValue(a); const second = dateValue(b);
      if (first === null && second === null) return collator.compare(a.name, b.name);
      if (first === null) return 1;
      if (second === null) return -1;
      const order = sort === 'date-desc' ? second - first : first - second;
      return order || collator.compare(a.name, b.name);
    });
    return result;
  }

  function toggleFavorite(profile, button) {
    const id = profileId(profile);
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    try { localStorage.setItem('neoAutystykFavorites', JSON.stringify([...favorites])); } catch (_) { /* favorites remain available for this session */ }
    const saved = favorites.has(id);
    button.classList.toggle('saved', saved);
    button.textContent = saved ? '♥' : '♡';
    button.setAttribute('aria-label', saved ? 'Usuń z zapisanych' : 'Zapisz profil');
    button.setAttribute('aria-pressed', String(saved));
    if ($('#album-favorites-only').checked) renderGrid();
  }

  function renderGrid() {
    const list = filtered();
    const sort = $('#album-sort').value;
    $('#album-count').textContent = `${list.length} ${list.length === 1 ? 'profil' : 'profili'} · ${TYPE_LABEL[active].toLocaleLowerCase('pl')}`;
    $('#album-order-note').textContent = sort === 'date-asc' ? 'Od najstarszej dostępnej daty' : sort === 'date-desc' ? 'Od najnowszej dostępnej daty' : sort === 'updated-desc' ? 'Od ostatniej aktualizacji · brak dat na końcu' : '';
    renderActiveFilters();
    window.NeoImagePalette.reset();
    root.replaceChildren();
    if (!list.length) { root.append(make('p', 'album-empty', 'Nie znaleziono profili. Zmień wyszukiwanie lub filtry.')); return; }
    list.forEach(profile => {
      const card = make('article', 'profile-card');
      card.dataset.type = profile.type || active;
      const open = document.createElement('button');
      open.type = 'button'; open.className = 'profile-card-main';
      open.setAttribute('aria-label', `Otwórz profil: ${profile.name}`);
      const media = make('div', 'profile-card-media'); media.append(image(profile, 'profile-card-image'));
      const body = make('div', 'profile-card-body');
      body.append(make('span', 'profile-card-type', TYPE_SINGULAR[profile.type] || TYPE_SINGULAR[active]), make('strong', 'profile-card-name', profile.name));
      const meta = dateDescription(profile) || profileTags(profile).slice(0, 2).join(' · ') || TYPE_LABEL[active];
      body.append(make('small', 'profile-card-meta', meta));
      open.append(media, body); open.onclick = () => openProfile(profileId(profile));
      const favorite = make('button', 'profile-favorite', favorites.has(profileId(profile)) ? '♥' : '♡');
      favorite.type = 'button'; favorite.classList.toggle('saved', favorites.has(profileId(profile)));
      favorite.setAttribute('aria-pressed', String(favorites.has(profileId(profile))));
      favorite.setAttribute('aria-label', favorites.has(profileId(profile)) ? 'Usuń z zapisanych' : 'Zapisz profil');
      favorite.onclick = () => toggleFavorite(profile, favorite);
      card.append(open);
      const cardDate = dateBadge(profile, 'profile-as-of-badge--card');
      if (cardDate) card.append(cardDate);
      card.append(favorite); root.append(card);
      if (profile.logo) {
        try { window.NeoImagePalette.observe(card, new URL(profile.logo, projectRootUrl).href); } catch { /* Invalid image URL. */ }
      }
    });
  }

  function openProfile(id, { fromHistory = false } = {}) {
    const profile = findProfile(id);
    if (!profile) return;
    const nextProfileId = profileId(profile);
    if (currentProfileId && currentProfileId !== nextProfileId && !fromHistory) profileHistory.push(currentProfileId);
    currentProfileId = nextProfileId;
    view.replaceChildren(); view.className = 'profile-full';
    const hero = make('header', 'profile-hero');
    const heroMedia = make('div', 'profile-hero-media'); heroMedia.append(image(profile, 'profile-hero-image'));
    const heroCopy = make('div', 'profile-hero-copy');
    heroCopy.append(make('p', 'profile-type', TYPE_SINGULAR[profile.type] || 'Profil'), make('h1', '', profile.name));
    heroCopy.querySelector('h1').id = 'profile-title';
    if (profile.description) {
      const description = make('div', 'profile-description');
      appendProfileContent(description, profile.description, 'profile-description-paragraph');
      heroCopy.append(description);
    }
    const heroDate = dateBadge(profile, 'profile-as-of-badge--detail');
    if (heroDate) heroCopy.append(heroDate);
    const actions = make('nav', 'profile-actions'); actions.setAttribute('aria-label', 'Akcje profilu');
    const back = make('button', 'profile-back', 'Wróć do poprzedniego profilu'); back.type = 'button'; back.hidden = profileHistory.length === 0;
    back.onclick = () => { const previous = profileHistory.pop(); if (previous) openProfile(previous, { fromHistory: true }); };
    const key = encodeURIComponent(profile.key || profile.id || profile.name);
    const simulation = document.createElement('a'); simulation.href = `../index.html?simulate=${key}`; simulation.target = '_blank'; simulation.rel = 'noopener'; simulation.textContent = 'Symuluj w teście ↗';
    const compare = document.createElement('a'); compare.href = `../comparison.html?profile=${key}`; compare.target = '_blank'; compare.rel = 'noopener'; compare.textContent = 'Porównaj ↗';
    const copy = make('button', 'profile-copy-link', 'Kopiuj link'); copy.type = 'button';
    copy.onclick = async () => { const url = new URL(`index.html#${encodeURIComponent(profileId(profile))}`, location.href).href; try { await navigator.clipboard.writeText(url); copy.textContent = 'Skopiowano'; setTimeout(() => { copy.textContent = 'Kopiuj link'; }, 1600); } catch (_) { location.hash = encodeURIComponent(profileId(profile)); copy.textContent = 'Link w pasku adresu'; } };
    actions.append(back, simulation, compare, copy); heroCopy.append(actions); hero.append(heroMedia, heroCopy);
    const main = make('main', 'profile-main');
    const sections = LABELS[profile.type] || {};
    let sectionCount = 0;
    Object.entries(sections).forEach(([field, label]) => {
      if (!profileText(profile[field]).trim()) return;
      const block = make('section', 'profile-block');
      block.append(make('h2', '', label));
      appendProfileContent(block, profile[field], 'profile-copy-paragraph');
      main.append(block); sectionCount += 1;
    });
    if (!sectionCount) main.append(make('p', 'album-empty', 'Ten profil nie ma jeszcze rozwiniętych sekcji.'));
    const aside = window.NeoProfileContent.infobox(profile, {
      data: db, onOpen: target => openProfile(profileId(target))
    });
    aside.classList.add('profile-infobox');
    const layout = make('div', 'profile-layout'); layout.append(main, aside);
    view.append(hero, layout);
    savedScrollY = window.scrollY;
    history.replaceState(null, '', `${location.pathname}${location.search}#${encodeURIComponent(profileId(profile))}`);
    dialog.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
  }

  function setType(type) {
    active = type; selectedTags.clear(); groupLogic.clear(); tagLogic = 'or'; minimumTags = 1; activeTagTab = null;
    document.querySelectorAll('[data-type]').forEach(button => {
      const chosen = button.dataset.type === type;
      button.classList.toggle('active', chosen); button.setAttribute('aria-selected', String(chosen));
    });
    updateYearStatus(); renderTags(); renderGrid();
  }

  document.querySelectorAll('[data-type]').forEach(button => { button.onclick = () => setType(button.dataset.type); });
  $('#album-sort').addEventListener('change', renderGrid);
  $('#album-favorites-only').addEventListener('change', renderGrid);
  $('#clear-tags').onclick = () => { selectedTags.clear(); groupLogic.clear(); tagLogic = 'or'; minimumTags = 1; renderTags(); renderGrid(); };
  $('#album-reset').onclick = () => {
    $('#album-search').value = ''; $('#album-year').value = ''; $('#album-sort').value = 'name';
    $('#album-strict-search').checked = false;
    $('#album-favorites-only').checked = false;
    selectedTags.clear(); groupLogic.clear(); tagLogic = 'or'; minimumTags = 1; updateYearStatus(); renderTags(); renderGrid(); $('#album-search').focus();
  };
  $('#album-random').onclick = () => { const list = filtered(); if (list.length) openProfile(profileId(list[Math.floor(Math.random() * list.length)])); };
  $('#filters-toggle').onclick = () => {
    const panel = $('#album-sidebar'); const opening = panel.hidden;
    panel.hidden = !opening; $('#filters-toggle').setAttribute('aria-expanded', String(opening));
    if (opening && matchMedia('(max-width: 700px)').matches) { document.body.classList.add('filters-open'); panel.setAttribute('aria-modal', 'true'); $('#filters-close').focus(); }
    if (!opening) { document.body.classList.remove('filters-open'); $('#filters-toggle').focus(); }
  };
  $('#filters-close').onclick = () => { $('#album-sidebar').hidden = true; $('#album-sidebar').removeAttribute('aria-modal'); $('#filters-toggle').setAttribute('aria-expanded', 'false'); document.body.classList.remove('filters-open'); $('#filters-toggle').focus(); };
  document.querySelectorAll('[name="tag-logic"]').forEach(input => input.addEventListener('change', () => { tagLogic = input.value; renderTags(); renderGrid(); }));
  $('#tag-threshold').addEventListener('input', event => { minimumTags = Number(event.target.value); updateLogicControls(); renderGrid(); });
  $('#album-search').addEventListener('input', renderGrid);
  $('#album-strict-search').addEventListener('change', renderGrid);
  $('#album-year').addEventListener('input', () => { updateYearStatus(); renderGrid(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dialog.open) dialog.close();
    else if (event.key === 'Escape' && !$('#album-sidebar').hidden) $('#filters-close').click();
    else if (event.key === 'Tab' && !$('#album-sidebar').hidden && matchMedia('(max-width: 700px)').matches) {
      const focusable = [...$('#album-sidebar').querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex]:not([tabindex="-1"])')].filter(element => element.getClientRects().length);
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  $('.dialog-close').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { history.replaceState(null, '', location.pathname + location.search); profileHistory.length = 0; currentProfileId = null; window.scrollTo(0, savedScrollY); });

  window.loadPoliticalProfiles({ includeExportCodes: false }).then(data => {
    db = data;
    let hash = '';
    try { hash = decodeURIComponent(location.hash.slice(1)); } catch { /* Invalid URL fragment. */ }
    const profile = findProfile(hash);
    if (profile) { active = profile.type; setType(active); openProfile(profileId(profile)); } else setType(active);
  }).catch(error => { console.error('Błąd ładowania bazy profili:', error); root.textContent = 'Nie udało się wczytać bazy profili. Sprawdź, czy pliki w data/political_profiles są dostępne.'; });
})();
