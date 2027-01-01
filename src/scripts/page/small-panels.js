/**
 * What nobody sees until it is opened: the chord loop's voicing and pool
 * editors, the Hidden view, the sheet of keys, the questions asked before an
 * edited voice is left or reset, and the file of everything saved. A part of the generator page
 * (src/pages/index.astro), fetched after the page is usable; `page` is what
 * the page lends it.
 */
const INVERSION_LABELS = ['Root position', '1st inversion', '2nd inversion'];
const COLOUR_LABELS = [[-1, 'narrower'], [0, 'as the piece'], [1, 'wider']];

export function createSmallPanels(page) {
  const {
    APP_VERSION, asHeading, buildCopy, clamp, commitHookRule, commitHookVoicing, commitSlots,
    confirmBackToFactory, deepMerge, describe, describeChange, dropMyGenre, dropMyVoice, editableVoicing,
    ensureHookRule, genreBySlug, genrePatchFor, hiddenItems, isPlainObject, isUserGenreSlug, keepers, keptChange,
    liveHookVoicing, mergeKept, normalisedPatch, persistable, persistKey, persistSettings, prefs,
    progressionSeedSlots, readCopy, refreshHookRule, rememberFocus, resetVoiceToFactory, resolveTrackPatch,
    saveAsMyVoice, sayDeleted, sayKeep, sayUnderDials, shortcutSlots, slotToNumeral, syncAfterHiddenChange,
    syncMyVoicesEverywhere, unplayableVoices, userVoiceById, visitOnlyNote, voiceBasePatch, voiceLabel,
    voicingWords,
  } = page;

  /** The Now editor: per chord an inversion and a colour, plus the two shortcuts. */
  function renderHookVoicingEditor(hookVoicingEditor) {
    hookVoicingEditor.replaceChildren();
    const voicing = editableVoicing();
    const numerals = progressionSeedSlots();
    const list = document.createElement('div');
    list.className = 'hook-voicing-slots';
    voicing.forEach((slot, i) => {
      const cell = document.createElement('div');
      cell.className = 'hook-voicing-slot';
      const name = document.createElement('span');
      name.className = 'hook-voicing-name';
      name.textContent = numerals && numerals[i] ? slotToNumeral(numerals[i]) : `Chord ${i + 1}`;
      const inv = document.createElement('select');
      inv.className = 'genre-select';
      inv.id = `hook-voicing-inv-${i}`;
      inv.setAttribute('aria-label', `${name.textContent}: inversion`);
      INVERSION_LABELS.forEach((label, value) => {
        const option = document.createElement('option');
        option.value = String(value);
        option.textContent = label;
        inv.append(option);
      });
      inv.value = String(slot.inversion);
      inv.addEventListener('change', () => {
        const next = editableVoicing();
        next[i].inversion = clamp(Number(inv.value) || 0, 0, 2);
        commitHookVoicing(next);
      });
      describe(inv, 'Which note of this chord is lowest: root position, or the chord turned over once or twice. The notes are the same; the shape is not.');
      const ext = document.createElement('select');
      ext.className = 'genre-select';
      ext.id = `hook-voicing-ext-${i}`;
      ext.setAttribute('aria-label', `${name.textContent}: colour`);
      for (const [value, label] of COLOUR_LABELS) {
        const option = document.createElement('option');
        option.value = String(value);
        option.textContent = label;
        ext.append(option);
      }
      ext.value = String(slot.extension);
      ext.addEventListener('change', () => {
        const next = editableVoicing();
        next[i].extension = clamp(Number(ext.value) || 0, -1, 1);
        page.settings.harmony.voicing = next;
        // A typed loop names its colour in the numeral too: keep the two in
        // step, so the chip and the text field say what is played.
        const own = progressionSeedSlots();
        if (own && own[i]) {
          own[i] = { ...own[i], extension: next[i].extension };
          commitSlots(own);
          refreshHookRule();
          return;
        }
        commitHookVoicing(next);
      });
      describe(ext, 'How wide this chord is next to the rest of the piece: one step narrower, as Complexity plays it, or one step wider (a 7th becomes a 9th).');
      cell.append(name, inv, ext);
      list.append(cell);
    });
    const tools = document.createElement('div');
    tools.className = 'hook-voicing-tools';
    const take = document.createElement('button');
    take.type = 'button';
    take.className = 'secondary-button';
    take.id = 'hook-voicing-take';
    take.textContent = 'Keep what is playing';
    take.addEventListener('click', () => {
      const live = liveHookVoicing();
      if (live) commitHookVoicing(live);
    });
    describe(take, 'Write the voicing the loop is sounding right now into Now, so it stays. Press Play first: before then nothing is sounding.');
    const own = document.createElement('button');
    own.type = 'button';
    own.className = 'secondary-button';
    own.id = 'hook-voicing-clear';
    own.textContent = 'The loop\u2019s own';
    own.disabled = !Array.isArray(page.settings.harmony.voicing);
    own.addEventListener('click', () => commitHookVoicing(null));
    describe(own, 'Hand the voicing back: every chord in root position at the colour the loop names, as it was before you set one.');
    tools.append(take, own);
    hookVoicingEditor.append(list, tools);
  }

  /** The Pool editor: alternative voicings, weighted or in turn. */
  function renderHookPoolEditor(hookPoolEditor) {
    hookPoolEditor.replaceChildren();
    const rule = isPlainObject(page.settings.harmony.hookRule) ? page.settings.harmony.hookRule : null;
    const pool = rule && Array.isArray(rule.pool) ? rule.pool : [];
    const order = rule && rule.order === 'turn' ? 'turn' : 'weight';
    const list = document.createElement('ol');
    list.className = 'hook-pool-list';
    pool.forEach((entry, i) => {
      const row = document.createElement('li');
      row.className = 'hook-pool-row';
      const words = document.createElement('span');
      words.className = 'hook-pool-words';
      words.textContent = voicingWords(entry.voicing);
      row.append(words);
      if (order === 'weight') {
        const weight = document.createElement('input');
        weight.type = 'number';
        weight.min = '1';
        weight.max = '100';
        weight.step = '1';
        weight.value = String(Math.round(entry.weight || 1));
        weight.className = 'hook-pool-weight';
        weight.setAttribute('aria-label', `Pool voicing ${i + 1}: weight`);
        weight.addEventListener('change', () => {
          ensureHookRule().pool[i].weight = clamp(Number(weight.value) || 1, 1, 100);
          commitHookRule();
        });
        row.append(weight);
      }
      const move = (delta, text, label) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary-button hook-pool-move';
        button.textContent = text;
        button.setAttribute('aria-label', label);
        const to = i + delta;
        button.disabled = to < 0 || to >= pool.length;
        button.addEventListener('click', () => {
          const list2 = ensureHookRule().pool;
          [list2[i], list2[to]] = [list2[to], list2[i]];
          commitHookRule();
        });
        row.append(button);
      };
      move(-1, '\u25B2', `Move pool voicing ${i + 1} up`);
      move(1, '\u25BC', `Move pool voicing ${i + 1} down`);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary-button hook-pool-remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove pool voicing ${i + 1}`);
      remove.addEventListener('click', () => {
        ensureHookRule().pool.splice(i, 1);
        commitHookRule();
      });
      row.append(remove);
      list.append(row);
    });
    if (!pool.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'Empty: when the loop moves it moves its own way \u2014 a shape it kept comes back, or one chord changes.';
      hookPoolEditor.append(empty);
    } else {
      hookPoolEditor.append(list);
    }
    const tools = document.createElement('div');
    tools.className = 'hook-voicing-tools';
    const addLive = document.createElement('button');
    addLive.type = 'button';
    addLive.className = 'secondary-button';
    addLive.id = 'hook-pool-add-live';
    addLive.textContent = 'Add what is playing';
    addLive.disabled = pool.length >= 16;
    addLive.addEventListener('click', () => {
      const live = liveHookVoicing();
      if (!live) return;
      ensureHookRule().pool.push({ voicing: live, weight: 1 });
      commitHookRule();
    });
    describe(addLive, 'Add the voicing the loop is sounding right now to the pool. Press Play first.');
    const addNow = document.createElement('button');
    addNow.type = 'button';
    addNow.className = 'secondary-button';
    addNow.id = 'hook-pool-add-now';
    addNow.textContent = 'Add the Now';
    addNow.disabled = pool.length >= 16;
    addNow.addEventListener('click', () => {
      ensureHookRule().pool.push({ voicing: editableVoicing(), weight: 1 });
      commitHookRule();
    });
    describe(addNow, 'Add the voicing in Now to the pool, so a move can come back to it.');
    const orderSelect = document.createElement('select');
    orderSelect.className = 'genre-select';
    orderSelect.id = 'hook-pool-order';
    orderSelect.setAttribute('aria-label', 'Chord voicing pool: order');
    for (const [value, label] of [['weight', 'by weight'], ['turn', 'in turn']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      orderSelect.append(option);
    }
    orderSelect.value = order;
    orderSelect.addEventListener('change', () => {
      ensureHookRule().order = orderSelect.value === 'turn' ? 'turn' : 'weight';
      commitHookRule();
    });
    describe(orderSelect, 'By weight draws a voicing at random, the heavier the likelier. In turn plays them in this order, one per move.');
    tools.append(addLive, addNow, orderSelect);
    hookPoolEditor.append(tools);
  }

  let hiddenViewReturn = null;
  function closeHiddenView() {
    const panel = document.getElementById('hidden-view');
    if (!panel) return;
    panel.remove();
    const back = hiddenViewReturn;
    hiddenViewReturn = null;
    if (back && back.isConnected && typeof back.focus === 'function') back.focus();
  }

  /**
   * The view itself, in the factory-confirm dialog's shape: what this
   * picker hides, each with a tick-box; Unhide puts the ticked back; Delete
   * appears only when the list holds something of the person's own, and
   * is live only while every ticked item is theirs — a stock preset can be
   * hidden, never deleted.
   */
  function openHiddenView(scope) {
    document.getElementById('hidden-view')?.remove();
    hiddenViewReturn = scope.kind === 'genre'
      ? document.getElementById('genre-select')
      : document.getElementById(`track-voice-${scope.track}`);
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor hidden-view';
    panel.id = 'hidden-view';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'hidden-view-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'hidden-view-title';
    title.textContent = scope.kind === 'genre'
      ? 'Hidden genres'
      : `Hidden voices — ${page.TRACK_LABELS[scope.track] || scope.track}`;
    const lead = document.createElement('p');
    lead.className = 'hint';
    lead.textContent = scope.kind === 'genre'
      ? 'Kept out of the genre list, the opening draw and the [ ] and number keys. A link or saved setup that names one still plays it.'
      : 'Kept out of this voice picker, on every track that plays these voices. Anything already using one still plays it, links included.';
    const list = document.createElement('div');
    list.className = 'genre-fav-list hidden-view-list';
    const actions = document.createElement('div');
    actions.className = 'genre-fav-actions';
    const unhide = document.createElement('button');
    unhide.type = 'button';
    unhide.className = 'secondary-button hidden-view-unhide';
    unhide.textContent = 'Unhide';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'secondary-button hidden-view-delete';
    del.textContent = 'Delete';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'secondary-button hidden-view-close';
    close.textContent = 'Close';
    actions.append(unhide, del, close);

    const ticked = () => [...list.querySelectorAll('input[type="checkbox"]')].filter((box) => box.checked);
    const syncActions = () => {
      const picked = ticked();
      unhide.disabled = !picked.length;
      const ownOnly = picked.length > 0 && picked.every((box) => box.dataset.own === 'true');
      del.disabled = !ownOnly;
      del.title = ownOnly
        ? 'Deletes the ticked ones for good. They are yours, so nothing else is lost.'
        : `Delete is for your own — tick only those. A stock ${scope.kind === 'genre' ? 'genre' : 'preset'} can be hidden, never deleted.`;
    };
    const render = () => {
      const items = hiddenItems(scope);
      if (!items.length) {
        closeHiddenView();
        return false;
      }
      list.replaceChildren();
      for (const item of items) {
        const row = document.createElement('label');
        row.className = 'genre-fav-item';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.value = item.key;
        box.dataset.own = String(item.own);
        box.addEventListener('change', syncActions);
        const name = document.createElement('span');
        // His words for the two kinds, as the picker's headings use them.
        name.textContent = `${item.name} · ${item.own ? 'User' : 'Stock'}`;
        row.append(box, name);
        list.append(row);
      }
      del.hidden = !items.some((item) => item.own);
      syncActions();
      return true;
    };
    unhide.addEventListener('click', () => {
      const keys = new Set(ticked().map((box) => box.value));
      if (!keys.size) return;
      if (scope.kind === 'genre') page.hiddenPrefs.genres = page.hiddenPrefs.genres.filter((key) => !keys.has(key));
      else page.hiddenPrefs.voices = page.hiddenPrefs.voices.filter((key) => !keys.has(key));
      syncAfterHiddenChange(scope);
      if (render()) list.querySelector('input')?.focus();
    });
    del.addEventListener('click', () => {
      const picked = ticked();
      if (!picked.length || !picked.every((box) => box.dataset.own === 'true')) return;
      const undo = keptChange(() => {
        for (const box of picked) {
          if (scope.kind === 'genre') {
            const genre = genreBySlug(box.value);
            if (genre && isUserGenreSlug(genre.slug)) dropMyGenre(genre);
          } else if (userVoiceById(box.value)) dropMyVoice(box.value);
        }
      });
      syncAfterHiddenChange(scope);
      sayDeleted(picked.length === 1 ? 'Deleted.' : `Deleted ${picked.length}.`, undo);
      if (render()) list.querySelector('input')?.focus();
    });
    close.addEventListener('click', closeHiddenView);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeHiddenView();
      }
    });
    panel.append(title, lead, list, actions);
    document.body.append(panel);
    if (!render()) return;
    (list.querySelector('input') || close).focus();
  }

  let shortcutReturnFocus = null;
  function closeShortcutSheet() {
    const sheet = document.getElementById('shortcut-sheet');
    if (!sheet) return;
    sheet.remove();
    const back = shortcutReturnFocus;
    shortcutReturnFocus = null;
    if (back && back.isConnected && typeof back.focus === 'function') back.focus();
  }
  /** The sheet: the factory-confirm dialog's shape, built on demand. */
  function openShortcutSheet() {
    if (document.getElementById('shortcut-sheet')) return;
    shortcutReturnFocus = document.activeElement;
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor shortcut-sheet';
    panel.id = 'shortcut-sheet';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'shortcut-sheet-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'shortcut-sheet-title';
    title.textContent = 'Keyboard shortcuts';
    const list = document.createElement('dl');
    list.className = 'shortcut-list';
    const row = (keys, what) => {
      const dt = document.createElement('dt');
      dt.textContent = keys;
      const dd = document.createElement('dd');
      dd.textContent = what;
      list.append(dt, dd);
    };
    shortcutSlots().forEach((slot, i) => {
      row(String(i + 1), `${slot.name}${slot.kind === 'genre' ? ' ☆' : ''}`);
    });
    row('[  ]', 'Previous / next genre, or preset');
    row('S  A', 'Simple / Advanced tab');
    row('⌘Z  ⇧⌘Z', 'Undo / redo anything');
    row('↑  ↓', 'A focused dial up or down one step of its readout (1 bpm on Tempo); Page Up/Down ten');
    row('Backspace', 'A focused dial back to its default (Tempo, Swing, Reverb tail: the genre\u2019s or preset\u2019s own)');
    row('P', 'Pin a focused dial to Simple, or unpin it');
    row('?', 'This sheet');
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'Star genres with the ☆ beside the genre picker and they take the first numbers. ' +
      'The keys rest while Musical typing is on, because there they play notes.';
    const actions = document.createElement('div');
    actions.className = 'genre-fav-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'secondary-button shortcut-sheet-close';
    done.textContent = 'Close';
    done.addEventListener('click', closeShortcutSheet);
    actions.append(done);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' || event.key === '?') {
        event.preventDefault();
        closeShortcutSheet();
      }
    });
    panel.append(title, list, note, actions);
    document.body.append(panel);
    done.focus();
  }

  /** The question confirmBackToFactory (index.astro) asks. */
  function confirmFactory(what, changes, run, verb) {
    document.getElementById('factory-confirm')?.remove();
    // Opened from the leave-guard, a Go that settles the row removes the
    // button that opened it: the guard's own next control is the relative.
    const focusBack = rememberFocus(() => document.querySelector('#leave-guard button'), '#genre-select');
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor factory-confirm';
    panel.id = 'factory-confirm';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'factory-confirm-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'factory-confirm-title';
    title.textContent = `${verb} — ${what}`;
    const lead = document.createElement('p');
    lead.className = 'hint factory-confirm-count';
    lead.textContent = `This undoes ${changes.length} changes.`;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Show them';
    const list = document.createElement('ul');
    list.className = 'factory-confirm-list';
    for (const line of changes) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    details.append(summary, list);
    const actions = document.createElement('div');
    actions.className = 'genre-fav-actions';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'secondary-button factory-confirm-go';
    go.textContent = verb;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary-button factory-confirm-cancel';
    cancel.textContent = 'Cancel';
    go.addEventListener('click', () => { panel.remove(); run(); focusBack(); });
    cancel.addEventListener('click', () => { panel.remove(); focusBack(); });
    // v0.0.207: Esc is Cancel, as in every other dialog here.
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); panel.remove(); focusBack(); }
    });
    actions.append(go, cancel);
    panel.append(title, lead, details, actions);
    document.body.append(panel);
    go.focus();
  }

  let leaveGuardCancel = null;
  /** Does a User voice's save differ from its stock (genre) sound? */
  function savedDiffersFromDefault(track, mine) {
    const base = voiceBasePatch(track, mine.voice);
    const stock = normalisedPatch(deepMerge(base, genrePatchFor(track, mine.voice) || {}));
    const saved = normalisedPatch(deepMerge(base, mine.patch || {}));
    return JSON.stringify(stock) !== JSON.stringify(saved);
  }
  /** Save changes: the User voice's save becomes what is sounding. */
  function saveUserVoiceChanges(track, mine) {
    const stored = page.settings.patches?.[track]?.[mine.voice];
    mine.patch = structuredClone(isPlainObject(stored) ? stored : resolveTrackPatch(track, mine.voice));
    delete mine.transient;
    persistKey('voices', persistable(page.USER_VOICES));
    persistSettings();
    syncMyVoicesEverywhere();
    const note = visitOnlyNote('voice');
    if (note) sayUnderDials(`Saved "${mine.name || 'your voice'}".${note}`, 9000, { hold: true });
  }
  /** The question guardLeave (index.astro) asks: a row per edited voice. */
  function askLeaving(leaving, tracks, { proceed, cancel }) {
    if (leaveGuardCancel) leaveGuardCancel();
    const settled = new Set();
    const focusBack = rememberFocus(...tracks.map((track) => `#track-voice-${track}`), '#genre-select');
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor factory-confirm leave-guard';
    panel.id = 'leave-guard';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'leave-guard-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'leave-guard-title';
    const name = (row) => `${page.TRACK_LABELS[row.track] || row.track}: ${row.mine ? row.mine.name : voiceLabel(row.track, row.voiceId)}`;
    title.textContent = leaving.length === 1 ? `${name(leaving[0])} · edited` : `${leaving.length} edited voices`;
    const lead = document.createElement('p');
    lead.className = 'hint leave-guard-lead';
    lead.textContent = leaving.length === 1
      ? 'Keep this sound before you move on?'
      : 'Keep these sounds before you move on?';
    panel.append(title, lead);
    const close = () => {
      panel.remove();
      document.getElementById('factory-confirm')?.remove();
      if (leaveGuardCancel === onCancel) leaveGuardCancel = null;
    };
    const onCancel = () => { close(); cancel(); focusBack(); };
    const goOn = () => { close(); proceed({ settled }); focusBack(); };
    const button = (cls, text, hint) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `secondary-button ${cls}`;
      b.textContent = text;
      if (hint) b.title = hint;
      return b;
    };
    for (const row of leaving) {
      const box = document.createElement('div');
      box.className = 'leave-guard-row';
      box.dataset.track = row.track;
      if (leaving.length > 1) {
        const label = document.createElement('span');
        label.className = 'leave-guard-name';
        label.textContent = `${name(row)} · edited`;
        box.append(label);
      }
      const actions = document.createElement('div');
      actions.className = 'genre-fav-actions';
      const done = (word) => {
        settled.add(row.track);
        actions.replaceChildren();
        nameRow.hidden = true;
        const said = document.createElement('span');
        said.className = 'hint leave-guard-done';
        said.textContent = word;
        actions.append(said);
        if (leaving.every((r) => settled.has(r.track))) goOn();
      };
      if (row.mine) {
        const save = button('leave-guard-save', 'Save changes', `Overwrite "${row.mine.name}" with this sound.`);
        save.addEventListener('click', () => { saveUserVoiceChanges(row.track, row.mine); done('Saved'); });
        actions.append(save);
      }
      const saveAs = button('leave-guard-save-as', 'Save as…', 'Keep this sound as a new voice of your own, under User.');
      actions.append(saveAs);
      if (row.mine && savedDiffersFromDefault(row.track, row.mine)) {
        const revert = button('leave-guard-revert', 'Revert to last save', `Put "${row.mine.name}" back as you last saved it.`);
        revert.addEventListener('click', () => confirmBackToFactory(name(row), row.changes.map(describeChange), () => {
          resetVoiceToFactory(row.track, row.voiceId);
          done('Reverted');
        }, { verb: 'Revert to last save' }));
        actions.append(revert);
      }
      if (!row.mine) {
        const reset = button('leave-guard-reset', 'Reset to default', 'Put this voice back to its factory sound.');
        reset.addEventListener('click', () => confirmBackToFactory(name(row), row.changes.map(describeChange), () => {
          resetVoiceToFactory(row.track, row.voiceId);
          done('Reset');
        }, { verb: 'Reset to default' }));
        actions.append(reset);
      }
      // Save as… opens a name box in the row — the editor's own Save voice row.
      const nameRow = document.createElement('div');
      nameRow.className = 've-save-row leave-guard-name-row';
      nameRow.hidden = true;
      const nameBox = document.createElement('input');
      nameBox.type = 'text';
      nameBox.className = 've-voice-name leave-guard-name-box';
      nameBox.maxLength = 40;
      nameBox.placeholder = 'Name this sound';
      nameBox.setAttribute('aria-label', `A name for your ${voiceLabel(row.track, row.voiceId)}`);
      nameBox.value = `My ${voiceLabel(row.track, row.voiceId)}`;
      const nameGo = button('leave-guard-save-as-go', 'Save');
      const commit = () => {
        if (saveAsMyVoice(row.track, row.voiceId, nameBox.value)) done('Saved under User');
      };
      nameGo.addEventListener('click', commit);
      nameBox.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
      });
      nameRow.append(nameBox, nameGo);
      saveAs.addEventListener('click', () => {
        nameRow.hidden = false;
        nameBox.focus();
        nameBox.select?.();
      });
      box.append(actions, nameRow);
      panel.append(box);
    }
    const foot = document.createElement('div');
    foot.className = 'genre-fav-actions';
    const move = button('leave-guard-move', 'Move on',
      'Go ahead. Anything not saved stays in the picker under Edited, one pick away.');
    const keep = button('leave-guard-cancel', 'Keep editing');
    move.addEventListener('click', goOn);
    keep.addEventListener('click', onCancel);
    foot.append(move, keep);
    panel.append(foot);
    // Esc is Cancel, as in every other dialog here.
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
    });
    leaveGuardCancel = onCancel;
    document.body.append(panel);
    panel.querySelector('button')?.focus();
  }

  const KEPT_NOUNS = [['presets', 'preset'], ['voices', 'voice'], ['genres', 'genre'], ['layout', 'layout']];
  const counted = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const listed = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
  function saveEverything() {
    for (const keeper of keepers.values()) keeper.pull();
    const have = KEPT_NOUNS.map(([key, noun]) => [keepers.get(key).parts[0].mine().length, noun]).filter(([n]) => n);
    if (![...keepers.values()].some((keeper) => keeper.parts.some((part) => part.mine().length))) {
      sayKeep('Nothing is saved yet, so there is nothing to put in a file. Save this piece first.');
      return;
    }
    const text = buildCopy(Object.fromEntries([...keepers].map(([key, keeper]) => [key, keeper.value()])), { version: APP_VERSION });
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `ambi4-everything-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    sayKeep(`Your browser is saving ${link.download}: ${listed(have.map(([n, noun]) => counted(n, noun))) || 'your favourites, pins and hidden list'}.`);
  }
  function openEverything(text) {
    const got = readCopy(text);
    if (got.error) { sayKeep(got.error); return; }
    const fresh = new Map();
    const renamed = [];
    let already = 0;
    let allKept = true;
    const undo = keptChange(() => {
      page.voicesFromNewer = [...new Map([...unplayableVoices(got.parts.voices), ...page.voicesFromNewer].map((v) => [v.id, v])).values()];
      // Genres and voices first: a favourite may name one of them.
      for (const [key, keeper] of keepers) {
        const theirs = got.parts[key];
        if (theirs === undefined) continue;
        keeper.pull();
        let moved = false;
        keeper.parts.forEach((part, index) => {
          if (part.ownOnly) return;
          const incoming = part.read(theirs);
          const mine = part.mine();
          const merged = mergeKept(new Map(), mine, incoming, part.kind);
          const n = merged.list.length - mine.length;
          const noun = index === 0 && KEPT_NOUNS.find(([k]) => k === key)?.[1];
          if (noun) {
            if (n) fresh.set(noun, n);
            already += incoming.length - n;
            renamed.push(...merged.copied.map((entry) => entry.name));
          }
          if (!merged.mineMoved) return;
          part.adopt(merged.list);
          moved = true;
        });
        if (moved || (key === 'voices' && page.voicesFromNewer.length)) {
          if (!persistKey(key)) allKept = false;
          keeper.redraw();
        }
      }
    }, { stack: false });
    const added = KEPT_NOUNS.filter(([, noun]) => fresh.has(noun)).map(([, noun]) => counted(fresh.get(noun), noun));
    const words = [undo ? `Added ${listed(added) || 'favourites, pins or hidden marks'}.` : 'Nothing to add: everything in that file is here already.'];
    if (undo && already) words.push(`${already} ${already === 1 ? 'was' : 'were'} here already.`);
    if (renamed.length) words.push(`Your own were left alone, so ${renamed.length === 1 ? 'one' : 'some'} came in as ${listed(renamed)}.`);
    if (got.newer) words.push('The file was made with a newer version of Ambi4, so some of it may be missing here.');
    if (undo && !allKept) {
      words.push(prefs.consent() === 'granted'
        ? 'This device\u2019s storage is full, so what did not fit lasts this visit only.'
        : prefs.consent() === 'denied' || page.deniedThisSession || !prefs.storageWorks()
          ? 'They last this visit only, because nothing is being kept on this device.'
          : 'To keep them on this device, choose Save on this device below.');
    }
    sayKeep(words.join(' '), undo);
  }

  return {
    renderHookVoicingEditor, renderHookPoolEditor, openHiddenView, openShortcutSheet, confirmFactory, askLeaving,
    saveEverything, openEverything,
  };
}
