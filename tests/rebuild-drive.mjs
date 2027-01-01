/**
 * Rebuild a stock genre by hand, through the UI only (the owner's rule,
 * 2026-12-15): "open Synthwave, easily see how you made it. Open a blank
 * version of Ambi4 in a separate browser, enter the chord sequences, synth
 * settings, drum sequences, etc. and end up with probabilistically identical
 * music."
 *
 *   npm run build && node tests/rebuild-drive.mjs        # the drive AND the verdict
 *   .vibe/measure.sh local drive tests/rebuild-drive.mjs # the browser half alone
 *
 * Two halves, because the verdict needs the compiler and the engine under
 * Node (tests/fixtures/genre-equivalence.mjs) and a drive runs on the Mac as a
 * data: module that can import nothing of ours:
 *
 *  1. THE DRIVE (default export, runs in a real Chromium on the Mac bridge).
 *     For each genre: page A, a fresh browser context, picks the stock genre
 *     and READS what it can see — the Rules panel with every "more" fold open
 *     (every dial's typed readout, every weighted row, stand-ins, the line-up,
 *     the progressions and their weights, substitutions, the kit's tap grid,
 *     syncopation cells, the bass's articulation, the loop rule's words), then
 *     every track's voice editor (every visible dial's typed readout, the
 *     Osc 2 switch, each kit tab). Never the engine, never a JSON file: what a
 *     person can see is all page B is told. Page B, ANOTHER fresh context
 *     (empty storage), chooses "New genre, from blank" and ENTERS all of it
 *     through the same controls — typing into dial readouts, adding and
 *     removing rows, choosing chords, tapping grid steps, choosing voices —
 *     applies, edits each voice in its editor, and saves the genre. Every
 *     value B could not be given, or that reads back differently from what A
 *     showed, is a FAILURE naming its field. The saved genre is printed on a
 *     `REBUILD-RESULT` line for the second half.
 *  2. THE VERDICT (`node tests/rebuild-drive.mjs`, under Node in the
 *     container): runs the drive through .vibe/measure.sh, takes the saved
 *     genres off that line, and holds each against its stock file — field by
 *     field (the genre as written, voice patches resolved against their
 *     voice's defaults as the editor resolves them) and with compareGenres
 *     (compiled seed by seed, then the draws, then the notes the engine
 *     plays). Every field that differs is a FAILURE naming it.
 *
 * Traps honoured (CLAUDE.md): every context is fresh, so a page is booted
 * from nothing rather than re-used across a fragment-only navigation; every
 * pointer target is scrolled into view first (playwright's click does); the
 * genre is pinned before anything is read (a fresh visit draws at random);
 * the voice editors are scoped to `#voice-editor-<track>`.
 */

const GENRES = [
  ['synthwave', 'Synthdrive'],
  ['techno-tools', 'Machine Tools'],
  ['blues', '12-Bar Blues'],
  ['slow-blues', 'Slow Blues'],
  ['phase-music', 'Phase Music'],
  ['acid-house', 'Acid House'],
];
const TRACKS = ['pad', 'arp', 'melody', 'bass', 'texture', 'percussion'];
const WEIGHTED = [
  ['genre-rules-metres-ui', 'essence.timeSignatures'],
  ['genre-rules-modes-ui', 'essence.modes'],
  ['genre-rules-rhythm-ui', 'essence.chordLanguage.harmonicRhythm'],
  ['genre-rules-arc-ui', 'essence.energyArc'],
];

// ---- in-page readers (serialised into page.evaluate) -----------------------

