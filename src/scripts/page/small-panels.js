/**
 * Small panels nobody sees until they are opened: the chord loop's voicing and
 * pool editors, and the Hidden view. A part of the generator page
 * (src/pages/index.astro), fetched after the page is usable; `page` is what
 * the page lends it.
 */
const INVERSION_LABELS = ['Root position', '1st inversion', '2nd inversion'];
const COLOUR_LABELS = [[-1, 'narrower'], [0, 'as the piece'], [1, 'wider']];

export function createSmallPanels(page) {
  const {
    asHeading, clamp, commitHookRule, commitHookVoicing, commitSlots, describe, dropMyGenre, dropMyVoice,
    editableVoicing, ensureHookRule, genreBySlug, hiddenItems, isPlainObject, isUserGenreSlug, keptChange,
    liveHookVoicing, progressionSeedSlots, refreshHookRule, sayDeleted, slotToNumeral, syncAfterHiddenChange,
    userVoiceById, voicingWords,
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

  return { renderHookVoicingEditor, renderHookPoolEditor, openHiddenView };
}
