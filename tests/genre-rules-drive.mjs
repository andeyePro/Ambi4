/**
 * The genre's rules are on screen as CONTROLS, editable, and edits reach the
 * ENGINE (v0.0.161 — his 133 "the genre rules are still horribly text based"
 * and his 130 "the user should be able to edit create and zero all rules").
 *
 *   npm run build && .vibe/measure.sh local drive tests/genre-rules-drive.mjs
 *
 * Chords are chips (a native select each), patterns are tap-grids, every rule
 * carries a ×, every section an add — and the panel now shows the
 * SUBSTITUTION rules too, which is where his 130's dead-rule find lived. The
 * compiler is pure and seed-deterministic, so the drive also proves the
 * same-dice promise: bpm and time signature survive a rules edit untouched.
 * Every assertion that matters lands at the engine seam, not the readout.
 */

export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };

  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.waitForTimeout(200);

  // Pin Synthwave through the UI, verified at the engine (the spread drive's
  // hard-learned lesson: an unverified pin is a run on the random draw).
  await page.evaluate(() => {
    const sel = document.getElementById('genre-select');
    const opt = [...sel.options].find((o) => o.value === 'g:synthwave');
    if (opt) {
      sel.value = opt.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  const pinned = await page
    .waitForFunction(() => window.__ambi4Engine?.getParams?.()?.genre === 'synthwave', { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check('Synthwave pinned at the engine', pinned, (v) => v === true);

  const engineView = () =>
    page.evaluate(() => {
      const p = window.__ambi4Engine.getParams();
      const seqs = p.tracks?.percussion?.sequencers || [];
      const lanes = seqs[0]?.steps;
      const laneArrays = Array.isArray(lanes) ? { only: lanes } : lanes || {};
      const counts = {};
      for (const [key, arr] of Object.entries(laneArrays)) {
        counts[key] = (arr || []).filter((s) => s && s.on === true).length;
      }
      return {
        bpm: p.bpm,
        timeSignature: p.timeSignature,
        seed: p.harmony?.seed ?? null,
        kitSequencers: seqs.length,
        kitOnCounts: counts,
      };
    });

  const before = await engineView();

  const panelState = () =>
    page.evaluate(() => {
      const chipRows = [...document.querySelectorAll('#genre-rules-progressions-ui .rules-row')]
        .map((row) => [...row.querySelectorAll('select.rule-chip:not(.rule-length)')].map((s) => s.value));
      const subRows = [...document.querySelectorAll('#genre-rules-subs-ui .rules-row')]
        .map((row) => {
          const chips = [...row.querySelectorAll('select.rule-chip')].map((s) => s.value);
          return chips; // [from, to, prob%]
        });
      const kitBlocks = [...document.querySelectorAll('#genre-rules-anchors-ui .rules-block')]
        .map((block) => {
          const lanes = {};
          for (const row of block.querySelectorAll('.rules-row')) {
            const label = row.querySelector('.rules-lane-label')?.textContent;
            if (!label) continue;
            const cells = [...row.querySelectorAll('.rule-step')];
            if (cells.length) {
              lanes[label] = cells.map((c) => (c.getAttribute('aria-pressed') === 'true' ? 'x' : '-')).join('');
            }
          }
          return lanes;
        });
      return {
        toggleHidden: document.getElementById('genre-rules-toggle')?.hidden,
        toggleText: document.getElementById('genre-rules-toggle')?.textContent,
        errorHidden: document.getElementById('genre-rules-error')?.hidden,
        optionLabel: [...document.getElementById('genre-select').options]
          .find((o) => o.value === 'g:synthwave')?.textContent,
        chipRows,
        subRows,
        kitBlocks,
      };
    });

  let state = await panelState();
  check('the Rules button shows once a genre is active', state.toggleHidden, false);

  const ensureRulesOpen = async () => {
    const hidden = await page.evaluate(() => document.getElementById('genre-rules').hidden);
    if (hidden) {
      await page.click('#genre-rules-toggle');
      await page.waitForTimeout(250);
    }
  };

  await ensureRulesOpen();
  state = await panelState();
  check('the genre’s own chord grammar renders as chips',
    state.chipRows[0], ['i', 'VI', 'III', 'VII']);
  check('…its substitution rules render as rules (his 130’s hidden layer, on screen)',
    state.subRows[0], ['III', 'v', '15']);
  check('…and its kit pattern renders as a tap-grid, lane by lane',
    state.kitBlocks[0]?.low, 'x-------x-----x-');

  // EDIT the kit down to one kick per bar with the controls a person has:
  // tap the low lane's two later hits off, and × the mid and high lanes away
  // (removing a lane IS his "zero" for that rule). Apply. The kit the engine
  // holds must be re-drawn from THAT pattern, while bpm and time signature
  // keep their draw.
  const tapLow = async (step) => {
    await page.evaluate((n) => {
      const block = document.querySelector('#genre-rules-anchors-ui .rules-block');
      for (const row of block.querySelectorAll('.rules-row')) {
        if (row.querySelector('.rules-lane-label')?.textContent === 'low') {
          row.querySelectorAll('.rule-step')[n]?.click();
        }
      }
    }, step);
    await page.waitForTimeout(120);
  };
  await tapLow(8);
  await tapLow(14);
  for (const lane of ['mid', 'high']) {
    await page.evaluate((which) => {
      const block = document.querySelector('#genre-rules-anchors-ui .rules-block');
      for (const row of block.querySelectorAll('.rules-row')) {
        if (row.querySelector('.rules-lane-label')?.textContent === which) {
          [...row.querySelectorAll('button')]
            .find((b) => (b.getAttribute('aria-label') || '').startsWith('Remove the'))?.click();
        }
      }
    }, lane);
    await page.waitForTimeout(120);
  }
  await page.click('#genre-rules-done');
  await page.click('#genre-rules-toggle');
  await page.waitForTimeout(600);

  const after = await engineView();
  state = await panelState();
  check('the edit compiled without error', state.errorHidden, true);
  check('ONE kit sequencer — the single pattern is the whole groove pool', after.kitSequencers, 1);
  const lowKey = Object.keys(after.kitOnCounts).find((k) => /low|only/.test(k)) || Object.keys(after.kitOnCounts)[0];
  check('the low lane carries exactly the one hit left standing', after.kitOnCounts[lowKey], 1);
  check('bpm survived the edit (same dice)', after.bpm, before.bpm);
  check('time signature survived the edit (same dice)', after.timeSignature, before.timeSignature);
  check('the button says the rules are edited', /edited/.test(state.toggleText || ''), (v) => v === true);
  // v0.0.206: one "· edited" for rules or sound (it read "· edited rules").
  check('the picker says so too', / · edited/.test(state.optionLabel || ''), (v) => v === true);

  // ZERO the substitutions (his Ambient dead-rule case: rules you can now
  // see, and delete). Apply, reopen, and the EMPTY list must round-trip —
  // an emptied section stays empty rather than falling back to the genre's.
  await ensureRulesOpen();
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      [...document.querySelectorAll('#genre-rules-subs-ui .rules-row button')]
        .find((b) => (b.getAttribute('aria-label') || '').startsWith('Remove substitution'))?.click();
    });
    await page.waitForTimeout(100);
  }
  await page.click('#genre-rules-done');
  await page.click('#genre-rules-toggle');
  await page.waitForTimeout(600);
  await page.click('#genre-rules-toggle'); // close
  await page.waitForTimeout(200);
  await ensureRulesOpen();                 // reopen rebuilds from storage
  state = await panelState();
  check('zeroed substitutions STAY zero after a close and reopen', state.subRows.length, 0);

  // CREATE: a chord edit through the chips — every row but the first goes,
  // and the first becomes i i i i. A one-chord grammar can only ever seed
  // degree 1 (token "i" = scale degree index 0) at the ENGINE.
  const rowsNow = state.chipRows.length;
  for (let r = rowsNow - 1; r >= 1; r--) {
    await page.evaluate((idx) => {
      const rows = [...document.querySelectorAll('#genre-rules-progressions-ui .rules-row')];
      [...rows[idx].querySelectorAll('button')]
        .find((b) => (b.getAttribute('aria-label') || '').startsWith('Remove progression'))?.click();
    }, r);
    await page.waitForTimeout(100);
  }
  for (let c = 0; c < 4; c++) {
    await page.evaluate((ci) => {
      const row = document.querySelector('#genre-rules-progressions-ui .rules-row');
      const chips = [...row.querySelectorAll('select.rule-chip:not(.rule-length)')];
      const chip = chips[ci];
      if (chip) {
        chip.value = 'i';
        chip.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, c);
    await page.waitForTimeout(100);
  }
  await page.click('#genre-rules-done');
  await page.click('#genre-rules-toggle');
  await page.waitForTimeout(600);
  const seeded = await engineView();
  const degreesOnly = (seed) =>
    Array.isArray(seed) ? seed.map((s) => (typeof s === 'object' && s !== null ? s.degree : s)) : null;
  const seedDegrees = degreesOnly(seeded.seed);
  check(
    'a one-chord grammar seeds a one-degree loop at the ENGINE',
    !!seedDegrees && seedDegrees.length > 0 && seedDegrees.every((d) => d === 0),
    (v) => v === true
  );

  // Back to the genre's rules: the kit refills, the labels drop their marker.
  await ensureRulesOpen();
  await page.click('#genre-rules-reset');
  await page.waitForTimeout(600);
  const resetView = await engineView();
  state = await panelState();
  check('reset restores the genre’s own kit density', resetView.kitOnCounts[lowKey] > 1, (v) => v === true);
  check('…and the edited marker is gone', /edited/.test(state.toggleText || ''), (v) => v === false);
  check('…and the substitutions are the genre’s own three again', state.subRows.length, 3);

  // v0.0.149 (his 124): the rules decide what is PLAYED; the voice editor
  // decides how it SOUNDS. Asserted at the ENGINE either side of an Apply.
  await ensureRulesOpen();
  const kept = await page.evaluate(async () => {
    const engine = window.__ambi4Engine;
    const before2 = engine.getParams();
    const track = 'pad';
    const voices = [...document.querySelectorAll(`#track-voice-${track} option`)].map((o) => o.value);
    // Not the __live sentinel: the page ignores it by design, so picking it
    // would make this assert that nothing changed and then congratulate itself.
    const other = voices.find((v) => v && !v.startsWith('__') && v !== before2.tracks[track].voice) || null;
    if (!other) return { skipped: 'only one pad voice' };
    const select = document.getElementById(`track-voice-${track}`);
    select.value = other;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    // v0.0.206: a dial is set the way a person sets it — typed into the
    // editor's readout, so it lands in the PAGE's settings as well as the
    // engine. (This used to poke the engine directly; every load now states
    // the engine's patches outright, so an engine-only patch is gone on Apply,
    // exactly as an edit the page never saw should be.)
    const toggle = document.getElementById(`voice-edit-toggle-${track}`);
    const editor = document.getElementById(`voice-editor-${track}`);
    if (editor && editor.hidden) toggle.click();
    for (let i = 0; i < 40 && !document.querySelector(`#voice-editor-${track} .patch-controls .knob-cell[data-field="adsr.release"] .knob-value`); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const cell = document.querySelector(`#voice-editor-${track} .patch-controls .knob-cell[data-field="adsr.release"]`);
    cell?.querySelector('.knob-value')?.click();
    const box = cell?.querySelector('.knob-value-edit');
    if (box) {
      box.value = '8.12';
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 200));
    const releaseOf = (p) => {
      const v = p?.[track]?.[other]?.adsr?.release;
      return v && typeof v === 'object' ? v.min : (v ?? null);
    };
    const mine = {
      was: before2.tracks[track].voice,
      asked: other,
      voice: engine.getParams().tracks[track].voice,
      release: releaseOf(engine.getParams().patches),
    };
    if (document.getElementById('genre-rules').hidden) document.getElementById('genre-rules-toggle').click();
    await new Promise((r) => setTimeout(r, 400));
    const tempo = document.querySelector('#genre-rules-tempo-ui .rules-dial[data-field="essence.bpm"]');
    tempo?.querySelector('.knob-value')?.click();
    const tempoBox = tempo?.querySelector('.knob-value-edit');
    if (tempoBox) {
      tempoBox.value = '97-97';
      tempoBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 900)); // played as made, no button
    const after2 = engine.getParams();
    return {
      mine,
      voiceAfter: after2.tracks[track].voice,
      releaseAfter: releaseOf(after2.patches),
      redrawn: after2.bpm === 97,
    };
  });
  if (kept.skipped) {
    check(`the pad voice list is long enough to test with (${kept.skipped})`, false, (v) => v === true);
  } else {
    check(`the voice really changed first (${kept.mine.was} → ${kept.mine.asked})`,
      kept.mine.voice, kept.mine.asked);
    check('Apply keeps the voice you chose', kept.voiceAfter, kept.mine.asked);
    check('the dial was set first', kept.mine.release, (v) => Math.abs(Number(v) - 8.12) < 0.05);
    check('…and the dial you set on it', kept.releaseAfter, (v) => Math.abs(Number(v) - 8.12) < 0.05);
    check('…after an edit that really re-drew the piece', kept.redrawn, true);
  }

  // ---- 2026-11-06 hunt: an Apply of NOTHING changes nothing ----------------
  // Deep House carries per-track keys the form does not model (the melody's
  // densityScale); they were dropped, the untouched row compared as changed,
  // and the melody's density went 0.2 → 1. Deep House is not on the public
  // list, so it is picked the way Surprise me can land on it: by its value.
  await page.evaluate(() => { const d = document.getElementById('genre-rules'); if (d && !d.hidden) document.getElementById('genre-rules-toggle')?.click(); });
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const sel = document.getElementById('genre-select');
    if (![...sel.options].some((o) => o.value === 'g:deep-house')) {
      const o = document.createElement('option');
      o.value = 'g:deep-house';
      o.textContent = 'Deep House';
      sel.append(o);
    }
    sel.value = 'g:deep-house';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // The voices edited above put up the leave-guard: move on.
  await page.waitForTimeout(400);
  await page.evaluate(() => { const b = document.querySelector('.leave-guard-move, [data-action="leave-guard-move"], button#leave-guard-move'); if (b) b.click(); });
  const onDeep = await page
    .waitForFunction(() => window.__ambi4Engine?.getParams?.()?.genre === 'deep-house', { timeout: 5000 })
    .then(() => true).catch(() => false);
  check('Deep House is playing', onDeep, true);
  if (onDeep) {
    await page.waitForTimeout(400);
    const tracksBefore = await page.evaluate(() => JSON.stringify(window.__ambi4Engine.getParams().tracks));
    await ensureRulesOpen();
    await page.click('#genre-rules-done');
    await page.click('#genre-rules-toggle');
    await page.waitForTimeout(900);
    const tracksAfter = await page.evaluate(() => JSON.stringify(window.__ambi4Engine.getParams().tracks));
    const changed = (() => {
      const a = JSON.parse(tracksBefore); const b = JSON.parse(tracksAfter);
      // A busy machine turns these two down by itself (scaledLevel).
      for (const t of [a, b]) for (const id of ['arp', 'texture']) delete t[id]?.level;
      return Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k}: ${Object.keys({ ...a[k], ...b[k] }).filter((f) => JSON.stringify(a[k][f]) !== JSON.stringify(b[k][f])).map((f) => `${f} ${JSON.stringify(a[k][f])} -> ${JSON.stringify(b[k][f])}`)}`);
    })();
    check('an Apply with nothing touched changes no track (Deep House)', changed, []);

    // A repeated name is refused, not saved as a second identical entry.
    const saveTwice = await page.evaluate(async () => {
      const name = document.getElementById('genre-rules-name');
      const save = document.getElementById('genre-rules-save');
      const count = () => [...document.getElementById('genre-select').options].filter((o) => o.textContent === 'Twice named').length;
      name.value = 'Twice named';
      save.click();
      await new Promise((r) => setTimeout(r, 600));
      const first = count();
      name.value = 'Twice named';
      save.click();
      await new Promise((r) => setTimeout(r, 600));
      return { first, second: count(), said: document.getElementById('genre-rules-save-info')?.textContent || document.getElementById('dial-confirm')?.textContent || '' };
    });
    check('Save genre under a name you already use is refused', [saveTwice.first, saveTwice.second], [1, 1]);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'genre-rules-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n'),
    );
  }
  return { passed: results.length };
}