/** Every dial in `root` as the text its readout's typing box offers. */
function readDialsIn(rootSel) {
  const root = document.querySelector(rootSel);
  const out = {};
  if (!root) return out;
  for (const cell of root.querySelectorAll('[data-field]')) {
    const field = cell.dataset.field;
    if (cell.hidden || cell.closest('[hidden]')) continue;
    const value = cell.querySelector('.knob-value');
    if (!value) {
      // The no-knob fallback: plain number boxes.
      const boxes = [...cell.querySelectorAll('input')].map((i) => i.value);
      out[field] = boxes.length ? boxes.join('-') : null;
      continue;
    }
    value.click();
    const input = cell.querySelector('.knob-value-edit');
    out[field] = input ? input.value : null;
    if (input) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  return out;
}

/** The Rules panel, as a person sees it (folds already open). */
function readRulesPanel(weightedIds) {
  const q = (sel, root = document) => [...root.querySelectorAll(sel)];
  const mask = (strip) => (strip ? q('.rule-step', strip).map((s) => (s.getAttribute('aria-pressed') === 'true' ? 'x' : '-')).join('') : null);
  const out = {};
  out.title = document.getElementById('genre-rules-title')?.textContent || '';
  out.weighted = {};
  for (const id of weightedIds) {
    out.weighted[id] = q(`#${id} > .rules-row`).map((row) => [row.querySelector('select')?.value ?? null, row.querySelector('input.rules-weight')?.value ?? null]);
  }
  out.standIns = q('#genre-rules-fold-standins .rules-standin-row').map((row) => q('select', row).map((s) => s.value));
  out.lineup = Object.fromEntries(q('#genre-rules-lineup-ui .rules-lineup-row').map((row) => {
    const selects = q(':scope > select', row);
    return [row.dataset.track, { state: selects[0]?.value ?? null, voices: q('.rules-voice', row).map((v) => [v.querySelector('select').value, v.querySelector('input.rules-weight')?.value ?? null]),
      when: row.querySelector('select.rules-voice-when')?.value ?? null }];
  }));
  out.chordsAs = document.getElementById('genre-rules-chords-as')?.value ?? null;
  out.progressions = q('#genre-rules-progressions-ui > .rules-row').map((row) => ({
    chords: q('select.rule-chip', row).map((s) => s.value),
    // A chord as written is three choices: its flat or sharp, its numeral, its colour.
    parts: q('.rule-written', row).map((chord) => ['.rule-accidental', '.rule-quality'].map((part) => chord.querySelector(part)?.value ?? null)),
    weight: row.querySelector('input.rules-weight')?.value ?? null,
  }));
  out.subs = q('#genre-rules-subs-ui > .rules-row').map((row) => q('select', row).map((s) => s.value));
  out.kit = q('#genre-rules-anchors-ui > .rules-block').map((block) => {
    const lanes = {};
    for (const row of q(':scope > .rules-row:not(.rules-block-foot)', block)) {
      const lane = row.querySelector('.rules-lane-label')?.textContent?.trim();
      if (lane) lanes[lane] = mask(row.querySelector('.rule-strip'));
    }
    return { lanes, length: block.querySelector('.rules-block-foot select')?.value ?? null };
  });
  out.anchors = q('#genre-rules-anchors-ui > .rules-row').map((row) => mask(row.querySelector('.rule-strip')));
  out.cells = q('#genre-rules-cells-ui > .rules-row').map((row) => mask(row.querySelector('.rule-strip')));
  out.stabs = q('#genre-rules-fold-stabs .rules-stab-row').map((row) => mask(row.querySelector('.rule-strip')));
  out.figure = document.querySelector('#genre-rules-fold-process [data-figure]') ? { picks: q('#genre-rules-fold-process [data-figure]').map((s) => [s.dataset.figure, s.value]), steps: mask(document.querySelector('#genre-rules-fold-process .rule-strip')) } : null;
  out.melodyScale = document.getElementById('genre-rules-melody-cents')?.value ?? null;
  out.articulation = q('#genre-rules-fold-bassfeel .rules-articulation-row select').map((s) => s.value);
  out.hookWords = document.querySelector('#genre-rules-fold-hook .rules-hook-words')?.textContent || '';
  out.foldsClosed = q('#genre-rules .rule-more').filter((b) => !b.hidden && b.getAttribute('aria-expanded') !== 'true').map((b) => b.dataset.fold);
  return out;
}

// ---- the drive ----------------------------------------------------------------

export default async function drive(page) {
  const origin = page.url().replace(/#.*$/, '');
  const browser = page.context().browser();
  const viewport = page.viewportSize() || { width: 1280, height: 900 };
  const failures = [];
  const notes = [];
  const fail = (genre, field, why) => failures.push({ genre, field, why });
  const saved = {};

  async function freshPage() {
    const context = await browser.newContext({ viewport });
    contexts.push(context);
    const p = await context.newPage();
    await p.goto(origin, { waitUntil: 'networkidle', timeout: 45000 });
    await p.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 20000 });
    await p.click('#consent-slot button:has-text("Save on this device")', { timeout: 3000 }).catch(() => {});
    await p.waitForTimeout(300);
    return { context, p };
  }

  const settle = (p, ms = 60) => p.waitForTimeout(ms);

  async function openRules(p) {
    if (await p.evaluate(() => document.getElementById('genre-rules').hidden)) {
      await p.click('#genre-rules-toggle');
      await p.waitForSelector('#genre-rules:not([hidden])');
    }
    // Every "more" open: a fold is only folded, never out of reach.
    for (let guard = 0; guard < 10; guard++) {
      const closed = await p.evaluate(() => [...document.querySelectorAll('#genre-rules .rule-more')]
        .filter((b) => !b.hidden && b.getAttribute('aria-expanded') !== 'true').map((b) => b.dataset.fold));
      if (!closed.length) break;
      await p.click(`#genre-rules .rule-more[data-fold="${closed[0]}"]`);
      await settle(p);
    }
  }

  async function closeRules(p) {
    if (!(await p.evaluate(() => document.getElementById('genre-rules').hidden))) {
      await p.click('#genre-rules-toggle');
      await p.waitForSelector('#genre-rules', { state: 'hidden' });
    }
  }

  async function openEditor(p, track) {
    if (await p.evaluate(() => document.getElementById('panel-advanced')?.hidden !== false)) {
      await p.click('#tab-advanced');
      await settle(p, 300);
    }
    if (await p.evaluate((t) => document.getElementById(`voice-editor-${t}`).hidden, track)) {
      await p.click(`#voice-edit-toggle-${track}`);
    }
    await p.waitForSelector(`#voice-editor-${track} .patch-controls .knob-cell`, { timeout: 8000 });
    await settle(p, 200);
  }

  async function backToSimple(p) {
    if (await p.evaluate(() => document.getElementById('tab-simple')?.getAttribute('aria-selected') !== 'true')) {
      await p.click('#tab-simple');
      await settle(p, 300);
    }
  }

  const kitTabs = (p) => p.evaluate(() => [...document.querySelectorAll('#voice-editor-percussion input[name="kit-kind-percussion"]')].map((i) => i.value));
  async function chooseKitTab(p, value) {
    await p.click(`#voice-editor-percussion label[for="kit-kind-percussion-${value}"]`);
    await settle(p, 150);
  }

  /** Everything a voice editor shows: its dials, the Osc 2 switch, per kit tab. */
  async function readEditor(p, track) {
    await openEditor(p, track);
    const voice = await p.evaluate((t) => document.getElementById(`track-voice-${t}`)?.value ?? null, track);
    const voiceLabel = await p.evaluate((t) => document.getElementById(`track-voice-${t}`)?.selectedOptions[0]?.textContent ?? null, track);
    const views = {};
    const tabs = track === 'percussion' ? await kitTabs(p) : ['common'];
    for (const tab of tabs) {
      if (track === 'percussion') await chooseKitTab(p, tab);
      const dials = await p.evaluate(readDialsIn, `#voice-editor-${track} .patch-controls`);
      const osc2 = await p.evaluate((t) => document.querySelector(`#voice-editor-${t} .patch-controls .osc2-toggle`)?.getAttribute('aria-pressed') ?? null, track);
      views[tab] = { dials, osc2 };
    }
    if (track === 'percussion') await chooseKitTab(p, 'common');
    return { voice, voiceLabel, views };
  }

  /** The melody's Motif rule, as its row shows it. */
  async function readMotif(p) {
    await openEditor(p, 'melody');
    return p.evaluate(() => {
      const row = document.querySelector('.motif-rule-row');
      return row ? { chance: row.querySelector('.vary-knob .knob-value')?.textContent ?? null, when: document.getElementById('motif-rule-when')?.value ?? null } : null;
    });
  }

  /** Type `text` into the dial at `cellSel` the way a person does. */
  async function typeDial(p, cellSel, text) {
    const cell = p.locator(cellSel).first();
    const input = cell.locator('.knob-value-edit');
    const value = cell.locator('.knob-value');
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!(await input.count())) {
        // The readout is a button: a click opens its typing box, and so does
        // Enter on it (the keyboard path), which is tried second.
        if (attempt === 1) {
          await value.focus().catch(() => {});
          await p.keyboard.press('Enter');
        } else {
          await value.click({ timeout: 3000 }).catch(() => {});
        }
        await settle(p, 80);
      }
      if (await input.count()) {
        await input.fill(String(text));
        await input.press('Enter');
        await settle(p, 40);
        return true;
      }
    }
    return false;
  }

  async function fillNumber(p, sel, value) {
    const box = p.locator(sel).first();
    if ((await box.inputValue()) === String(value)) return;
    await box.fill(String(value));
    await box.press('Enter');
    await box.dispatchEvent('change');
    await settle(p, 40);
  }

  async function selectIn(p, sel, value) {
    const box = p.locator(sel).first();
    if ((await box.inputValue()) === String(value)) return true;
    const offered = await box.evaluate((s, v) => [...s.options].some((o) => o.value === v), String(value));
    if (!offered) return false;
    await box.selectOption(String(value));
    await settle(p, 40);
    return true;
  }

  const count = (p, sel) => p.locator(sel).count();

  /** Make a list of rows `want` long with its own + and × buttons. */
  async function matchRows(p, rowSel, addSel, removeSel, want) {
    for (let guard = 0; guard < 40; guard++) {
      const n = await count(p, rowSel);
      if (n === want) return true;
      if (n < want) await p.locator(addSel).first().click();
      else await p.locator(`${rowSel} >> nth=${n - 1}`).locator(removeSel).first().click();
      await settle(p);
    }
    return (await count(p, rowSel)) === want;
  }

  /** Tap a strip's steps until it reads `want`. */
  async function tapStrip(p, stripSel, want) {
    for (let i = 0; i < want.length; i++) {
      const step = p.locator(`${stripSel} .rule-step >> nth=${i}`);
      const on = (await step.getAttribute('aria-pressed')) === 'true';
      if (on !== (want[i] === 'x')) {
        await step.click();
        await settle(p, 30);
      }
    }
  }

  const contexts = [];
  for (const [slug, shown] of GENRES) {
    try {
      await rebuildOne(slug, shown);
    } catch (err) {
      fail(slug, 'drive', `stopped: ${String(err && err.message).split('\n').slice(0, 3).join(' ')}`);
    }
    for (const c of contexts.splice(0)) await c.close().catch(() => {});
  }

  async function rebuildOne(slug, shown) {
    // ---------------- page A: read the stock genre ----------------
    const A = await freshPage();
    const pa = A.p;
    await pa.selectOption('#genre-select', `g:${slug}`);
    await pa.waitForFunction((s) => document.getElementById('genre-select').value === `g:${s}`, slug);
    await settle(pa, 600);
    const shownName = await pa.evaluate(() => document.getElementById('genre-select').selectedOptions[0]?.textContent || '');
    if (shownName !== shown) fail(slug, 'name', `the picker shows "${shownName}", not "${shown}"`);
    await openRules(pa);
    const rulesA = await pa.evaluate(readRulesPanel, WEIGHTED.map(([id]) => id));
    rulesA.dials = await pa.evaluate(readDialsIn, '#genre-rules');
    for (const fold of rulesA.foldsClosed) fail(slug, `rules fold ${fold}`, 'a "more" fold would not open');
    if (rulesA.anchors.length === 0 && rulesA.kit.length > 0) notes.push(`${slug}: anchor patterns are not shown while the kit has patterns (the kit never reads them)`);
    await closeRules(pa);
    const editorsA = {};
    for (const track of TRACKS) {
      try {
        editorsA[track] = await readEditor(pa, track);
      } catch (err) {
        fail(slug, `patches.${track}`, `the voice editor could not be read: ${String(err.message).split('\n')[0]}`);
      }
    }
    const motifA = await readMotif(pa);
    await A.context.close();

    // ---------------- page B: enter it all from blank ----------------
    const B = await freshPage();
    const pb = B.p;
    await pb.selectOption('#genre-select', 'new');
    await pb.waitForSelector('#genre-rules:not([hidden])');
    await openRules(pb);
    const title = await pb.evaluate(() => document.getElementById('genre-rules-title').textContent);
    if (!/from blank/.test(title)) fail(slug, 'new genre', `the Rules panel did not open on the blank genre ("${title}")`);

    // Weighted lists: metres, modes, chord-change rates, structures.
    for (const [id, field] of WEIGHTED) {
      const want = rulesA.weighted[id];
      const rows = `#${id} > .rules-row`;
      if (!(await matchRows(pb, rows, `#${id} > button.rules-add`, 'button.rules-remove', want.length))) {
        fail(slug, field, 'could not make the row count match');
        continue;
      }
      for (let i = 0; i < want.length; i++) {
        if (!(await selectIn(pb, `${rows} >> nth=${i} >> select`, want[i][0]))) fail(slug, `${field}[${i}]`, `"${want[i][0]}" is not offered`);
        await fillNumber(pb, `${rows} >> nth=${i} >> input.rules-weight`, want[i][1]);
      }
    }

    // Stand-ins (the modes' "more").
    {
      const want = rulesA.standIns;
      const rows = '#genre-rules-fold-standins .rules-standin-row';
      if (await matchRows(pb, rows, '#genre-rules-fold-standins button.rules-add', 'button.rules-remove', want.length)) {
        for (let i = 0; i < want.length; i++) {
          for (let k = 0; k < 3; k++) {
            if (!(await selectIn(pb, `${rows} >> nth=${i} >> select >> nth=${k}`, want[i][k]))) fail(slug, `essence.chordLanguage.modeNumerals[${i}]`, `"${want[i][k]}" is not offered`);
          }
        }
      } else fail(slug, 'essence.chordLanguage.modeNumerals', 'could not make the row count match');
    }

    // The line-up: state and voice per track (its dials go with the rest below).
    for (const track of TRACKS) {
      const want = rulesA.lineup[track];
      if (!want) { fail(slug, `essence.instrumentation.perTrack.${track}`, 'no line-up row in A'); continue; }
      const row = `#genre-rules-lineup-ui .rules-lineup-row[data-track="${track}"]`;
      if (!(await selectIn(pb, `${row} > select >> nth=0`, want.state))) fail(slug, `essence.instrumentation.perTrack.${track}.state`, `"${want.state}" is not offered`);
      if (await matchRows(pb, `${row} .rules-voice`, `${row} button.rules-voice-add`, 'button.rules-remove', want.voices.length)) {
        for (let i = 0; i < want.voices.length; i++) {
          const [voice, weight] = want.voices[i];
          const pill = `${row} .rules-voice >> nth=${i}`;
          if (!(await selectIn(pb, `${pill} >> select`, voice))) fail(slug, `essence.instrumentation.perTrack.${track}.voice`, `"${voice}" is not offered`);
          if (weight !== null) await fillNumber(pb, `${pill} >> input.rules-weight`, weight);
        }
        if (want.when && !(await selectIn(pb, `${row} select.rules-voice-when`, want.when))) fail(slug, `essence.instrumentation.perTrack.${track}.voiceRule`, `drawn "${want.when}" is not offered`);
      } else fail(slug, `essence.instrumentation.perTrack.${track}.voice`, 'could not make the voice count match');
    }

    // How the chords are read first: the chips depend on it.
    if (!(await selectIn(pb, '#genre-rules-chords-as', rulesA.chordsAs))) fail(slug, 'essence.chordLanguage.chordsAs', `"${rulesA.chordsAs}" is not offered`);

    // Progressions: clear the blank one, then write each row chord by chord.
    {
      const want = rulesA.progressions;
      const rows = '#genre-rules-progressions-ui > .rules-row';
      await matchRows(pb, rows, '#genre-rules-progressions-ui > button.rules-add', 'button.rules-remove', 0);
      for (let li = 0; li < want.length; li++) {
        await pb.locator('#genre-rules-progressions-ui > button.rules-add').click();
        await settle(pb);
        const row = `${rows} >> nth=${li}`;
        const chips = `${row} >> select.rule-chip`;
        for (let guard = 0; guard < 20; guard++) {
          const n = await count(pb, chips);
          if (n === want[li].chords.length) break;
          if (n < want[li].chords.length) await pb.locator(row).locator(`button[aria-label="Add a chord to progression ${li + 1}"]`).click();
          else await pb.locator(`${chips} >> nth=${n - 1}`).selectOption('__remove');
          await settle(pb);
        }
        for (let ti = 0; ti < want[li].chords.length; ti++) {
          if (!(await selectIn(pb, `${chips} >> nth=${ti}`, want[li].chords[ti]))) fail(slug, `essence.chordLanguage.progressionGrammar[${li}]`, `chord "${want[li].chords[ti]}" is not offered`);
          for (const [k, part] of ['.rule-accidental', '.rule-quality'].entries()) {
            const chosen = want[li].parts[ti]?.[k] ?? null;
            if (chosen !== null && !(await selectIn(pb, `${row} >> .rule-written >> nth=${ti} >> ${part}`, chosen))) fail(slug, `essence.chordLanguage.progressionGrammar[${li}]`, `"${chosen}" is not offered on chord ${ti + 1}`);
          }
        }
        await fillNumber(pb, `${row} >> input.rules-weight`, want[li].weight);
      }
    }

    // Substitutions.
    {
      const want = rulesA.subs;
      const rows = '#genre-rules-subs-ui > .rules-row';
      if (await matchRows(pb, rows, '#genre-rules-subs-ui > button.rules-add', 'button.rules-remove', want.length)) {
        for (let i = 0; i < want.length; i++) {
          for (let k = 0; k < want[i].length; k++) {
            if (!(await selectIn(pb, `${rows} >> nth=${i} >> select >> nth=${k}`, want[i][k]))) fail(slug, `essence.chordLanguage.substitutionRules[${i}]`, `"${want[i][k]}" is not offered`);
          }
        }
      } else fail(slug, 'essence.chordLanguage.substitutionRules', 'could not make the row count match');
    }

    // The kit: patterns, their lanes, their lengths, their steps.
    {
      const want = rulesA.kit;
      const blocks = '#genre-rules-anchors-ui > .rules-block';
      if (await matchRows(pb, blocks, '#genre-rules-anchors-ui > button.rules-add', 'button.rules-remove:has-text("× pattern")', want.length)) {
        for (let gi = 0; gi < want.length; gi++) {
          const block = `${blocks} >> nth=${gi}`;
          if (want[gi].length && !(await selectIn(pb, `${block} >> .rules-block-foot select`, want[gi].length))) fail(slug, `fallbackLists.grooves[${gi}]`, `length ${want[gi].length} is not offered`);
          for (const [li, lane] of ['high', 'mid', 'low'].entries()) {
            const laneRow = `${block} >> .rules-row >> nth=${li}`;
            const has = (await count(pb, `${laneRow} >> .rule-strip`)) > 0;
            const wantMask = want[gi].lanes[lane];
            if (wantMask && !has) await pb.locator(laneRow).locator('button').first().click();
            if (!wantMask && has) await pb.locator(laneRow).locator('button.rules-remove').click();
            await settle(pb);
            if (wantMask) await tapStrip(pb, `${laneRow} >> .rule-strip`, wantMask);
          }
        }
      } else fail(slug, 'fallbackLists.grooves', 'could not make the pattern count match');
      if (rulesA.anchors.length) {
        const rows = '#genre-rules-anchors-ui > .rules-row';
        if (await matchRows(pb, rows, '#genre-rules-anchors-ui > button.rules-add:has-text("anchor")', 'button.rules-remove', rulesA.anchors.length)) {
          for (let i = 0; i < rulesA.anchors.length; i++) {
            await selectIn(pb, `${rows} >> nth=${i} >> select`, String(rulesA.anchors[i].length));
            await tapStrip(pb, `${rows} >> nth=${i} >> .rule-strip`, rulesA.anchors[i]);
          }
        } else fail(slug, 'essence.grooveGrammar.anchorPatterns', 'could not make the row count match');
      }
    }

    // Syncopation cells.
    {
      const want = rulesA.cells;
      const rows = '#genre-rules-cells-ui > .rules-row';
      if (await matchRows(pb, rows, '#genre-rules-cells-ui > button.rules-add', 'button.rules-remove', want.length)) {
        for (let i = 0; i < want.length; i++) {
          if (!(await selectIn(pb, `${rows} >> nth=${i} >> select`, String(want[i].length)))) fail(slug, `essence.grooveGrammar.syncopationCells[${i}]`, `length ${want[i].length} is not offered`);
          await tapStrip(pb, `${rows} >> nth=${i} >> .rule-strip`, want[i]);
        }
      } else fail(slug, 'essence.grooveGrammar.syncopationCells', 'could not make the row count match');
    }

    // The pad's chord rhythm (the line-up's "more").
    {
      const want = rulesA.stabs;
      const rows = '#genre-rules-fold-stabs .rules-stab-row';
      if (await matchRows(pb, rows, '#genre-rules-fold-stabs button.rules-add', 'button.rules-remove', want.length)) {
        for (let i = 0; i < want.length; i++) await tapStrip(pb, `${rows} >> nth=${i} >> .rule-strip`, want[i]);
      } else fail(slug, 'essence.instrumentation.perTrack.pad.stabs', 'could not make the row count match');
    }

    // The arp's one figure (the line-up's "more"): its choices, its length, its steps.
    if (rulesA.figure) {
      const fold = '#genre-rules-fold-process';
      await pb.evaluate((sel) => document.querySelector(sel)?.click(), `${fold} button.rules-add`);
      for (const [key, value] of rulesA.figure.picks) if (!(await selectIn(pb, `${fold} [data-figure="${key}"]`, value))) fail(slug, 'essence.process.arpFigure', `${key} "${value}" is not offered`);
      await pb.evaluate(({ sel, n }) => {
        for (let i = 0; i < 20; i++) {
          const have = document.querySelectorAll(`${sel} .rule-step`).length;
          if (have === n) return;
          [...document.querySelectorAll(`${sel} .rules-figure-row .rules-mini-button`)].find((b) => b.textContent === (have < n ? '+' : '\u2212')).click();
        }
      }, { sel: fold, n: rulesA.figure.steps.length });
      await tapStrip(pb, `${fold} .rule-strip`, rulesA.figure.steps);
    }

    // The melody's own scale, typed in cents (the line-up's "more").
    if (rulesA.melodyScale) {
      await pb.evaluate((cents) => {
        const el = document.getElementById('genre-rules-melody-cents');
        el.value = cents;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, rulesA.melodyScale);
      if ((await pb.evaluate(() => document.getElementById('genre-rules-melody-cents').value)) !== rulesA.melodyScale) fail(slug, 'essence.instrumentation.perTrack.melody.scaleCents', 'the cents were not taken');
    }

    // The bass's articulation (the cells' "more").
    {
      const want = rulesA.articulation;
      const rows = '#genre-rules-fold-bassfeel .rules-articulation-row';
      if (await matchRows(pb, rows, '#genre-rules-fold-bassfeel button.rules-add', 'button.rules-remove', want.length)) {
        for (let i = 0; i < want.length; i++) {
          if (!(await selectIn(pb, `${rows} >> nth=${i} >> select`, want[i]))) fail(slug, `essence.grooveGrammar.articulation[${i}]`, `"${want[i]}" is not offered`);
        }
      } else fail(slug, 'essence.grooveGrammar.articulation', 'could not make the row count match');
    }

    // Every dial: tempo, swing, colour, dissonance, density, hall, the
    // line-up's level / variation / joins-at, the pocket.
    for (const [field, text] of Object.entries(rulesA.dials)) {
      const sel = `#genre-rules [data-field="${field}"]`;
      if (!(await count(pb, sel))) { fail(slug, field, 'no such dial on the blank genre'); continue; }
      const now = (await pb.evaluate(readDialsIn, '#genre-rules'))[field];
      if (now !== text && !(await typeDial(pb, sel, text))) fail(slug, field, 'its readout would not open for typing');
    }

    // The loop's own rule is set where the panel says it is: the Chord editor.
    if (/held as voiced/.test(rulesA.hookWords)) {
      await closeRules(pb);
      await pb.click('#tab-advanced');
      const chance = pb.locator('#hook-rule-host [role="slider"]').first();
      await chance.scrollIntoViewIfNeeded();
      await chance.focus();
      await pb.keyboard.press('Home');
      await pb.keyboard.press('ArrowUp');
      await settle(pb, 300);
      await backToSimple(pb);
      await openRules(pb);
    }

    // Read the panel back BEFORE Apply: what did not take is named here.
    const rulesB = await pb.evaluate(readRulesPanel, WEIGHTED.map(([id]) => id));
    rulesB.dials = await pb.evaluate(readDialsIn, '#genre-rules');
    compareRecipes(slug, rulesA, rulesB, 'entered');

    await pb.click('#genre-rules-done');
    await pb.click('#genre-rules-toggle');
    await settle(pb, 400);
    const applyError = await pb.evaluate(() => { const e = document.getElementById('genre-rules-error'); return e && !e.hidden ? e.textContent : null; });
    if (applyError) fail(slug, 'apply', applyError);
    const draftValue = await pb.evaluate(() => document.getElementById('genre-select').value);
    if (!/^g:u-/.test(draftValue)) fail(slug, 'apply', `Apply did not make a genre of your own (picker reads "${draftValue}")`);
    await closeRules(pb);

    // The melody's Motif rule, where a genre has one.
    if (motifA && motifA.chance !== (await readMotif(pb))?.chance) {
      const chance = pb.locator('.motif-rule-row .vary-knob [role="slider"]').first();
      await chance.scrollIntoViewIfNeeded();
      await chance.focus();
      await pb.keyboard.press('Home');
      for (let i = 0; i < 21 && (await readMotif(pb)).chance !== motifA.chance; i++) await pb.keyboard.press('ArrowUp');
      await selectIn(pb, '#motif-rule-when', motifA.when);
      const now = await readMotif(pb);
      if (JSON.stringify(now) !== JSON.stringify(motifA)) fail(slug, 'essence.instrumentation.perTrack.melody.motifRule', `A ${JSON.stringify(motifA)}, B ${JSON.stringify(now)}`);
    }

    // The voices: each editor, every dial A showed.
    for (const track of TRACKS) {
      const want = editorsA[track];
      if (!want) continue;
      try {
        await openEditor(pb, track);
      } catch (err) {
        fail(slug, `patches.${track}`, `the voice editor would not open: ${String(err.message).split('\n')[0]}`);
        continue;
      }
      // The row's picker names the voice; "· edited" or "· wandering" after
      // it is the live option (its value is __live), still that voice.
      const [voice, voiceLabel] = await pb.evaluate((t) => {
        const s = document.getElementById(`track-voice-${t}`);
        return [s?.value ?? null, s?.selectedOptions[0]?.textContent ?? null];
      }, track);
      if (voice !== want.voice && !(voice === '__live' && String(voiceLabel).startsWith(`${want.voiceLabel} ·`))) {
        fail(slug, `essence.instrumentation.perTrack.${track}.voice`, `the track plays "${voiceLabel}" after Apply, A plays "${want.voiceLabel}"`);
      } else if (voice === '__live') notes.push(`${slug}: after Apply, B's ${track} reads "${voiceLabel}" before any dial is touched`);
      for (const [tab, view] of Object.entries(want.views)) {
        if (track === 'percussion') {
          if (!(await kitTabs(pb)).includes(tab)) { fail(slug, `patches.percussion.${want.voice}.perKind.${tab}`, 'no such kit tab'); continue; }
          await chooseKitTab(pb, tab);
        }
        const scope = `#voice-editor-${track} .patch-controls`;
        const osc2 = await pb.evaluate((s) => document.querySelector(`${s} .osc2-toggle`)?.getAttribute('aria-pressed') ?? null, scope);
        if (view.osc2 !== null && osc2 !== view.osc2) await pb.click(`${scope} .osc2-toggle`);
        const label = `patches.${track}.${want.voice}${tab === 'common' ? '' : `.perKind.${tab}`}`;
        // Type until it reads the same: a dial moved can show or hide another
        // (the filter's type, Osc 2), so a second pass catches those.
        for (let pass = 0; pass < 2; pass++) {
          const now = await pb.evaluate(readDialsIn, scope);
          for (const [field, text] of Object.entries(view.dials)) {
            if (now[field] === undefined) continue;
            if (now[field] !== text && !(await typeDial(pb, `${scope} [data-field="${field}"]`, text)) && pass === 1) {
              fail(slug, `${label}.${field}`, 'its readout would not open for typing');
            }
          }
        }
        const after = await pb.evaluate(readDialsIn, scope);
        for (const [field, text] of Object.entries(view.dials)) {
          if (after[field] === undefined) fail(slug, `${label}.${field}`, `A shows ${text}; B has no such dial`);
          else if (after[field] !== text) fail(slug, `${label}.${field}`, `typed ${text}, the dial reads ${after[field]}`);
        }
      }
      if (track === 'percussion') await chooseKitTab(pb, 'common');
    }
    await backToSimple(pb);

    // Save, and read the saved genre back: the output, not an input.
    await openRules(pb);
    await pb.fill('#genre-rules-name', `Rebuilt ${shown}`);
    await pb.click('#genre-rules-save');
    await settle(pb, 400);
    const saveError = await pb.evaluate(() => { const e = document.getElementById('genre-rules-error'); return e && !e.hidden ? e.textContent : null; });
    if (saveError) fail(slug, 'save', saveError);
    const mine = await pb.evaluate((name) => {
      let list = null;
      try { list = JSON.parse(localStorage.getItem('ambi4:genres')); } catch {}
      return Array.isArray(list) ? list.find((g) => g && g.name === name) || null : null;
    }, `Rebuilt ${shown}`);
    if (!mine) fail(slug, 'save', 'no saved genre under that name');
    saved[slug] = mine;

    // And the saved genre, opened in Rules, reads as A did.
    await openRules(pb);
    const rulesC = await pb.evaluate(readRulesPanel, WEIGHTED.map(([id]) => id));
    rulesC.dials = await pb.evaluate(readDialsIn, '#genre-rules');
    compareRecipes(slug, rulesA, rulesC, 'saved');
    await B.context.close();
  }

  function compareRecipes(slug, a, b, when) {
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    for (const [id, field] of WEIGHTED) if (!same(a.weighted[id], b.weighted[id])) fail(slug, field, `${when}: A ${JSON.stringify(a.weighted[id])}, B ${JSON.stringify(b.weighted[id])}`);
    const pairs = [
      ['essence.chordLanguage.modeNumerals', 'standIns'],
      ['essence.instrumentation.perTrack.*.state/voice', 'lineup'],
      ['essence.chordLanguage.chordsAs', 'chordsAs'],
      ['essence.chordLanguage.progressionGrammar', 'progressions'],
      ['essence.chordLanguage.substitutionRules', 'subs'],
      ['fallbackLists.grooves', 'kit'],
      ['essence.grooveGrammar.anchorPatterns', 'anchors'],
      ['essence.grooveGrammar.syncopationCells', 'cells'],
      ['essence.instrumentation.perTrack.pad.stabs', 'stabs'],
      ['essence.instrumentation.perTrack.melody.scaleCents', 'melodyScale'],
      ['essence.process.arpFigure', 'figure'],
      ['essence.grooveGrammar.articulation', 'articulation'],
      ['essence.chordLanguage.hookRule', 'hookWords'],
    ];
    for (const [field, key] of pairs) if (!same(a[key], b[key])) fail(slug, field, `${when}: A ${JSON.stringify(a[key])}, B ${JSON.stringify(b[key])}`);
    for (const [field, text] of Object.entries(a.dials)) if (b.dials[field] !== text) fail(slug, field, `${when}: A ${text}, B ${b.dials[field]}`);
  }

  // One line the Node half reads; printed before any throw so it always lands.
  console.log(`REBUILD-RESULT ${JSON.stringify({ failures, notes, saved })}`);
  if (failures.length) {
    throw new Error(`rebuild: ${failures.length} value(s) could not be read or entered through the UI:\n  `
      + failures.map((f) => `${f.genre} ${f.field}: ${f.why}`).join('\n  '));
  }
  return { failures: 0, notes, genres: Object.keys(saved) };
}

