/* NeoAutystyk – dynamic questions, developer tools and compact UI controls. */
(function () {
  'use strict';

  // Publiczna flaga: można ją również ustawić przed uruchomieniem w konsoli.
  window.DEV_MODE = Boolean(window.DEV_MODE);
  const NEITHER = 'Neither';
  let bearClickTimer = null;
  let reviewFilter = null;
  const autoNeitherDisabled = new Set();
  const neitherClickState = new Map();
  // Kolejność odłożonych pytań jest niezależna od odpowiedzi: nie narusza
  // wyniku ani zapisanych notatek, a działa również po ponownym renderowaniu.
  const deferredQuestionIds = [];

  const idOf = value => Number(value);
  let indexedQuestions = null;
  let questionsById = new Map();
  const questionById = id => {
    const questions = config?.questions || [];
    if (questions !== indexedQuestions) {
      indexedQuestions = questions;
      questionsById = new Map(questions.map(question => [idOf(question.id), question]));
    }
    return questionsById.get(idOf(id));
  };
  // Indeks jest przebudowywany wyłącznie po zmianie tablicy odpowiedzi. Dzięki
  // temu renderowanie nie wykonuje wielokrotnie filtrowania całej tablicy dla
  // każdego przycisku i każdego pola notatki.
  let answerIndexSource = null;
  let answerIndexLength = -1;
  let answersByQuestion = new Map();
  function answerRows(id) {
    if (answerIndexSource !== userAnswers || answerIndexLength !== userAnswers.length) {
      answerIndexSource = userAnswers;
      answerIndexLength = userAnswers.length;
      answersByQuestion = new Map();
      userAnswers.forEach(row => {
        if (row.noteOnly) return;
        const key = idOf(row.questionId);
        const rows = answersByQuestion.get(key) || [];
        rows.push(row); answersByQuestion.set(key, rows);
      });
    }
    return answersByQuestion.get(idOf(id)) || [];
  }
  const primaryAnswer = id => answerRows(id).find(row => !row.neither) || answerRows(id)[0] || null;
  function savedAnswer(question, row) {
    const saved = row?.answerData;
    if (!question || !saved) return null;
    return question.answers.find(item => item === saved
      || (item.id != null && saved.id != null && String(item.id) === String(saved.id))
      || (item.label === saved.label && Number(item.value) === Number(saved.value))) || null;
  }
  const isPositive = row => row && !row.neither && Number(row.answerValue) > 0;
  const isNegative = row => row && !row.neither && Number(row.answerValue) < 0;

  function conditionFor(questionId) {
    return window.NeoDataParts?.getCondition?.(questionId) || null;
  }

  function isQuestionVisible(question) {
    const condition = conditionFor(question.id);
    if (!condition) return true;
    // Jedyny evaluator requires znajduje się w data-loader.js. Dzięki temu
    // renderer, ładowanie i odświeżanie używają identycznej semantyki AND/OR.
    return window.NeoDataParts?.conditionIsMet?.(condition) ?? false;
  }

  function conditionIds(question) {
    const condition = conditionFor(question.id);
    return (window.NeoDataParts?.conditionQuestionIds?.(condition) || []).map(idOf);
  }

  // Warunkowe pytania nie są już sortowane według ich ID. Najpierw zachowujemy
  // kolejność pytań bez warunków, a następnie wstawiamy każde aktywne pytanie
  // bezpośrednio za ostatnim pytaniem, od którego zależy. Dzięki temu warunek
  // z wielu pytań jest widoczny dopiero po ostatnim z nich.
  function orderedActiveQuestions() {
    const active = config.questions.filter(isQuestionVisible);
    const byId = new Map(active.map(question => [idOf(question.id), question]));
    const ordered = active.filter(question => conditionIds(question).length === 0);
    const pending = active.filter(question => conditionIds(question).length > 0);

    while (pending.length) {
      let inserted = false;
      for (let index = 0; index < pending.length; index++) {
        const question = pending[index];
        const dependencies = conditionIds(question).filter(id => byId.has(id));
        const positions = dependencies.map(id => ordered.findIndex(item => idOf(item.id) === id));
        if (positions.some(position => position < 0)) continue;
        ordered.splice(Math.max(...positions) + 1, 0, question);
        pending.splice(index, 1);
        inserted = true;
        break;
      }
      // Zabezpieczenie przed błędną lub cykliczną konfiguracją warunków:
      // aplikacja nadal pokazuje pytanie zamiast wpadać w nieskończoną pętlę.
      if (!inserted) {
        ordered.push(...pending);
        break;
      }
    }
    const deferred = new Set(deferredQuestionIds);
    return [...ordered.filter(question => !deferred.has(idOf(question.id))), ...deferredQuestionIds.map(questionId => ordered.find(question => idOf(question.id) === questionId)).filter(Boolean)];
  }

  function deferQuestion(questionId) {
    const id = idOf(questionId);
    if (['cards', 'continuous'].includes(document.body.dataset.testView)) {
      document.dispatchEvent(new CustomEvent('neoQuestionDeferred', { detail: { questionId: id } }));
      return;
    }
    const position = deferredQuestionIds.indexOf(id);
    if (position >= 0) deferredQuestionIds.splice(position, 1);
    deferredQuestionIds.push(id);
    renderQuestions();
    requestAnimationFrame(() => {
      const next = document.querySelector(`.question-card[data-id]:not([data-id="${id}"])`);
      (next || document.querySelector(`.question-card[data-id="${id}"]`))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }
  window.NeoQuestionQueue = { deferQuestion, reset: () => { deferredQuestionIds.length = 0; } };

  function answerState(question) {
    const answer = primaryAnswer(question.id);
    if (!answer || answer.neither || answer.noteOnly) return 'unanswered';
    if (Number(answer.answerValue) !== 0) return 'answered';
    return /pomin|skip/i.test(normalizeProfileText(answer.answerData?.label)) ? 'skipped' : 'unanswered';
  }

  function updateReviewControls(activeQuestions = orderedActiveQuestions()) {
    const unanswered = activeQuestions.filter(question => answerState(question) === 'unanswered').length;
    const skipped = activeQuestions.filter(question => answerState(question) === 'skipped').length;
    const questionWord = count => count === 1 ? 'pytanie' : (count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 10 || count % 100 >= 20) ? 'pytania' : 'pytań');
    const status = document.getElementById('question-review-status');
    const unansweredButton = document.getElementById('review-unanswered-btn');
    const skippedButton = document.getElementById('review-skipped-btn');
    const allButton = document.getElementById('review-all-btn');
    if (unansweredButton) { unansweredButton.textContent = `Pokaż pytania bez odpowiedzi (${unanswered})`; unansweredButton.disabled = unanswered === 0; }
    if (skippedButton) { skippedButton.textContent = `Pokaż pytania oznaczone „Pomiń” (${skipped})`; skippedButton.disabled = skipped === 0; }
    if (allButton) allButton.hidden = !reviewFilter;
    if (status) {
      status.textContent = reviewFilter === 'unanswered'
        ? `Wyświetlasz ${unanswered} aktywne ${questionWord(unanswered)} bez odpowiedzi.`
        : reviewFilter === 'skipped'
          ? `Wyświetlasz ${skipped} aktywne ${questionWord(skipped)} oznaczone jako „Pomiń”.`
          : `Aktywne pytania: ${activeQuestions.length}. Bez odpowiedzi: ${unanswered}. Oznaczone „Pomiń”: ${skipped}.`;
    }
  }

  function setReviewFilter(filter) {
    reviewFilter = filter;
    renderQuestions();
    document.getElementById('questions-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  document.getElementById('review-unanswered-btn')?.addEventListener('click', () => setReviewFilter('unanswered'));
  document.getElementById('review-skipped-btn')?.addEventListener('click', () => setReviewFilter('skipped'));
  document.getElementById('review-all-btn')?.addEventListener('click', () => setReviewFilter(null));
  window.resetQuestionReview = () => { reviewFilter = null; };

  function reconcileDynamicAnswers() {
    if (!config?.questions) return;
    const visible = new Set(config.questions.filter(isQuestionVisible).map(question => idOf(question.id)));
    userAnswers = userAnswers.filter(row => !(row.isAutoNeither && visible.has(idOf(row.questionId))));
    for (const question of config.questions) {
      if (visible.has(idOf(question.id))) continue;
      // Poza DEV ukryte pytanie jest wyłącznie logicznym Neither. W DEV
      // zostawiamy ręcznie zaznaczone odpowiedzi, aby można było badać dane.
      if (!window.DEV_MODE) userAnswers = userAnswers.filter(row => idOf(row.questionId) !== idOf(question.id));
      const hasNeither = answerRows(question.id).some(row => row.neither);
      if (!hasNeither && !autoNeitherDisabled.has(idOf(question.id))) {
        userAnswers.push({ questionId: question.id, answerIndex: -1, answerValue: 0, answerData: null, neither: true, isAutoNeither: true });
      }
    }
  }

  function notify(message) {
    let toast = document.getElementById('developer-toast');
    if (!toast) { toast = document.createElement('div'); toast.id = 'developer-toast'; toast.className = 'developer-toast'; document.body.appendChild(toast); }
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('visible'), 2200);
  }

  function ensureBear() {
    if (document.getElementById('developer-bear')) return;
    const bear = document.createElement('button');
    bear.id = 'developer-bear'; bear.type = 'button'; bear.title = ''; bear.setAttribute('aria-label', ''); bear.textContent = '🐻';
    bear.addEventListener('click', () => { clearTimeout(bearClickTimer); bearClickTimer = setTimeout(() => {}, 260); });
    bear.addEventListener('dblclick', event => {
      event.preventDefault(); clearTimeout(bearClickTimer); window.DEV_MODE = !window.DEV_MODE;
      notify(window.DEV_MODE ? 'Tryb deweloperski włączony' : 'Tryb deweloperski wyłączony');
      renderQuestions();
      document.getElementById('comparison-panel')?.remove();
      if (resultsDiv?.style.display !== 'none') computeAndDisplayResults();
    });
    const host = document.querySelector('[data-site-header="quiz"] .site-header-controls');
    if (host) host.insertBefore(bear, host.lastElementChild);
    else document.body.appendChild(bear);
  }

  function profileAnswerNames(questionId, answerLabel) {
    const result = { ideologies: [], parties: [], users: [], figures: [] };
    const groups = { ideologies: politicalProfiles?.ideologies || [], parties: politicalProfiles?.parties || [], users: politicalProfiles?.users || [], figures: politicalProfiles?.figures || [] };
    const expression = new RegExp(`(?:^|;)\\s*${questionId}:\\(([^)]*)\\)`, 'i');
    for (const [kind, profiles] of Object.entries(groups)) {
      result[kind] = profiles.filter(profile => {
        const match = String(profile.exportCode || '').match(expression);
        return match && match[1].split(',').some(label => label.trim() === answerLabel);
      }).map(profile => profile.name);
    }
    return result;
  }

  function developerPanel(question) {
    const details = document.createElement('details'); details.className = 'developer-data';
    const summary = document.createElement('summary'); summary.textContent = 'Dane źródłowe'; details.appendChild(summary);
    const questionId = document.createElement('div'); questionId.className = 'developer-question-id';
    questionId.textContent = `Oryginalne ID pytania: ${question.id}`; details.appendChild(questionId);
    const content = document.createElement('div'); content.className = 'developer-data-content'; details.appendChild(content);
    // Kosztowne mapowania profili i elementy DOM są tworzone dopiero po rozwinięciu tej sekcji.
    details.addEventListener('toggle', async () => {
      if (!details.open || details.dataset.loaded || details.dataset.loading) return;
      details.dataset.loading = 'true'; content.textContent = 'Wczytywanie danych…';
      try {
        const conditions = conditionIds(question);
        const activatedIds = (dataManifest?.conditionalQuestions || [])
          .filter(item => (window.NeoDataParts?.conditionQuestionIds?.(item) || []).map(idOf).includes(idOf(question.id)))
          .map(item => idOf(item.id));
        await window.NeoDataParts?.ensureQuestions([...conditions, ...activatedIds]);
        const addRelation = (label, ids) => {
          if (!ids.length) return;
          const line = document.createElement('p'); line.className = 'developer-activation-data';
          line.textContent = `${label}: ${ids.map(id => {
            const linked = window.NeoDataParts?.getQuestion(id);
            return linked ? `[${linked.id}] ${linked.text}` : `[${id}]`;
          }).join(' | ')}`;
          content.appendChild(line);
        };
        addRelation('Aktywowane przez', conditions);
        addRelation('Aktywuje', activatedIds);
        question.answers.forEach(answer => {
          const block = document.createElement('div'); block.className = 'developer-answer-data';
          const maps = [
            ['Wartości', [...(answer.values_for || []), ...(answer.values_against || []).map(value => `− ${value}`)]]
          ];
          const profileMaps = profileAnswerNames(question.id, answer.label);
          block.innerHTML = `<strong>${answer.label}</strong> <small>(${answer.value})</small>`;
          maps.forEach(([title, values]) => { const line = document.createElement('p'); line.textContent = `${title}: ${values.length ? values.join(', ') : '—'}`; block.appendChild(line); });
          [['Użytkownicy', profileMaps.users], ['Figury', profileMaps.figures]].forEach(([title, values]) => { const line = document.createElement('p'); line.textContent = `${title}: ${values.length ? values.join(', ') : '—'}`; block.appendChild(line); });
          const people = document.createElement('div'); people.className = 'developer-profile-avatars';
          [['users', profileMaps.users], ['figures', profileMaps.figures]].forEach(([collection, names]) => names.forEach(name => {
            const profile = (politicalProfiles?.[collection] || []).find(item => item.name === name);
            if (!profile) return;
            const avatar = document.createElement('img'); avatar.className = 'developer-profile-avatar';
            avatar.src = profile.logo || 'images/ALogo.svg'; avatar.alt = name; avatar.title = name; people.appendChild(avatar);
          }));
          if (people.children.length) block.appendChild(people);
          content.appendChild(block);
        });
        details.dataset.loaded = 'true';
      } catch (error) {
        console.error(error); content.textContent = 'Nie udało się wczytać danych deweloperskich.';
      } finally { delete details.dataset.loading; }
    });
    return details;
  }

  function markSelections() {
    document.querySelectorAll('.answer-option').forEach(element => {
      element.classList.remove('selected');
      element.setAttribute('aria-pressed', 'false');
    });
    document.querySelectorAll('.question-card[data-id]').forEach(card => {
      const question = questionById(card.dataset.id);
      const answer = question && primaryAnswer(question.id);
      card.removeAttribute('data-response-polarity');
      card.style.removeProperty('--response-intensity');
      const saved = savedAnswer(question, answer);
      const value = Number(saved?.value ?? answer?.answerValue);
      if (!Number.isFinite(value) || value === 0) return;
      const maxValue = Math.max(1, ...question.answers.map(item => Math.abs(Number(item.value) || 0)));
      card.dataset.responsePolarity = value > 0 ? 'agree' : 'disagree';
      card.style.setProperty('--response-intensity', `${7 + 10 * Math.min(1, Math.abs(value) / maxValue)}%`);
    });
    userAnswers.filter(row => !row.noteOnly).forEach(row => {
      const card = document.querySelector(`.question-card[data-id="${row.questionId}"]`);
      const question = questionById(row.questionId);
      const answer = savedAnswer(question, row);
      const answerIndex = answer ? question.answers.indexOf(answer) : row.answerIndex;
      const option = row.neither
        ? card?.querySelector('.answer-neither')
        : card?.querySelector(`.answer-option[data-answer-index="${answerIndex}"]`);
      option?.classList.add('selected');
      option?.setAttribute('aria-pressed', 'true');
    });
  }

  function setAnswer(question, index, answer) {
    const isNewAnswer = !primaryAnswer(question.id);
    const note = userAnswers.find(row => idOf(row.questionId) === idOf(question.id) && typeof row.note === 'string')?.note || '';
    const card = document.querySelector(`.question-card[data-id="${idOf(question.id)}"]`);
    const listAnchor = document.body.dataset.testView === 'continuous' && card
      ? { top: card.getBoundingClientRect().top, scrollY: window.scrollY, documentTop: card.getBoundingClientRect().top + window.scrollY }
      : null;
    const rows = answerRows(question.id);
    if (window.DEV_MODE) {
      const existing = rows.find(row => row.answerIndex === index && !row.neither);
      userAnswers = userAnswers.filter(row => idOf(row.questionId) !== idOf(question.id) || row.neither || row.answerIndex !== index);
      if (!existing) userAnswers.push({ questionId: question.id, answerIndex: index, answerValue: answer.value, answerData: answer });
    } else {
      userAnswers = userAnswers.filter(row => idOf(row.questionId) !== idOf(question.id));
      userAnswers.push({ questionId: question.id, answerIndex: index, answerValue: answer.value, answerData: answer, note });
    }
    updateAfterAnswer(question.id, isNewAnswer, listAnchor);
  }

  function setNeither(question) {
    const note = primaryAnswer(question.id)?.note || '';
    autoNeitherDisabled.delete(idOf(question.id));
    if (window.DEV_MODE) {
      // W DEV Neither nie kasuje innych, równocześnie zaznaczonych odpowiedzi.
      if (!answerRows(question.id).some(row => row.neither)) userAnswers.push({ questionId: question.id, answerIndex: -1, answerValue: 0, answerData: null, neither: true, note });
    } else {
      userAnswers = userAnswers.filter(row => idOf(row.questionId) !== idOf(question.id));
      userAnswers.push({ questionId: question.id, answerIndex: -1, answerValue: 0, answerData: null, neither: true, note });
    }
    updateAfterAnswer(question.id);
  }

  function updateAfterAnswer(questionId, isNewAnswer = false, listAnchor = null) {
    const restoreListPosition = () => {
      if (!listAnchor || document.body.dataset.testView !== 'continuous') return;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const card = document.querySelector(`.question-card[data-id="${idOf(questionId)}"]`);
        const top = card?.getBoundingClientRect().top;
        const currentScroll = window.scrollY;
        const documentTop = Number.isFinite(top) ? top + currentScroll : null;
        const targetScroll = documentTop !== null && Math.abs(documentTop - listAnchor.documentTop) >= 1
          ? currentScroll + top - listAnchor.top
          : listAnchor.scrollY;
        if (Math.abs(currentScroll - targetScroll) > 0.5) window.scrollTo(0, targetScroll);
      }));
    };
    const notifyTest = () => document.dispatchEvent(new CustomEvent('neoAnswerSelected', {
      detail: { questionId, isNewAnswer }
    }));
    // Większość odpowiedzi nie jest warunkiem widoczności żadnej tezy. W takim
    // przypadku wystarczy podmienić zaznaczenie i liczniki — bez kosztownego
    // klonowania konfiguracji, zapytań sieciowych i tworzenia kart od nowa.
    const affectsConditions = window.NeoDataParts?.hasConditionalDependency?.(questionId);
    if (!affectsConditions) {
      markSelections();
      updateReviewControls();
      notifyTest();
      restoreListPosition();
      return;
    }

    const before = orderedActiveQuestions().map(question => idOf(question.id)).join(',');
    window.NeoDataParts?.refreshDynamicQuestions?.().then(() => {
      reconcileDynamicAnswers();
      const after = orderedActiveQuestions().map(question => idOf(question.id)).join(',');
      if (before !== after) renderQuestions();
      else { markSelections(); updateReviewControls(); }
      notifyTest();
      restoreListPosition();
    }).catch(error => {
      console.error(error);
      reconcileDynamicAnswers(); renderQuestions();
      notifyTest();
      restoreListPosition();
    });
  }

  function renderModernQuestions() {
    if (!config) return;
    reconcileDynamicAnswers(); questionsContainer.innerHTML = '';
    const activeQuestions = orderedActiveQuestions();
    updateReviewControls(activeQuestions);
    const visibleQuestions = window.DEV_MODE
      ? config.questions
      : activeQuestions.filter(question => !reviewFilter || answerState(question) === reviewFilter);
    const fragment = document.createDocumentFragment();
    visibleQuestions.forEach((question, position) => {
      const active = isQuestionVisible(question);
      const conditional = conditionIds(question).length > 0;
      const card = document.createElement('article'); card.className = `question-card${!active ? ' developer-inactive-question' : ''}${active && conditional ? ' activated-question' : ''}`; card.dataset.id = question.id;
      const title = document.createElement('div'); title.className = 'question-text'; title.textContent = `${window.DEV_MODE ? question.id : position + 1}. ${question.text}`; card.appendChild(title);
      const tools = document.createElement('div'); tools.className = 'question-tools-row';
      const expand = document.createElement('button'); expand.type = 'button'; expand.className = 'expand-btn'; expand.textContent = translations?.ui?.expandBtn || 'Rozwiń tezę';
      const description = document.createElement('div'); description.className = 'description'; description.textContent = question.description || translations?.ui?.noDescription || 'Brak dodatkowego opisu.';
      expand.addEventListener('click', () => { description.classList.toggle('visible'); expand.textContent = description.classList.contains('visible') ? (translations?.ui?.collapseBtn || 'Zwiń tezę') : (translations?.ui?.expandBtn || 'Rozwiń tezę'); }); tools.appendChild(expand);
      if (question.comment) { const comment = document.createElement('button'); comment.type = 'button'; comment.className = 'comment-badge'; comment.textContent = translations?.ui?.skipIfBadge || 'Pomiń jeśli'; comment.addEventListener('click', () => showPopup(question.comment)); tools.appendChild(comment); }
      card.append(tools, description);
      const answers = document.createElement('div'); answers.className = 'answers';
      question.answers.forEach((answer, index) => {
        const option = document.createElement('button'); option.type = 'button'; option.className = 'answer-option'; option.dataset.answerIndex = index; option.textContent = answer.label;
        if (Number(answer.value) > 1) option.classList.add('answer-strong-agree'); else if (Number(answer.value) > 0) option.classList.add('answer-mild-agree'); else if (Number(answer.value) < -1) option.classList.add('answer-strong-disagree'); else if (Number(answer.value) < 0) option.classList.add('answer-mild-disagree'); else option.classList.add('answer-skip');
        if (answerRows(question.id).some(row => row.answerIndex === index && !row.neither)) option.classList.add('selected');
        option.addEventListener('click', () => setAnswer(question, index, answer)); answers.appendChild(option);
      });
      const isPostponed = window.NeoTestModes?.isPostponed?.(question.id) ?? deferredQuestionIds.includes(idOf(question.id));
      const defer = document.createElement('button'); defer.type = 'button'; defer.className = 'defer-question answer-later';
      defer.dataset.questionId = String(question.id);
      defer.setAttribute('aria-pressed', String(isPostponed));
      defer.textContent = isPostponed ? '↪ Odłożone · przywróć' : '↪ Odłóż na później';
      defer.setAttribute('aria-label', `Odłóż pytanie: ${question.text}`);
      defer.addEventListener('click', () => deferQuestion(question.id));
      tools.appendChild(defer);
      if (window.DEV_MODE) {
        const neither = document.createElement('button'); neither.type = 'button'; neither.className = 'answer-option answer-neither'; neither.textContent = NEITHER;
        const neitherActive = answerRows(question.id).some(row => row.neither);
        neither.classList.toggle('selected', neitherActive);
        neither.classList.toggle('neither-disabled', autoNeitherDisabled.has(idOf(question.id)));
        neither.title = 'Trzy szybkie kliknięcia wyłączają automatyczne Neither dla tego pytania.';
        neither.addEventListener('click', () => {
          const now = Date.now(); const state = neitherClickState.get(idOf(question.id)) || { count: 0, at: 0 };
          state.count = now - state.at < 700 ? state.count + 1 : 1; state.at = now; neitherClickState.set(idOf(question.id), state);
          if (state.count >= 3) {
            autoNeitherDisabled.add(idOf(question.id)); neitherClickState.delete(idOf(question.id));
            userAnswers = userAnswers.filter(row => idOf(row.questionId) !== idOf(question.id) || !row.neither);
            renderQuestions(); return;
          }
          setNeither(question);
        }); answers.appendChild(neither);
      }
      card.appendChild(answers);
      const note = document.createElement('details'); note.className = 'note-input-container answer-note-wrap';
      note.open = document.body.dataset.testView === 'continuous';
      const noteSummary = document.createElement('summary'); noteSummary.textContent = '✏️ Uzasadnienie odpowiedzi (opcjonalne)'; note.appendChild(noteSummary);
      const noteLabel = document.createElement('label'); noteLabel.htmlFor = `answer-note-${question.id}`; noteLabel.textContent = 'Uzasadnienie odpowiedzi'; noteLabel.className = 'note-label'; note.appendChild(noteLabel);
      const input = document.createElement('textarea'); input.id = `answer-note-${question.id}`; input.className = 'answer-note note-textarea'; input.rows = 2; input.maxLength = 3000; input.placeholder = 'Wpisz swoje uzasadnienie...';
      input.value = userAnswers.find(row => idOf(row.questionId) === idOf(question.id) && typeof row.note === 'string')?.note || '';
      input.addEventListener('input', () => {
        let row = userAnswers.find(item => idOf(item.questionId) === idOf(question.id));
        if (!row) { row = { questionId: question.id, note: input.value, noteOnly: true }; userAnswers.push(row); }
        else row.note = input.value;
        window.NeoTestModes?.saveSession?.();
      });
      note.appendChild(input); card.appendChild(note);
      if (window.DEV_MODE) card.appendChild(developerPanel(question));
      fragment.appendChild(card);
    });
    questionsContainer.appendChild(fragment);
    ensureBear(); markSelections();
  }

  function answerText(question) {
    const rows = answerRows(question.id);
    if (!rows.length) return 'Brak odpowiedzi';
    // DEV może celowo zawierać Neither i zwykłą odpowiedź równocześnie.
    const labels = [
      ...(rows.some(row => row.neither) ? [NEITHER] : []),
      ...rows.filter(row => !row.neither).map(row => row.answerData?.label).filter(Boolean)
    ];
    return labels.join(', ') || 'Brak odpowiedzi';
  }

  function generateModernExport() {
    reconcileDynamicAnswers();
    const questionLines = question => {
      const lines = [`${question.id}:(${answerText(question)});`];
      const note = primaryAnswer(question.id)?.note;
      if (typeof note === 'string' && note.trim()) lines.push(`${question.id}#opis:${encodeURIComponent(note.trim())}`);
      return lines;
    };
    // Oba tryby zachowują dokładnie ten sam format odpowiedzi i uzasadnień.
    // Tryb deweloperski różni się wyłącznie brakiem nagłówka daty.
    if (window.DEV_MODE) return config.questions.flatMap(questionLines).join('\n');
    const date = getCurrentDateTime();
    const questions = [...config.questions].sort((left, right) => idOf(left.id) - idOf(right.id));
    return `Data wykonania testu: ${date}\n\n${questions.flatMap(questionLines).join('\n')}\n`;
  }

  function parseAnyExport(raw) {
    const rows = []; const text = String(raw || '');
    const notes = new Map();
    const noteExpression = /(?:^|[;\n])\s*(\d+)#(?:opis|note)\s*:\s*([^\r\n;]*)/gi;
    let noteMatch;
    while ((noteMatch = noteExpression.exec(text))) {
      try { notes.set(Number(noteMatch[1]), decodeURIComponent(noteMatch[2])); }
      catch (_) { notes.set(Number(noteMatch[1]), noteMatch[2]); }
    }
    const expression = /(?:\[id:|(?:^|[;\n])\s*)(\d+)\]?\s*:\s*\(([^)]*)\)/g; let match;
    while ((match = expression.exec(text))) {
      const question = questionById(match[1]); if (!question) continue;
      const labels = match[2].split(',').map(value => value.trim()).filter(Boolean);
      labels.forEach(label => {
        if (/^brak odpowiedzi$/i.test(label)) return;
        if (/^neither$/i.test(label)) { rows.push({ questionId: question.id, answerIndex: -1, answerValue: 0, answerData: null, neither: true, note: notes.get(Number(question.id)) || '' }); return; }
        const index = question.answers.findIndex(answer => answer.label === label || String(answer.label).toLowerCase() === label.toLowerCase());
        if (index >= 0) rows.push({ questionId: question.id, answerIndex: index, answerValue: question.answers[index].value, answerData: question.answers[index], note: notes.get(Number(question.id)) || '' });
      });
    }
    for (const [questionId, note] of notes) {
      if (!rows.some(row => idOf(row.questionId) === questionId)) rows.push({ questionId, answerIndex: -1, answerValue: 0, answerData: null, note, noteOnly: true });
    }
    return rows;
  }

  function importModernExport(raw) {
    const rows = parseAnyExport(raw); if (!rows.length) return false;
    userAnswers = rows; reconcileDynamicAnswers(); renderQuestions();
    if (resultsDiv.style.display !== 'none') computeAndDisplayResults(); else notify(`Zaimportowano ${rows.length} odpowiedzi.`);
    return true;
  }

  function appendTagsToPopup(profile) {
    const content = popup.querySelector('.popup-content');
    if (content.querySelector('.profile-popup-layout')) return;
    content.querySelector('.popup-profile-tags')?.remove();
    const tags = visibleProfileTags(profile); if (!tags.length) return;
    const list = document.createElement('div'); list.className = 'popup-profile-tags'; list.innerHTML = '<strong>Tagi</strong>';
    tags.forEach(tag => { const chip = document.createElement('span'); chip.className = 'profile-tag'; chip.textContent = tag; list.appendChild(chip); }); content.insertBefore(list, content.querySelector('#closePopup'));
  }

  const TAGS_BY_TYPE = {
    party: new Set(['Parlamentarne', 'Pozaparlamentarne']),
    ideology: new Set(['Lewicowe', 'Prawicowe', 'Centrowe', 'Liberalne', 'Konserwatywne', 'Socjalistyczne', 'Libertariańskie', 'Anarchistyczne', 'Monarchistyczne'])
  };
  function visibleProfileTags(profile) {
    const tags = Array.isArray(profile?.tags) ? profile.tags : [];
    const type = profile?.type;
    // Filtry i etykiety pozostają wyłącznie domeną partii oraz figur politycznych.
    if (type !== 'figure' && type !== 'party') return [];
    return tags.filter(tag => !TAGS_BY_TYPE.ideology.has(tag));
  }
  function profileDate(profile, keys) {
    for (const key of keys) {
      const value = profile?.[key] ?? profile?.metadata?.[key];
      if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
    }
    return '';
  }
  function inferredLifeDates(profile) {
    const birth = profileDate(profile, ['birthDate', 'born', 'birth', 'dateOfBirth']);
    const death = profileDate(profile, ['deathDate', 'died', 'death', 'dateOfDeath']);
    if (birth || death) return { birth, death };
    const match = String(profile?.description || '').match(/[([](?:ur\.\s*)?(\d{4})(?:\s*[–-]\s*(\d{4}))?/i);
    return { birth: match?.[1] || '', death: match?.[2] || '' };
  }
  function infoboxRows(profile) {
    const configured = profile?.infobox || profile?.metadata?.infobox;
    if (Array.isArray(configured)) return configured.filter(row => row && row.value !== undefined && String(row.value).trim()).map(row => ({ ...row, label: polishInfoboxLabel(row.label) }));
    if (configured && typeof configured === 'object') return Object.entries(configured).filter(([, value]) => value !== null && value !== undefined && String(value).trim()).map(([key, value]) => ({ label: polishInfoboxLabel(key), value }));
    const rows = [];
    if (profile?.type === 'figure') {
      const life = inferredLifeDates(profile);
      if (life.birth || life.death) {
        if (life.birth) rows.push({ label: 'Data urodzenia', value: life.birth });
        rows.push({ label: 'Data śmierci', value: life.death || '—' });
      }
    }
    const typeLabel = { party: 'Partia polityczna', ideology: 'Ideologia', user: 'Użytkownik', figure: 'Figura polityczna' }[profile?.type];
    if (typeLabel) rows.unshift({ label: 'Typ', value: typeLabel });
    return rows;
  }
  function polishInfoboxLabel(value) {
    const key = String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLocaleLowerCase('pl');
    const labels = { birth: 'Data urodzenia', birthdate: 'Data urodzenia', 'date of birth': 'Data urodzenia', dateofbirth: 'Data urodzenia', born: 'Data urodzenia', death: 'Data śmierci', deathdate: 'Data śmierci', 'date of death': 'Data śmierci', dateofdeath: 'Data śmierci', died: 'Data śmierci', country: 'Kraj', founded: 'Data założenia', headquarters: 'Siedziba', leader: 'Lider', ideology: 'Ideologia', status: 'Status', type: 'Typ', party: 'Partia', name: 'Nazwa', website: 'Strona internetowa' };
    return labels[key.replace(/\s/g, '')] || labels[key] || String(value || 'Informacja');
  }

  // Próbkujemy obraz lokalnie w małym canvasie. Nie zapisujemy ani nie
  // wysyłamy pikseli; wynik służy wyłącznie do ustawienia zmiennych CSS popupu.
  function applyProfileImagePalette(image, layout) {
    try {
      const side = 64;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = side;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0, side, side);
      const pixels = context.getImageData(0, 0, side, side).data;
      const colors = new Map();
      for (let index = 0; index < pixels.length; index += 16) {
        const red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2], alpha = pixels[index + 3];
        if (alpha < 160) continue;
        const maximum = Math.max(red, green, blue), minimum = Math.min(red, green, blue);
        // Białe / prawie białe tło znaku nie powinno zdominować palety.
        if (maximum > 235 && maximum - minimum < 18) continue;
        const key = `${Math.round(red / 24) * 24},${Math.round(green / 24) * 24},${Math.round(blue / 24) * 24}`;
        const saturation = maximum ? (maximum - minimum) / maximum : 0;
        colors.set(key, (colors.get(key) || 0) + 1 + saturation);
      }
      const palette = [...colors.entries()]
        .map(([key, weight]) => ({ rgb: key.split(',').map(Number), weight }))
        .sort((left, right) => right.weight - left.weight);
      if (!palette.length) return;
      const primary = palette[0].rgb;
      const secondary = (palette.find(({ rgb }) => Math.hypot(rgb[0] - primary[0], rgb[1] - primary[1], rgb[2] - primary[2]) > 55) || palette[0]).rgb;
      layout.style.setProperty('--profile-color-primary', primary.join(', '));
      layout.style.setProperty('--profile-color-secondary', secondary.join(', '));
      layout.dataset.profilePalette = 'image';
    } catch (error) {
      // Nieobsługiwany format lub obraz z innego źródła pozostawia domyślny styl.
      console.debug('Nie udało się odczytać palety obrazu profilu.', error);
    }
  }
  function showModernProfilePopup(profile) {
    if (!profile) return;
    const content = popup.querySelector('.popup-content');
    content.querySelectorAll('.popup-logo-img, .profile-popup-layout, .popup-profile-tags').forEach(node => node.remove());
    popupText.hidden = true;
    const layout = document.createElement('section'); layout.className = 'profile-popup-layout';
    layout.dataset.profileType = profile.type || 'profile';
    const main = document.createElement('div'); main.className = 'profile-popup-main';
    const hero = document.createElement('header'); hero.className = 'profile-popup-hero';
    const typeName = { party: 'Partia polityczna', ideology: 'Ideologia', user: 'Profil użytkownika', figure: 'Figura polityczna' }[profile.type] || 'Profil';
    const type = document.createElement('span'); type.className = 'profile-popup-type'; type.textContent = typeName;
    const title = document.createElement('h2'); title.textContent = profile.name;
    const lead = document.createElement('p'); lead.className = 'profile-popup-lead'; lead.textContent = 'Profil referencyjny w NeoAutystyk';
    hero.append(type, title, lead); main.appendChild(hero);
    const about = document.createElement('h3'); about.className = 'profile-popup-section-title'; about.textContent = 'O profilu'; main.appendChild(about);
    const linkedOptions = { data: politicalProfiles, onOpen: showModernProfilePopup };
    String(profile.description || 'Brak opisu.').split(/\n\s*\n/).filter(Boolean).forEach(text => { const p = document.createElement('p'); p.className = 'profile-popup-description'; window.NeoProfileContent.appendLinkedText(p, text, linkedOptions); main.appendChild(p); });
    const aside = document.createElement('aside'); aside.className = 'profile-popup-infobox';
    const visual = document.createElement('div'); visual.className = 'profile-popup-visual';
    if (profile.logo) {
      const image = document.createElement('img'); image.src = profile.logo; image.alt = profile.name; image.className = `popup-logo-img${profile.type === 'figure' ? ' figure-profile-photo' : ''}`;
      image.addEventListener('error', () => {
        const fallback = document.createElement('span'); fallback.className = 'profile-popup-monogram'; fallback.textContent = String(profile.name || '?').trim().slice(0, 1).toLocaleUpperCase('pl');
        fallback.setAttribute('aria-label', `Brak zdjęcia: ${profile.name}`); image.replaceWith(fallback);
      }, { once: true });
      image.addEventListener('load', () => applyProfileImagePalette(image, layout), { once: true });
      visual.appendChild(image);
      if (image.complete && image.naturalWidth) applyProfileImagePalette(image, layout);
    }
    else { const monogram = document.createElement('span'); monogram.className = 'profile-popup-monogram'; monogram.textContent = String(profile.name || '?').trim().slice(0, 1).toUpperCase(); visual.appendChild(monogram); }
    aside.appendChild(visual);
    const rows = infoboxRows(profile);
    if (rows.length) { const list = document.createElement('dl'); rows.forEach(row => { const dt = document.createElement('dt'); dt.textContent = row.label; const dd = document.createElement('dd'); window.NeoProfileContent.appendLinkedText(dd, row.value, linkedOptions); list.append(dt, dd); }); aside.appendChild(list); }
    const tags = visibleProfileTags(profile);
    if (tags.length) { const tagBox = document.createElement('div'); tagBox.className = 'popup-profile-tags'; const label = document.createElement('strong'); label.textContent = 'Tagi'; tagBox.appendChild(label); tags.forEach(tag => { const chip = document.createElement('span'); chip.className = 'profile-tag'; chip.textContent = tag; tagBox.appendChild(chip); }); aside.appendChild(tagBox); }
    const albumLink = document.createElement('a'); albumLink.className = 'profile-popup-album-link'; albumLink.href = `album/index.html#${encodeURIComponent(profile.id || profile.key || profile.name)}`; albumLink.target = '_blank'; albumLink.rel = 'noopener noreferrer'; albumLink.textContent = 'Przejdź do pełnego profilu ↗'; main.appendChild(albumLink);
    layout.append(main, aside); content.insertBefore(layout, popupText); content.scrollTop = 0; popup.scrollTop = 0; popup.classList.remove('hidden');
  }
  window.showModernProfilePopup = showModernProfilePopup;
  // Zachowujemy publiczne API starszych handlerów, ale każdy profil korzysta
  // teraz z tego samego, modułowego szablonu popupu.
  showPartyPopup = (name, description) => showModernProfilePopup(getProfileByName(name, 'party') || { name, description, type: 'party', logo: getPartyLogoUrl(name) });
  showIdeologyPopup = (name, description) => showModernProfilePopup(getProfileByName(name, 'ideology') || { name, description, type: 'ideology', logo: getIdeologyLogoUrl(name) });

  function bindRankingPopups() {
    document.querySelectorAll('.ranking-item[data-profile-name]').forEach(row => {
      row.querySelector('.profile-tags')?.remove();
      if (row.dataset.modernPopup) return; row.dataset.modernPopup = 'true';
      row.addEventListener('click', () => setTimeout(() => {
        const name = row.dataset.profileName; const profile = [...(politicalProfiles?.parties || []), ...(politicalProfiles?.ideologies || []), ...(politicalProfiles?.users || []), ...(politicalProfiles?.figures || [])].find(item => item.name === name || item.key === name || item.id === name);
        appendTagsToPopup(profile);
      }), 0);
    });
  }

  const originalResults = window.computeAndDisplayResults || computeAndDisplayResults;
  window.computeAndDisplayResults = function () { reconcileDynamicAnswers(); originalResults(); bindRankingPopups(); };
  computeAndDisplayResults = window.computeAndDisplayResults;
  window.renderQuestions = renderModernQuestions; renderQuestions = renderModernQuestions;
  window.generateExportCode = generateModernExport; generateExportCode = generateModernExport;
  // Import pozostaje obsługiwany przez modern-profile-engine.js. Ten mechanizm
  // tymczasowo ładuje komplet pytań z wszystkich części testu, zanim odtworzy
  // odpowiedzi; lokalny importer działał jedynie na aktualnie aktywnej części.

  // Compact, grouped tag filters: existing checkbox logic is retained, only presentation changes.
  function compactFilters() {
    document.querySelectorAll('.tag-filters[data-ready="true"]').forEach(container => {
      if (container.dataset.compact) return; container.dataset.compact = 'true';
      const groups = [...container.querySelectorAll('.tag-filter-group')]; if (!groups.length) return;
      const title = container.querySelector('.tag-filter-title'); if (title) title.textContent = 'Filtry nakładek';
      groups.forEach(group => { const fold = document.createElement('details'); fold.className = 'compact-filter-group'; const summary = document.createElement('summary'); summary.textContent = group.querySelector('strong')?.textContent || 'Filtr'; fold.appendChild(summary); [...group.querySelectorAll('.tag-chip')].forEach(chip => fold.appendChild(chip)); group.replaceWith(fold); });
    });
  }
  const filterObserver = new MutationObserver(compactFilters); filterObserver.observe(document.body, { childList: true, subtree: true });
  setInterval(compactFilters, 500);

  const originalCompare = window.compareAnswersToReferenceProfile || compareAnswersToReferenceProfile;
  window.compareAnswersToReferenceProfile = function (answers, profile) {
    const result = originalCompare(answers, profile);
    const neitherRows = (answers || []).filter(row => row.neither);
    if (!neitherRows.length || !config) return result;
    const source = String(profile?.exportCode || ''); let adjustment = 0;
    neitherRows.forEach(row => { const question = questionById(row.questionId); const match = source.match(new RegExp(`(?:^|;)\\s*${question?.id}:\\(([^)]*)\\)`, 'i')); if (match && !/pomiń|skip|brak odpowiedzi/i.test(match[1])) adjustment -= 1; });
    const percent = Math.max(0, Math.min(100, result.percent + adjustment * 100 / Math.max(1, config.questions.length)));
    return { ...result, score: result.score + adjustment, percent };
  };
  compareAnswersToReferenceProfile = window.compareAnswersToReferenceProfile;

  /* Porównywarka wyników i importowane profile. */
  const importedComparisons = JSON.parse(localStorage.getItem('neoAutystykComparisonProfiles') || '[]');
  let comparisonLimit = 50;
  const comparisonEscape = value => String(value || '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  const allComparisonProfiles = () => [
    ...(politicalProfiles?.ideologies || []).map(profile => ({ ...profile, type: 'ideology' })),
    ...(politicalProfiles?.parties || []).map(profile => ({ ...profile, type: 'party' })),
    ...(politicalProfiles?.users || []).map(profile => ({ ...profile, type: 'user' })),
    ...(politicalProfiles?.figures || []).map(profile => ({ ...profile, type: 'figure' })),
    ...importedComparisons.map(profile => ({ ...profile, type: 'friend' }))
  ];
  // Panel porównawczy był źródłem zawieszania wyników: dla każdego widocznego
  // pytania ponownie parsował eksport każdego profilu. Profile są stałe, więc
  // przechowujemy zarówno sparsowane odpowiedzi, jak i indeks po pytaniu.
  const profileRowsCache = new Map();
  const profileAnswerIndexCache = new Map();
  const profileCacheKey = profile => String(profile?.exportCode || '') || `answers:${profile?.name || ''}`;
  const profileRows = profile => {
    if (Array.isArray(profile?.answers)) return profile.answers;
    const key = profileCacheKey(profile);
    if (!profileRowsCache.has(key)) profileRowsCache.set(key, parseAnyExport(profile?.exportCode || ''));
    return profileRowsCache.get(key);
  };
  const profileHasAnswer = (profile, questionId, label) => {
    const key = profileCacheKey(profile);
    if (!profileAnswerIndexCache.has(key)) {
      const index = new Map();
      profileRows(profile).forEach(row => {
        const id = idOf(row.questionId);
        if (!index.has(id)) index.set(id, new Set());
        index.get(id).add(rowLabel(row));
      });
      profileAnswerIndexCache.set(key, index);
    }
    return profileAnswerIndexCache.get(key).get(idOf(questionId))?.has(label) || false;
  };
  const rowLabel = row => row?.neither ? NEITHER : row?.answerData?.label || 'Brak odpowiedzi';
  const profileLogo = profile => profile.logo || profile.avatar || 'images/ALogo.svg';

  function saveComparisonProfiles() { localStorage.setItem('neoAutystykComparisonProfiles', JSON.stringify(importedComparisons)); }
  function selectedComparisonProfile() { return allComparisonProfiles().find(profile => profile.type === document.getElementById('comparison-profile')?.selectedOptions?.[0]?.dataset.type && profile.name === document.getElementById('comparison-profile')?.value) || null; }
  function answerFor(rows, id) { return rows.find(row => idOf(row.questionId) === idOf(id) && !row.noteOnly) || null; }
  function similarity(first, second) {
    if (!first || !second || first.neither || second.neither || !first.answerData || !second.answerData) return null;
    const distance = Math.abs(Number(first.answerValue) - Number(second.answerValue));
    return distance === 0 ? 100 : distance <= 1 ? 67 : distance <= 2 ? 17 : 0;
  }
  function questionMatchesValue(question, value) {
    if (!value) return true;
    const mine = answerFor(userAnswers, question.id);
    return Boolean(mine?.answerData && ([...(mine.answerData.values_for || []), ...(mine.answerData.values_against || [])].includes(value)));
  }
  function profilePopup(profile) { showModernProfilePopup(profile); }
  function profileAnswerGroups(question, answer) {
    const groups = [['Ideologie', 'ideology'], ['Partie', 'party'], ['Użytkownicy', 'user'], ['Figury', 'figure']];
    const profiles = allComparisonProfiles().filter(profile => profile.type !== 'friend');
    return groups.map(([label, type]) => {
      const matches = profiles.filter(profile => profile.type === type && profileHasAnswer(profile, question.id, answer.label));
      if (!matches.length) return '';
      const logos = matches.map(profile => `<button type="button" class="comparison-profile-logo" data-profile-type="${type}" data-profile-name="${comparisonEscape(profile.name)}" title="${comparisonEscape(profile.name)}"><img src="${comparisonEscape(profileLogo(profile))}" alt="${comparisonEscape(profile.name)}"></button>`).join('');
      return `<details class="comparison-source-group"><summary>${label} (${matches.length})</summary><div>${logos}</div></details>`;
    }).join('');
  }
  function comparisonQuestion(question, index, profile, mode) {
    const mine = answerFor(userAnswers, question.id); const theirs = answerFor(profileRows(profile), question.id); const sim = similarity(mine, theirs);
    const answers = question.answers.map(answer => `<div class="comparison-scale${rowLabel(mine) === answer.label ? ' comparison-mine' : ''}${rowLabel(theirs) === answer.label ? ' comparison-theirs' : ''}"><span>${comparisonEscape(answer.label)}</span>${mode === 'catalogue' ? `<div class="comparison-source-groups">${profileAnswerGroups(question, answer)}</div>` : ''}</div>`).join('');
    const state = sim === null ? 'brak danych' : sim === 100 ? 'zgodne' : sim >= 50 ? 'częściowo zgodne' : 'niezgodne';
    const notes = (mine?.note || theirs?.note) ? `<div class="comparison-notes">${mine?.note ? `<p><strong>Uzasadnienie swojej odpowiedzi:</strong> ${comparisonEscape(mine.note)}</p>` : ''}${theirs?.note ? `<p><strong>Uzasadnienie odpowiedzi ${comparisonEscape(profile.name)}:</strong> ${comparisonEscape(theirs.note)}</p>` : ''}</div>` : '';
    return `<details class="comparison-question" data-state="${state}" data-value-match="${questionMatchesValue(question, document.getElementById('comparison-value-filter')?.value) ? 'yes' : 'no'}"><summary>${index + 1}. ${comparisonEscape(question.text)}</summary><div class="comparison-question-body"><p class="comparison-full-question">${comparisonEscape(question.text)}</p>${mode === 'friend' ? `<div class="comparison-answer-pair"><span><strong>Ty:</strong> ${comparisonEscape(rowLabel(mine))}</span><span><strong>${comparisonEscape(profile.name)}:</strong> ${comparisonEscape(rowLabel(theirs))}</span><b class="comparison-state ${state.replaceAll(' ', '-')}">${state}</b></div>` : `<p><strong>${comparisonEscape(profile.name)}:</strong> ${comparisonEscape(rowLabel(theirs))}</p>`}<div class="comparison-scale-list">${answers}</div>${notes}</div></details>`;
  }
  function renderComparison() {
    const panel = document.getElementById('comparison-panel'); if (!panel || !config) return;
    const tab = panel.querySelector('input[name="comparison-tab"]:checked')?.value || 'catalogue';
    const select = document.getElementById('comparison-profile'); const profile = selectedComparisonProfile();
    const filter = document.getElementById('comparison-difference-filter')?.value || 'all';
    const value = document.getElementById('comparison-value-filter')?.value || '';
    const source = tab === 'friend' ? allComparisonProfiles().filter(item => item.type === 'friend') : allComparisonProfiles().filter(item => item.type !== 'friend');
    if (select) {
      const current = profile?.name || ''; select.innerHTML = '';
      source.forEach(item => { const option = document.createElement('option'); option.value = item.name; option.dataset.type = item.type; option.textContent = `${item.type === 'friend' ? 'Znajomy' : item.type}: ${item.name}`; select.appendChild(option); });
      if ([...select.options].some(option => option.value === current)) select.value = current;
    }
    const chosen = selectedComparisonProfile(); const body = panel.querySelector('.comparison-results');
    if (!chosen) { body.innerHTML = `<p class="muted-small">${tab === 'friend' ? 'Dodaj kod znajomego, aby rozpocząć porównanie.' : 'Brak dostępnych profili.'}</p>`; return; }
    const theirs = profileRows(chosen); const rows = config.questions.filter(question => questionMatchesValue(question, window.DEV_MODE ? value : '')).filter(question => {
      if (tab !== 'friend' || filter === 'all') return true; const state = similarity(answerFor(userAnswers, question.id), answerFor(theirs, question.id)); return filter === 'same' ? state === 100 : state !== null && state < 100;
    });
    const average = tab === 'friend' ? Math.round(rows.map(question => similarity(answerFor(userAnswers, question.id), answerFor(theirs, question.id))).filter(Number.isFinite).reduce((sum, item, _, array) => sum + item / array.length, 0)) : null;
    body.innerHTML = `${tab === 'friend' ? `<div class="comparison-summary"><strong>${average || 0}% zgodności z ${comparisonEscape(chosen.name)}</strong><span><i style="width:${average || 0}%"></i></span></div>` : ''}<div class="comparison-list">${rows.slice(0, comparisonLimit).map((question, index) => comparisonQuestion(question, index, chosen, tab)).join('') || '<p class="muted-small">Brak pytań dla wybranego filtra.</p>'}</div>`;
    let actions = panel.querySelector('.comparison-actions');
    if (!actions) { actions = document.createElement('div'); actions.className = 'comparison-actions'; body.after(actions); }
    panel.querySelectorAll('[data-comparison-limit], [data-comparison-expand]').forEach(button => actions.appendChild(button));
    body.querySelectorAll('.comparison-profile-logo').forEach(button => button.addEventListener('click', () => profilePopup(allComparisonProfiles().find(item => item.type === button.dataset.profileType && item.name === button.dataset.profileName))));
  }
  function ensureComparisonPanel() {
    // Szczegóły porównania są celowo w osobnej karcie (comparison.html), aby
    // strona wyników pozostała szybka i czytelna na telefonach.
    return;
    if (document.getElementById('comparison-panel') || !resultsDiv) return;
    const panel = document.createElement('section'); panel.id = 'comparison-panel'; panel.className = 'comparison-panel';
    const values = [...new Set(config?.questions?.flatMap(question => question.answers.flatMap(answer => [...(answer.values_for || []), ...(answer.values_against || [])])) || [])].sort();
    panel.innerHTML = `<h3>Porównywarka</h3><div class="comparison-tabs"><label><input type="radio" name="comparison-tab" value="catalogue" checked> Porównaj z...</label><label><input type="radio" name="comparison-tab" value="friend"> Ze znajomym</label></div><div class="comparison-import"><input id="comparison-friend-name" maxlength="40" placeholder="Nazwa wyniku / znajomego"><textarea id="comparison-friend-code" rows="2" placeholder="Wklej kod importowy znajomego lub starego wyniku"></textarea><button id="comparison-add-friend" type="button">Dodaj wynik</button></div><div class="comparison-controls"><select id="comparison-profile"></select><select id="comparison-difference-filter"><option value="all">Wszystkie pytania</option><option value="same">Tylko zgodne</option><option value="different">Tylko różne</option></select>${window.DEV_MODE ? `<select id="comparison-value-filter"><option value="">Wszystkie wartości</option>${values.map(value => `<option>${comparisonEscape(value)}</option>`).join('')}</select>` : ''}<button type="button" data-comparison-limit="more">+50 pytań</button><button type="button" data-comparison-limit="all">Pokaż wszystko</button><button type="button" data-comparison-expand="all">Rozwiń wszystkie</button></div><div class="comparison-results"></div>`;
    resultsDiv.appendChild(panel);
    panel.addEventListener('change', renderComparison);
    const loadComparison = document.createElement('button');
    loadComparison.type = 'button'; loadComparison.id = 'comparison-load'; loadComparison.textContent = 'Wczytaj porównanie';
    loadComparison.addEventListener('click', renderComparison);
    panel.querySelector('.comparison-controls')?.prepend(loadComparison);
    panel.querySelector('.comparison-results').innerHTML = '<p class="muted-small">Porównywarka zostanie obliczona na żądanie.</p>';
    panel.querySelector('#comparison-add-friend').addEventListener('click', () => {
      const raw = panel.querySelector('#comparison-friend-code').value.trim(); const answers = parseAnyExport(raw); if (!answers.length) { showPopup('Nie znaleziono prawidłowych odpowiedzi w kodzie.'); return; }
      const name = panel.querySelector('#comparison-friend-name').value.trim() || `Znajomy ${importedComparisons.length + 1}`;
      importedComparisons.push({ name, answers, description: 'Wynik dodany do porównywarki.', logo: 'images/ALogo.svg' }); saveComparisonProfiles(); panel.querySelector('#comparison-friend-code').value = ''; panel.querySelector('#comparison-friend-name').value = ''; comparisonLimit = 50; renderComparison(); refreshComparisonOverlays();
    });
    panel.querySelectorAll('[data-comparison-limit]').forEach(button => button.addEventListener('click', () => { comparisonLimit = button.dataset.comparisonLimit === 'all' ? Infinity : comparisonLimit + 50; renderComparison(); }));
    panel.querySelector('[data-comparison-expand]').addEventListener('click', event => { const details = panel.querySelectorAll('.comparison-question'); const open = event.currentTarget.dataset.comparisonExpand === 'all'; details.forEach(item => item.open = open); event.currentTarget.dataset.comparisonExpand = open ? 'none' : 'all'; event.currentTarget.textContent = open ? 'Zwiń wszystkie' : 'Rozwiń wszystkie'; });
  }
  function refreshComparisonOverlays(compassOverride) {
    const compass = compassOverride || window.compassInstance || window.modalCompassInstance; if (!compass?.addOverlay) return;
    importedComparisons.forEach(profile => { const scores = computeScoresForAnswers(profile.answers.filter(row => row.answerData), currentScoringMode); const coords = computeCoordinatesFromValues(buildUserValuesMap(scores.pairResults), currentCompassMode, currentCreativeConfig); compass.addOverlay(profile.logo, coords.x, coords.y, 'user', profile.name, profile.description); });
  }
  const baseOverlaysWithComparisons = window.loadOverlays || loadOverlays;
  window.loadOverlays = async function (...args) { const result = await baseOverlaysWithComparisons(...args); refreshComparisonOverlays(args[2]); return result; };
  loadOverlays = window.loadOverlays;
  const baseResultsWithComparison = computeAndDisplayResults;
  window.computeAndDisplayResults = function () {
    baseResultsWithComparison();
    ensureComparisonPanel();
    // Szczegółowa porównywarka jest narzędziem pomocniczym. Jej analiza może
    // obejmować wiele profili, więc uruchamiamy ją dopiero po zmianie wyboru
    // w panelu zamiast blokować główne wyniki po kliknięciu „Pokaż wyniki”.
    refreshComparisonOverlays();
  };
  computeAndDisplayResults = window.computeAndDisplayResults;

  const baseSetupSimulationWithFigures = window.setupSimulation || setupSimulation;
  window.setupSimulation = function () { baseSetupSimulationWithFigures(); const select = document.getElementById('simulateSelect'); if (!select || !politicalProfiles?.figures?.length || select.querySelector('optgroup[data-figures]')) return; const group = document.createElement('optgroup'); group.label = 'Figury polityczne'; group.dataset.figures = 'true'; politicalProfiles.figures.forEach(profile => { const option = document.createElement('option'); option.value = `figure:${profile.name}`; option.textContent = profile.name; group.appendChild(option); }); select.appendChild(group); };
  setupSimulation = window.setupSimulation;
  const baseSimulateWithFigures = window.simulateAnswers || simulateAnswers;
  window.simulateAnswers = function (selected) { if (String(selected).startsWith('figure:')) { const name = String(selected).slice(7); const figure = (politicalProfiles?.figures || []).find(profile => profile.name === name); const rows = figure && profileRows(figure).filter(row => row.answerData); if (rows?.length) { simulatedEntity = { type: 'figure', name }; userAnswers = rows; renderQuestions(); computeAndDisplayResults(); return; } } baseSimulateWithFigures(selected); };
  simulateAnswers = window.simulateAnswers;

  document.addEventListener('DOMContentLoaded', () => { ensureBear(); });
})();
