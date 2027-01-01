/**
 * The chord loop's voicing rule, opened: the Now editor and the Pool editor.
 * A part of the generator page (src/pages/index.astro), fetched after the page is
 * usable; `page` is what the page lends it.
 */

const INVERSION_LABELS = ['Root position', '1st inversion', '2nd inversion'];
const COLOUR_LABELS = [[-1, 'narrower'], [0, 'as the piece'], [1, 'wider']];

export function createHookVoicing(page) {
  const {
    clamp, describe, isPlainObject, slotToNumeral, progressionSeedSlots, editableVoicing, liveHookVoicing, commitHookVoicing,
    ensureHookRule, commitHookRule, commitSlots, refreshHookRule, voicingWords,
  } = page;

  /** The Now editor: per chord an inversion and a colour, plus the two shortcuts. */
  function renderNow(host) {
    host.replaceChildren();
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
    host.append(list, tools);
  }

  /** The Pool editor: alternative voicings, weighted or in turn. */
  function renderPool(host) {
    host.replaceChildren();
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
      host.append(empty);
    } else {
      host.append(list);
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
    host.append(tools);
  }

  return { renderNow, renderPool };
}