// ---- the verdict, under Node -------------------------------------------------

async function verdict() {
  const { spawnSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, '..');
  const { compareGenres, compareCompiled } = await import('./fixtures/genre-equivalence.mjs');
  const { VOICES } = await import('../src/scripts/engine-voices.js');

  const run = spawnSync(path.join(root, '.vibe/measure.sh'), ['local', 'drive', path.join(here, 'rebuild-drive.mjs')], {
    cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: process.env,
  });
  const text = `${run.stdout || ''}\n${run.stderr || ''}`;
  const line = text.split('\n').find((l) => l.startsWith('REBUILD-RESULT '));
  if (!line) {
    console.error(text.slice(-4000));
    console.error('rebuild: the drive printed no result');
    process.exit(1);
  }
  const { failures, notes, saved } = JSON.parse(line.slice('REBUILD-RESULT '.length));
  const problems = failures.map((f) => `${f.genre} ${f.field}: ${f.why}`);

  // The editor's own resolution of a patch: FALLBACK_PATCH, the voice's
  // defaults, then the stored patch (index.astro resolveTrackPatch), with the
  // shape keys reduced to one spelling.
  const FALLBACK = {
    source: { osc1: 'sine', osc2: null, mix: 0.5, detune: 4, octave: 0 },
    filter: { type: 'lowpass', cutoff: 2000, q: 0.7, envAmount: 0.3 },
    adsr: { attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.5 },
    sends: { reverb: 0.3, delay: 0.15 },
  };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const merge = (a, b) => {
    if (!isObj(a)) return b === undefined ? structuredClone(a) : structuredClone(b);
    if (!isObj(b)) return structuredClone(a);
    const out = structuredClone(a);
    for (const [k, v] of Object.entries(b)) out[k] = k in out ? merge(out[k], v) : structuredClone(v);
    return out;
  };
  const SHAPE = { sine: 0, triangle: 1, sawtooth: 2, square: 3 };
  const resolve = (track, voice, patch) => {
    const out = merge(merge(FALLBACK, VOICES[track]?.[voice]?.defaults || {}), patch || {});
    for (const n of [1, 2]) {
      const s = out.source?.[`shape${n}`];
      if (s === undefined && typeof out.source?.[`osc${n}`] === 'string') out.source[`shape${n}`] = SHAPE[out.source[`osc${n}`]];
      if (s === undefined && out.source?.[`osc${n}`] === null) out.source[`shape${n}`] = null;
      if (out.source) delete out.source[`osc${n}`];
    }
    return out;
  };
  const near = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : JSON.stringify(a) === JSON.stringify(b));
  const diff = (a, b, at, into) => {
    if (isObj(a) && isObj(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], at ? `${at}.${k}` : k, into);
      return;
    }
    if (!near(a, b)) into.push(`${at}: stock ${JSON.stringify(a)}, rebuilt ${JSON.stringify(b)}`);
  };
  // The genre as written, reduced to what it means: a weight-1 row is a bare
  // value, a number level is a span of one, a percussion patch's sparse
  // perKind is resolved over its common patch.
  const rows = (list) => (Array.isArray(list) ? list.map((e) => (isObj(e) ? { value: String(e.value), weight: Number(e.weight ?? 1) } : { value: String(e), weight: 1 })) : list);
  const span = (v) => (isObj(v) ? [v.min, v.max] : typeof v === 'number' ? [v, v] : v);
  const meaning = (g) => {
    const e = structuredClone(g.essence || {});
    for (const k of ['timeSignatures', 'modes', 'energyArc']) e[k] = rows(e[k]);
    // The anchor patterns are read on the grammar path only (the compiler's
    // percussionDensityDrive); a genre with kit patterns never reads them,
    // and the panel rightly does not show a box nothing reads.
    const kit = Array.isArray(g.fallbackLists?.grooves) && g.fallbackLists.grooves.length > 0;
    if (kit && e.grooveGrammar) delete e.grooveGrammar.anchorPatterns;
    if (e.chordLanguage) {
      if (e.chordLanguage.chordsAs === 'scale') delete e.chordLanguage.chordsAs; // absent means the same
      e.chordLanguage.harmonicRhythm = rows(e.chordLanguage.harmonicRhythm);
      e.chordLanguage.progressionGrammar = rows(e.chordLanguage.progressionGrammar);
      if (isObj(e.chordLanguage.modeNumerals) && !Object.keys(e.chordLanguage.modeNumerals).length) delete e.chordLanguage.modeNumerals;
    }
    const per = e.instrumentation?.perTrack || {};
    for (const spec of Object.values(per)) {
      if ('level' in spec) spec.level = span(spec.level);
      if ('randomness' in spec) spec.randomness = span(spec.randomness);
    }
    const patches = e.instrumentation?.patches || {};
    const resolved = {};
    for (const [track, spec] of Object.entries(per)) {
      if (!spec.voice || spec.state === 'off') continue;
      const p = resolve(track, spec.voice, patches[track]?.[spec.voice]);
      if (isObj(p.perKind)) {
        const common = structuredClone(p);
        delete common.perKind;
        for (const [kind, over] of Object.entries(p.perKind)) p.perKind[kind] = merge(common, over);
      }
      resolved[track] = { [spec.voice]: p };
    }
    if (e.instrumentation) e.instrumentation.patches = resolved;
    // fallbackLists.progressions is read only when no grammar row exists;
    // an empty list and none are the same.
    const lists = structuredClone(g.fallbackLists || {});
    if (Array.isArray(lists.progressions) && !lists.progressions.length) delete lists.progressions;
    return { essence: e, fallbackLists: lists };
  };

  let red = problems.length > 0;
  for (const [slug] of GENRES) {
    const stock = JSON.parse(readFileSync(path.join(root, 'src/data/genres', `${slug}.json`), 'utf8'));
    const rebuilt = saved[slug];
    if (!rebuilt) { problems.push(`${slug}: no rebuilt genre to compare`); red = true; continue; }
    const fields = [];
    diff(meaning(stock), meaning(rebuilt), '', fields);
    for (const f of fields) problems.push(`${slug} field ${f}`);
    // Percussion kinds the stock genre never overrides resolve to common in
    // both, so a kind only the rebuilt one names is not a difference.
    const r = await compareGenres(stock, rebuilt, { seeds: 400, renderSeeds: 6, bars: 16 });
    // A patch the editor wrote holds every field it resolved (the voice's
    // defaults included); the stock file holds only what differs from them.
    // Compiled again with both patches resolved the same way, the two must
    // be identical seed for seed: then they differ in spelling, not sound.
    const resolvedGenre = (g) => {
      const out = structuredClone(g);
      const per = out.essence?.instrumentation?.perTrack || {};
      const patches = out.essence?.instrumentation?.patches || {};
      for (const [track, voices] of Object.entries(patches)) {
        for (const voice of Object.keys(voices || {})) voices[voice] = resolve(track, voice, voices[voice]);
      }
      for (const [track, spec] of Object.entries(per)) {
        if (spec?.voice && !patches[track]?.[spec.voice]) {
          if (!out.essence.instrumentation.patches) out.essence.instrumentation.patches = {};
          out.essence.instrumentation.patches[track] = { ...(out.essence.instrumentation.patches[track] || {}), [spec.voice]: resolve(track, spec.voice, {}) };
        }
      }
      return out;
    };
    const spelled = r.identical ? null : compareCompiled(resolvedGenre(stock), resolvedGenre(rebuilt), { seeds: 400 });
    const identical = r.identical || Boolean(spelled && spelled.compiled.identical);
    console.log(`${slug}: compiled ${r.identical ? 'IDENTICAL' : identical ? 'IDENTICAL once each voice patch is resolved against its voice\'s defaults (the stock file is sparse, the editor writes every field)' : `differs at ${spelled.compiled.diffs.length} path(s)`}; music ${r.equivalent ? 'EQUIVALENT' : 'NOT equivalent'}`);
    if (!identical) {
      for (const d of spelled.compiled.diffs.slice(0, 40)) console.log(`  compiled ${d.path} differs on ${d.count}/400 seeds`);
      problems.push(`${slug}: compiled genre differs at ${spelled.compiled.diffs.map((d) => d.path).join(', ')}`);
    }
    for (const reason of r.reasons) console.log(`  ${reason}`);
    if (!identical || !r.equivalent) red = true;
    if (!r.equivalent) problems.push(`${slug}: not equivalent — ${r.reasons.join('; ')}`);
    if (fields.length) red = true;
  }
  for (const n of notes) console.log(`note: ${n}`);
  if (problems.length) {
    console.log(`\nGAPS (${problems.length}):`);
    for (const p of problems) console.log(`  ${p}`);
  }
  console.log(red ? '\nrebuild: RED' : '\nrebuild: GREEN — both genres rebuilt by hand through the UI, field for field');
  process.exit(red ? 1 : 0);
}

const isMain = typeof process !== 'undefined' && Array.isArray(process.argv) && process.argv[1]
  && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href;
if (isMain) await verdict();
