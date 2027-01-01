/**
 * The Recipe sheet: the playing piece's rules in recipe order, each line a link to
 * the control that sets it. A part of the generator page (src/pages/index.astro),
 * fetched after the page is usable; `page` is what the page lends it.
 */
import { buildRecipeSheet, recipeSheetText } from '../recipe-sheet.js';

export function createRecipeView(page) {
  // Never reassigned on the page, so taken once. What the page can reassign is
  // read as page.<name> each time.
  const {
    spreadDialsFor, isPercussiveTrack, voiceSetOf, PERC_LANE_KINDS,
    laneListFor, userVoiceById, FALLBACK_PATCH, isPlainObject, deepMerge, isNumberOrRange, asHeading, engine,
    engineCaps, cappedReverbTail, activateTab, partReady, loadPart, revealFoldFor, dialName, sourceName,
    voiceBankIds, isOptInVoice, ruleLevel, stepsPerBarFor, focusOpenDisarmed, openTrackEditor,
    POWER_SCALED_TRACKS, scaledLevel, voiceLabel, normalisedPatch, voiceBasePatch, currentFactoryPreset,
    currentGenre, TRACK_IDS_BUILTIN, recipePopover,
  } = page;

  // ---- The Recipe sheet -------------------------------------------------
  // Read only: the playing piece's rules in recipe order, each line a link
  // to the control that sets it, and one button that copies the lot. The
  // words are recipe-sheet.js's; this hands it the engine's own params and
  // walks a pressed line to its control.
  const recipeLines = document.getElementById('recipe-lines');
  const optionNames = (id) => Object.fromEntries([...document.querySelectorAll(`#${id} option`)].map((o) => [o.value, o.textContent]));

  /**
   * One voice's dials as its editor draws them, read off the editor's
   * own builder so the sheet's words cannot drift from the dials': the
   * knob constructor is swapped for one that notes what it was asked to
   * draw, for the length of one synchronous call into a detached box.
   */
  function readSoundDials(track, voiceId, patch, kind) {
    const entry = page.voicesTable?.[voiceSetOf(track)]?.[voiceId];
    const defaults = deepMerge(FALLBACK_PATCH, (entry && entry.defaults) || {});
    const box = document.createElement('div');
    const live = page.knobApi;
    page.knobApi = {
      createKnob: (cell, opts) => {
        cell.__recipeDial = opts;
        return { el: cell, set() {} };
      },
    };
    try {
      partReady.editor.buildKnobEditor(box, structuredClone(patch), () => {}, [], (entry && entry.controls) || null, defaults, null, track,
        (entry && entry.detuneMode) || null, null, kind);
    } finally {
      page.knobApi = live;
    }
    const out = [];
    for (const block of box.querySelectorAll('.knob-section')) {
      const section = block.querySelector('.panel-label').textContent;
      for (const cell of block.querySelectorAll('.knob-cell')) {
        if (cell.hidden) continue;
        const osc2 = cell.querySelector('.osc2-toggle');
        if (osc2) {
          if (osc2.getAttribute('aria-pressed') !== 'true') out.push({ section, label: 'OSC 2', text: 'Off', field: 'source.shape2', sel: '.patch-controls .osc2-toggle' });
          continue;
        }
        const dial = cell.__recipeDial;
        if (!dial) continue;
        // As knob.js stores it, so both readouts round the same number.
        const words = (n) => String(dial.format(+(dial.step
          ? dial.min + Math.round((n - dial.min) / dial.step) * dial.step : n).toPrecision(12)));
        const v = dial.value;
        const [lo, hi] = isPlainObject(v) ? [words(v.min), words(v.max)] : [words(v), words(v)];
        out.push({
          section, label: dial.label, text: lo === hi ? lo : `${lo} – ${hi}`, field: cell.dataset.field,
          sel: `.patch-controls .knob-cell[data-field="${cell.dataset.field}"] .knob`,
        });
      }
    }
    return kind ? out.map((dial) => ({ ...dial, kind: kind.key, kindLabel: kind.label })) : out;
  }

  function recipeSoundDials(p, track, voiceId, changedOnly) {
    const base = voiceBasePatch(track, voiceId);
    const patch = normalisedPatch(deepMerge(base, (p.patches[track] || {})[voiceId] || {}));
    const differing = (mine, stock) => mine.filter((dial) => !stock.some((o) => o.field === dial.field && o.text === dial.text));
    const all = readSoundDials(track, voiceId, patch, null);
    const out = changedOnly ? differing(all, readSoundDials(track, voiceId, base, null)) : all;
    // A kit sound's own tab: only what it sets apart from the kit's own, and
    // the dials that are on that tab alone.
    if (track === 'percussion') {
      const strip = ({ perKind, ...rest }) => rest;
      for (const lane of laneListFor(track, p.tracks[track])) {
        const stock = deepMerge(strip(patch), (base.perKind && base.perKind[lane.key]) || {});
        const own = deepMerge(stock, (patch.perKind && patch.perKind[lane.key]) || {});
        const common = readSoundDials(track, voiceId, stock, null);
        const factory = changedOnly ? readSoundDials(track, voiceId, base, lane) : [];
        out.push(...readSoundDials(track, voiceId, own, lane).filter((dial) => {
          const said = common.find((o) => o.field === dial.field) || factory.find((o) => o.field === dial.field);
          return said?.text !== dial.text;
        }));
      }
    }
    return out;
  }

  function recipeSections() {
    const p = engine.getParams();
    // Under a saving Processor tier the engine is SENT a shorter tail and
    // quieter texture and arp; the piece is what the dials say.
    if (cappedReverbTail() !== page.settings.reverbTail && isNumberOrRange(page.settings.reverbTail)) {
      if (isPlainObject(page.settings.reverbTail)) p.spans.reverbTail = page.settings.reverbTail;
      else { delete p.spans.reverbTail; p.reverbTail = page.settings.reverbTail; }
    }
    for (const id of POWER_SCALED_TRACKS) {
      if (scaledLevel(id, 1) < 1 && p.tracks[id] && page.settings.tracks[id]) p.tracks[id].level = page.settings.tracks[id].level;
    }
    let hook = null;
    try { hook = engine.getResolved().hook; } catch {}
    const rulesReach = !document.getElementById('genre-rules-toggle')?.hidden;
    return buildRecipeSheet({
      params: p,
      recipe: engine.getRecipe(),
      hook,
      tracks: page.TRACK_IDS.map((id) => ({
        id,
        label: page.TRACK_LABELS[id] || id,
        tuned: page.TUNED_TRACKS.includes(id),
        swings: Boolean(engineCaps.trackSwing[id]),
        percussive: isPercussiveTrack(id),
        user: (p.userTracks || []).find((entry) => entry.id === id) || null,
      })),
      names: {
        mode: optionNames('mode'),
        structure: optionNames('structure'),
        voice: (track, id) => {
          const mine = id === page.settings.tracks[track]?.voice && userVoiceById(page.settings.tracks[track]?.userVoice?.id);
          return mine ? `${mine.name} (${voiceLabel(track, id)})` : voiceLabel(track, id);
        },
        voiceSet: (id) => page.TRACK_LABELS[id] || id,
        laneKind: Object.fromEntries(PERC_LANE_KINDS),
        dial: dialName,
        source: sourceName,
      },
      bank: (track) => voiceBankIds(track).filter((id) => id === p.tracks[track].voice || !isOptInVoice(track, id)),
      spreadDials: (track) => spreadDialsFor(track, page.USER_TRACK_BY_ID.get(track)?.family || null),
      stepsPerBar: stepsPerBarFor,
      soundDials: (track, voice, changedOnly) => recipeSoundDials(p, track, voice, changedOnly),
      // Only the genre's Rules set this; a track of your own has the lamp's word.
      joins: (track) => (rulesReach && TRACK_IDS_BUILTIN.includes(track)
        ? { rules: true, sel: `#genre-rules [data-field="essence.perTrack.${track}.autoThreshold"] .knob` }
        : { sel: `#track-lamp-${track}` }),
      enters: (track) => (rulesReach && TRACK_IDS_BUILTIN.includes(track)
        ? { rules: true, sel: `#genre-rules [data-field="essence.perTrack.${track}.entersAt"] .knob` }
        : { sel: `#track-lamp-${track}` }),
      plays: (track) => (rulesReach && TRACK_IDS_BUILTIN.includes(track)
        ? { rules: true, sel: `#genre-rules [data-field="essence.perTrack.${track}.plays"] .knob` }
        : { sel: `#track-lamp-${track}` }),
      walking: (field) => (rulesReach
        ? { rules: true, sel: `#genre-rules [data-field="essence.perTrack.bass.${field}"] .knob` }
        : { sel: '#track-lamp-bass' }),
      feel: (field) => (rulesReach
        ? { rules: true, sel: `#genre-rules [data-field="essence.perTrack.melody.${field}"] .knob` }
        : { sel: '#track-lamp-melody' }),
      melodyScale: () => (rulesReach ? { rules: true, sel: '#genre-rules [data-fold="scale"]' } : { sel: '#track-lamp-melody' }),
      stabs: () => (rulesReach ? { rules: true, sel: '#genre-rules [data-fold="stabs"]' } : { sel: '#track-lamp-pad' }),
      strum: () => (rulesReach ? { rules: true, sel: '#genre-rules [data-field="essence.perTrack.pad.strum"] .knob' } : { sel: '#track-lamp-pad' }),
      kitDensity: () => (rulesReach
        ? { rules: true, sel: '#genre-rules [data-field="essence.densityBias"] .knob' }
        : { sel: '#track-lamp-percussion' }),
    });
  }
  const recipeName = () => currentGenre()?.name || currentFactoryPreset()?.name || 'a piece of your own';

  /** Bring the control a line names on screen, folds and all, and focus it. */
  async function followRecipe(go) {
    recipePopover.close({ refocus: false });
    if (go.rules) {
      const rules = document.getElementById('genre-rules');
      if (rules.hidden) document.getElementById('genre-rules-toggle').click();
      // The panel is drawn when its part lands; a failed fetch says so there.
      if (!await loadPart('rules').catch(() => null)) return false;
    } else {
      activateTab(go.simple ? 'simple' : 'advanced');
    }
    let root = document;
    if (go.track) {
      root = document.getElementById(`voice-editor-${go.track}`);
      const fresh = root.hidden;
      if (fresh) {
        focusOpenDisarmed.delete(go.track);
        openTrackEditor(go.track);
      }
      // The editor builds after an await; its dials are the last thing in.
      for (let i = 0; i < 100 && !root.querySelector('.patch-controls .knob-section, .patch-controls .control'); i += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 20); });
      }
    }
    const press = (id) => {
      const input = document.getElementById(id);
      if (input && !input.checked) input.click();
    };
    if (go.tab !== undefined) press(`seq-pick-${go.track}-${go.tab}`);
    // The sound's own tab, or back to Common for the kit's.
    if (go.track === 'percussion' && go.sel.startsWith('.patch-controls')) press(`kit-kind-percussion-${go.kind || 'common'}`);
    const shown = (el) => el && !el.closest('[hidden]:not(.adv-more-box):not(.rule-layer)');
    const all = [...root.querySelectorAll(go.sel)];
    let el = go.lane ? all.find((cell) => (cell.getAttribute('aria-label') || '').startsWith(`${go.lane} lane, step 1:`)) : all[go.nth || 0];
    if (!shown(el) && go.fallback) el = root.querySelector(go.fallback);
    if (!el) return false;
    revealFoldFor(el);
    // A fold of the Rules panel, by the button in its head.
    if (el.closest('.rules-fold')?.hidden) el.closest('.rules-fold').previousElementSibling.querySelector('.rule-more').click();
    // The editor's own "more" folds the list of what moves each spread.
    if (el.closest('.ve-more-box')?.hidden) document.getElementById(`ve-more-${go.track}`)?.click();
    const layer = el.closest('.rule-layer');
    const more = el.closest('.rule')?.querySelector(':scope > .rule-more');
    for (let i = 0; i < 2 && layer && layer.hidden && more; i += 1) more.click();
    try { el.scrollIntoView({ block: 'center' }); } catch {}
    el.focus({ preventScroll: true });
    el.classList.remove('voice-picker-flash');
    void el.offsetWidth;
    el.classList.add('voice-picker-flash');
    // focusout, which bubbles: a dial's focus is on the slider inside it.
    el.addEventListener('focusout', () => el.classList.remove('voice-picker-flash'), { once: true });
    return true;
  }

  const recipeOpen = new Set();
  function renderRecipe() {
    recipeLines.replaceChildren();
    document.getElementById('recipe-title').textContent = `Recipe: ${recipeName()}`;
    for (const { id, title, lines } of recipeSections()) {
      const head = document.createElement('div');
      head.className = 'recipe-section-head';
      const name = document.createElement('span');
      name.className = 'panel-label';
      asHeading(name, 3);
      name.textContent = title;
      head.append(name);
      const boxes = [true, false].map((now) => {
        const list = document.createElement('ul');
        list.className = 'recipe-list';
        for (const line of lines.filter((entry) => entry.now === now)) {
          const item = document.createElement('li');
          const row = document.createElement(line.go ? 'button' : 'span');
          row.className = 'recipe-line';
          row.dataset.recipe = line.id;
          if (line.go) {
            row.type = 'button';
            row.addEventListener('click', () => followRecipe(line.go));
          }
          const label = document.createElement('span');
          label.className = 'recipe-label';
          label.textContent = line.label;
          const value = document.createElement('span');
          value.className = 'recipe-value';
          value.textContent = line.value;
          row.append(label, ' ', value);
          item.append(row);
          list.append(item);
        }
        return list;
      });
      recipeLines.append(head, boxes[0]);
      if (!boxes[1].childElementCount) continue;
      boxes[1].id = `recipe-more-${id}`;
      recipeLines.append(boxes[1]);
      if (!page.ruleApi || typeof page.ruleApi.bindMore !== 'function') continue;
      const more = document.createElement('button');
      more.type = 'button';
      head.append(more);
      page.ruleApi.bindMore(more, boxes[1], {
        label: (open) => `${title}: ${open ? 'fold away' : 'show'} the rest of its rules`,
        open: recipeOpen.has(id) || ruleLevel() === 'expert',
        onToggle: (open) => { if (open) recipeOpen.add(id); else recipeOpen.delete(id); },
      });
    }
  }

  // A deliberate test seam, like window.__ambi4Engine: the sheet as it
  // would open now, so a test can change one parameter and look for it.
  if (typeof window !== 'undefined') window.__ambi4Recipe = recipeSections;
  const recipeText = () => recipeSheetText(recipeSections(), recipeName());
  return { renderRecipe, recipeText };
}
