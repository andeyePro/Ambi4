/**
 * A returning production visitor keeps everything across the upgrade from
 * v0.0.226 (ambi4.work at a3890f7) to the current build.
 *
 * Staging — the drive cannot build, so put the OLD site beside the new one:
 *   git worktree add /tmp/v226 a3890f7 && (cd /tmp/v226 && npm ci && npm run build)
 *   npm run build && cp -R /tmp/v226/dist dist/__v226
 *   .vibe/measure.sh local drive tests/upgrade-226-drive.mjs
 *
 * Without dist/__v226 the drive reports itself skipped, so a sweep stays green.
 *
 * ONE browser context, ONE origin, both builds. While `old` is set, every
 * request to the origin is re-pointed at /__v226/… — the page still believes
 * it is at /, so localStorage and the consent cookie are exactly the ones a
 * person's browser would carry from the old build into the new one. Then the
 * route is dropped and the same tab reloads onto the new build.
 *
 * What a person keeps, made through the OLD build's own UI: consent, every
 * public genre picked in turn, Energy / Tempo / Change moved, a voice edited
 * and saved as their own, a named preset, a genre of their own, favourites
 * with the rest hidden, the Advanced tab, and a share link copied. The new
 * build must boot on that storage with no init failure, hold all of it AT THE
 * ENGINE (getParams), open the old link to the same setup, and play.
 */

// Session bookkeeping and the random seed are not part of "the setup".
// tracks.*.vary is checked separately: v0.0.275 dissolved it into fields.
const LEAF_SKIP = /^(seed|ui|lastTake)(\.|$)|^tracks\.[^.]+\.vary(\.|$)/;

/**
 * v0.0.275 (D8) dissolved each track's `vary` block into the Randomise
 * dials, with a shim that lives forever (src/scripts/spread-dials.js,
 * foldLegacyVary). Written out here from the contract rather than imported,
 * so a shim that drifts from its own documented law fails this drive:
 * null -> the dial is patched to the Randomness macro; an amount -> the
 * dial's value (pan +/-0.5a, timing +/-a, the rest as is) and unpatched.
 */
const VARY_TO_DIAL = { voice: 'voiceWander', volume: 'dynamics', pitch: 'octaveWander', timing: 'timing', pan: 'pan' };
function varyFolded(before, after) {
  const out = [];
  for (const [track, t] of Object.entries(before.tracks || {})) {
    if (!t || !t.vary) continue;
    const now = (after.tracks || {})[track] || {};
    const patch = Array.isArray(now.macroPatch) ? now.macroPatch : [];
    for (const [aspect, raw] of Object.entries(t.vary)) {
      const dial = VARY_TO_DIAL[aspect];
      if (!dial) continue;
      let want;
      if (raw === null) {
        if (!patch.includes(dial)) out.push({ path: `tracks.${track}.vary.${aspect}`, was: null, now: `macroPatch ${JSON.stringify(patch)} lacks ${dial}` });
        continue;
      }
      const a = typeof raw === 'object' ? (raw.min + raw.max) / 2 : raw;
      if (dial === 'pan' || dial === 'timing') {
        want = a === 0 ? 0 : dial === 'pan' ? { min: -0.5 * a, max: 0.5 * a } : { min: -a, max: a };
      } else {
        want = raw;
      }
      const got = now[dial];
      const close = (x, y) => (typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) < 1e-9
        : x && y && typeof x === 'object' && typeof y === 'object' ? close(x.min, y.min) && close(x.max, y.max) : x === y);
      if (!close(want, got) || patch.includes(dial)) {
        out.push({ path: `tracks.${track}.vary.${aspect}`, was: raw, now: { [dial]: got ?? '(missing)', patched: patch.includes(dial) } });
      }
    }
  }
  return out;
}

/** The whole comparison: every leaf, plus the dissolved vary block. */
const changes = (before, after) => [...diff(before, after), ...varyFolded(before, after)];

/** Every leaf path of a JSON value, as path -> value. */
function leaves(value, path = '', out = new Map()) {
  if (value && typeof value === 'object') {
    const keys = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value);
    if (!keys.length) out.set(path, JSON.stringify(value));
    for (const key of keys) leaves(value[key], path ? `${path}.${key}` : String(key), out);
  } else {
    out.set(path, value);
  }
  return out;
}

/** Paths of `before` whose value is different (or gone) in `after`. */
function diff(before, after) {
  const a = leaves(before);
  const b = leaves(after);
  const changed = [];
  for (const [path, value] of a) {
    if (LEAF_SKIP.test(path)) continue;
    const next = b.has(path) ? b.get(path) : '(missing)';
    const same = typeof value === 'number' && typeof next === 'number'
      ? Math.abs(value - next) <= 1e-9 * Math.max(1, Math.abs(value))
      : value === next;
    if (!same) changed.push({ path, was: value, now: next });
  }
  return changed;
}

export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };
  const notes = [];
  const settle = (ms) => page.waitForTimeout(ms);

  const origin = await page.evaluate(() => location.origin);
  const hasOld = await page.evaluate(async () => (await fetch('/__v226/index.html', { method: 'HEAD' })).ok);
  if (!hasOld) return { skipped: 'no dist/__v226 — stage the v0.0.226 build first (see header)' };

  const context = page.context();
  let old = true;
  await context.route(`${origin}/**`, (route) => {
    const url = new URL(route.request().url());
    if (!old || url.pathname.startsWith('/__v226/')) return route.continue();
    return route.continue({ url: `${origin}/__v226${url.pathname}${url.search}` });
  });

  const errors = { old: [], new: [] };
  page.on('console', (msg) => { if (msg.type() === 'error') errors[old ? 'old' : 'new'].push(msg.text().slice(0, 300)); });
  page.on('pageerror', (err) => errors[old ? 'old' : 'new'].push('pageerror: ' + String(err.message).slice(0, 300)));

  const boot = async (url = `${origin}/`) => {
    await page.goto('about:blank');
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForSelector('#generator-app:not([hidden])', { timeout: 20000 }).catch(() => {});
    await settle(1500);
  };
  const params = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__ambi4Engine.getParams())));
  const version = () => page.evaluate(() => (document.body.innerText.match(/v0\.0\.\d+|Ambi4 \d+\.\d+(\.\d+)?( beta \d+)?/i) || [''])[0]);
  const nudge = async (scope, label, key, times) => {
    const knob = page.locator(`${scope} .knob[aria-label="${label}"]`).first();
    await knob.scrollIntoViewIfNeeded();
    // In the page's own world: the old build's .knob is the slider, this one's hands focus to it.
    await knob.evaluate((k) => k.focus());
    for (let i = 0; i < times; i++) { await page.keyboard.press(key); await settle(60); }
    await settle(300);
  };
  const shareUrl = async () => {
    await page.evaluate(() => {
      window.__copied = null;
      navigator.clipboard.writeText = (text) => { window.__copied = text; return Promise.resolve(); };
    });
    await page.click('#preset-share');
    await settle(800);
    return page.evaluate(() => window.__copied);
  };

  // ---- 1. A clean browser on the OLD build --------------------------------
  await context.clearCookies();
  await page.evaluate(() => localStorage.clear());
  await boot();
  check('the old build is the one being served', await version(), 'v0.0.226');
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await settle(300);

  // Every public genre, picked in turn the way a person does.
  const genres = await page.evaluate(() => [...document.querySelectorAll('#genre-select option')]
    .map((o) => ({ value: o.value, text: o.textContent.trim(), disabled: o.disabled }))
    .filter((o) => o.value && !o.disabled));
  for (const g of genres) {
    await page.selectOption('#genre-select', g.value);
    await settle(450);
  }
  notes.push(`old build: picked ${genres.length} genre entries: ${genres.map((g) => g.text).join(' | ')}`);
  const home = genres.find((g) => /deep|house/i.test(g.text)) || genres[0];
  await page.selectOption('#genre-select', home.value);
  await settle(600);

  // Simple dials.
  await page.click('#tab-simple');
  await settle(300);
  await nudge('#panel-simple', 'Energy', 'ArrowUp', 6);
  await nudge('#panel-simple', 'Tempo', 'ArrowDown', 5);
  await nudge('#panel-simple', 'Change', 'ArrowUp', 4);

  // A voice edited, then kept as the person's own.
  await page.click('#tab-advanced');
  await settle(500);
  const editTrack = 'pad';
  await page.click(`#voice-edit-toggle-${editTrack}`).catch(() => {});
  await settle(700);
  const firstVoiceKnob = await page.evaluate((t) => {
    const k = document.querySelector(`#voice-editor-${t} .knob[aria-label]`);
    return k ? k.getAttribute('aria-label') : null;
  }, editTrack);
  if (firstVoiceKnob) await nudge(`#voice-editor-${editTrack}`, firstVoiceKnob, 'ArrowUp', 5);
  notes.push(`old build: edited voice knob "${firstVoiceKnob}" on ${editTrack}`);
  await page.evaluate((t) => {
    const ed = document.getElementById(`voice-editor-${t}`);
    const name = ed && ed.querySelector('.ve-voice-name');
    if (name) { name.value = 'Upgrade Pad'; name.dispatchEvent(new Event('input', { bubbles: true })); }
    ed && ed.querySelector('.ve-save-voice')?.click();
  }, editTrack);
  await settle(500);

  // A genre of their own (Save under the rules popover).
  await page.click('#genre-rules-toggle').catch(() => {});
  await settle(500);
  await page.fill('#genre-rules-name', 'Upgrade Genre').catch(() => {});
  await page.click('#genre-rules-save').catch(() => {});
  await settle(700);
  const ruleError = await page.evaluate(() => {
    const e = document.getElementById('genre-rules-error');
    return e && !e.hidden ? e.textContent.trim() : '';
  });
  if (ruleError) notes.push(`old build: genre save said "${ruleError}"`);
  await page.keyboard.press('Escape');
  await settle(300);

  // Favourites, and the rest hidden.
  await page.click('#genre-favourites-toggle');
  await settle(400);
  await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('#genre-favourites-list input[type="checkbox"]')];
    boxes.slice(0, 3).forEach((b) => { if (!b.checked) b.click(); });
    const hide = document.getElementById('genre-hide-others');
    if (hide && !hide.checked) hide.click();
  });
  await settle(300);
  await page.click('#genre-favourites-done').catch(() => {});
  await settle(400);

  // What is sounding now IS the setup: keep it as a named preset, on Advanced.
  await page.fill('#preset-name', 'Upgrade Preset');
  await page.click('#preset-save');
  await settle(600);
  await page.click('#tab-advanced');
  await settle(500);

  const link = await shareUrl();
  await settle(900); // past every persist debounce
  const oldParams = await params();
  const oldState = await page.evaluate(() => ({
    genreOptions: [...document.querySelectorAll('#genre-select option')].map((o) => o.textContent.trim()),
    presetOptions: [...document.querySelectorAll('#preset-load option')].map((o) => o.textContent.trim()),
    storage: Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])),
    cookie: document.cookie,
  }));
  const stored = Object.fromEntries(Object.entries(oldState.storage).map(([k, v]) => {
    try { return [k, JSON.parse(v)]; } catch { return [k, v]; }
  }));
  check('old build: consent cookie set', /ambi4-consent=granted/.test(oldState.cookie), true);
  check('old build: a named preset is stored', (stored['ambi4:presets'] || []).map((p) => p.name), (v) => v.includes('Upgrade Preset'));
  check('old build: a genre of their own is stored', (stored['ambi4:genres'] || []).map((g) => g.name), (v) => v.includes('Upgrade Genre'));
  check('old build: a voice of their own is stored', (stored['ambi4:voices'] || []).map((g) => g.name), (v) => v.includes('Upgrade Pad'));
  check('old build: favourites + hide stored', stored['ambi4:genre'], (v) => v && v.hideOthers === true && v.favourites.length >= 1);
  check('old build: share link copied', typeof link === 'string' && link.includes('#'), true);
  const storageKeys = Object.keys(oldState.storage).sort();
  notes.push(`old build storage keys: ${storageKeys.join(', ')}`);
  notes.push(`old build share link: ${link}`);
  notes.push(`old STORED percussion.autoThreshold: ${JSON.stringify(stored['ambi4:generator']?.tracks?.percussion?.autoThreshold)}; old ENGINE: ${oldParams.tracks?.percussion?.autoThreshold}`);
  notes.push(`old ENGINE harmony.seed: ${JSON.stringify(oldParams.harmony?.seed)}; stored: ${JSON.stringify(stored['ambi4:generator']?.harmony?.seed)}`);

  // The old build's own reload is the yardstick for "what a returning
  // visitor has": anything the engine held only in memory (a sparse field a
  // previous genre left behind, which the old page never cleared) is gone on
  // ANY reload, upgrade or not, so it is not the upgrade's loss.
  await boot();
  const oldReload = await params();
  const inMemoryOnly = diff(oldParams, oldReload);
  notes.push(`old build, own reload, differs from its live engine in: ${JSON.stringify(inMemoryOnly)}`);

  // ---- 2. The SAME browser, now served the NEW build ----------------------
  old = false;
  await boot();
  check('new build is the one being served', await version(), (v) => Boolean(v) && v !== 'v0.0.226');
  notes.push(`new build version: ${await version()}`);
  const bootState = await page.evaluate(() => ({
    seam: Boolean(window.__ambi4Engine),
    unavailable: (() => { const u = document.getElementById('generator-unavailable'); return u && !u.hidden ? u.textContent.trim() : ''; })(),
    consentAsked: Boolean(document.querySelector('#consent-slot button')),
    genreOptions: [...document.querySelectorAll('#genre-select option')].map((o) => o.textContent.trim()),
    presetOptions: [...document.querySelectorAll('#preset-load option')].map((o) => o.textContent.trim()),
    tab: document.querySelector('.tabs [role="tab"][aria-selected="true"]')?.id,
    storage: Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])),
  }));
  const newBootParams = await params();
  check('new build boots: engine seam present', bootState.seam, true);
  check('new build boots: no fallback text', bootState.unavailable, '');
  check('new build boots: no "Ambi4 init failed"', errors.new.filter((e) => /init failed/i.test(e)), []);
  check('consent is remembered (no ask again)', bootState.consentAsked, false);
  check('the stored setup reaches the ENGINE as the old build itself restores it', changes(oldReload, newBootParams), []);
  check('the Advanced tab is still the open tab', bootState.tab, 'tab-advanced');
  check('the named preset is listed', bootState.presetOptions, (v) => v.some((t) => t.includes('Upgrade Preset')));
  check('their own genre is listed', bootState.genreOptions, (v) => v.some((t) => t.includes('Upgrade Genre')));
  const favs = (stored['ambi4:genre'] || {}).favourites || [];
  const newGenrePrefs = JSON.parse(bootState.storage['ambi4:genre'] || 'null');
  check('favourites + hide-the-rest survive in storage', newGenrePrefs && { f: newGenrePrefs.favourites, h: newGenrePrefs.hideOthers },
    { f: favs, h: true });
  notes.push(`genre list old (${oldState.genreOptions.length}): ${oldState.genreOptions.join(' | ')}`);
  notes.push(`genre list new (${bootState.genreOptions.length}): ${bootState.genreOptions.join(' | ')}`);
  notes.push(`preset list new: ${bootState.presetOptions.join(' | ')}`);
  const lostKeys = storageKeys.filter((k) => !(k in bootState.storage));
  check('no stored key was dropped', lostKeys, []);
  for (const k of storageKeys) {
    if (bootState.storage[k] !== oldState.storage[k]) notes.push(`storage ${k} rewritten by new build (${String(oldState.storage[k]).length} -> ${String(bootState.storage[k]).length} chars)`);
  }
  // Their own voice: still stored, still tagged on the pad, still in its picker.
  const newGen = JSON.parse(bootState.storage['ambi4:generator'] || '{}');
  check('the pad still plays their own voice (stored tag)', newGen.tracks?.pad?.userVoice?.name, stored['ambi4:generator']?.tracks?.pad?.userVoice?.name);
  check('…and its voice is unchanged at the engine', newBootParams.tracks?.pad?.voice, oldParams.tracks?.pad?.voice);
  const padPicker = await page.evaluate(() => [...document.querySelectorAll('select')]
    .filter((sel) => [...sel.options].some((o) => o.textContent.includes('Upgrade Pad')))
    .map((sel) => sel.id || sel.className));
  check('their own voice is offered in a picker', padPicker.length > 0, true);
  // Hide-the-rest still hides: the same genres listed as before, give or
  // take the new build's own fixed entries and the deliberate renames.
  notes.push(`old stored pad userVoice: ${JSON.stringify(stored['ambi4:generator']?.tracks?.pad?.userVoice ?? null)}`);

  // The named preset loads into the engine as saved.
  const presetIndex = await page.evaluate(() => {
    const o = [...document.querySelectorAll('#preset-load option')].find((x) => x.textContent.includes('Upgrade Preset'));
    return o ? o.value : null;
  });
  if (presetIndex !== null) {
    await page.selectOption('#preset-load', presetIndex);
    await settle(900);
    const presetParams = await params();
    // A preset snapshot is the settings tree, not the engine's memory: the
    // in-memory-only leftovers above are not in it on either build.
    check('the named preset loads into the ENGINE as saved',
      changes(oldParams, presetParams).filter((c) => !inMemoryOnly.some((m) => m.path === c.path)), []);
  }

  // Play: audio actually runs.
  await page.click('#toggle-play');
  await settle(2500);
  const level = await page.evaluate(() => new Promise((resolve) => {
    const e = window.__ambi4Engine;
    const a = (e.getOutputAnalyser && e.getOutputAnalyser()) || (e.getMasterAnalyser && e.getMasterAnalyser());
    if (!a) { resolve(null); return; }
    const buf = new Float32Array(a.fftSize);
    let sumSq = 0, n = 0, frames = 0;
    const tick = () => {
      a.getFloatTimeDomainData(buf);
      for (let i = 0; i < buf.length; i++) { sumSq += buf[i] * buf[i]; n++; }
      if (++frames < 120) requestAnimationFrame(tick); else resolve(Math.sqrt(sumSq / n));
    };
    requestAnimationFrame(tick);
  }));
  const rmsDb = level ? 20 * Math.log10(level || 1e-9) : null;
  check('Play: output RMS above -60 dBFS', rmsDb, (v) => v !== null && v > -60);
  notes.push(`output RMS ${rmsDb && rmsDb.toFixed(1)} dBFS`);
  await page.click('#toggle-play');
  await settle(500);

  // ---- 3. The old share link, opened on the new build ---------------------
  const hash = link ? new URL(link).hash : '';
  await boot(`${origin}/${hash}`);
  const linkNew = await params();
  notes.push(`new build link-open harmony.seed: ${JSON.stringify(linkNew.harmony?.seed)}`);
  // KNOWN (reported 2026-12-18, not asserted): a compact link rebuilds its
  // base by compiling origin genre + seed, and the compiler's draw for a seed
  // has moved since v0.0.226 (weighted progression rows, the five/six-note
  // mode fix, genre half-dim) — so the CHORDS (harmony.seed), and for some
  // genres and seeds the key and tempo, can come out different. Asserted:
  // everything else the sender had.
  const linkDiff = changes(oldParams, linkNew);
  const redrawn = linkDiff.filter((c) => /^(harmony\.seed|root|mode|bpm)(\.|$)/.test(c.path));
  notes.push(`KNOWN: old link redraws on the new build: ${JSON.stringify(redrawn)}`);
  check('old share link: same setup as when it was copied (new build), the redraw aside',
    linkDiff.filter((c) => !redrawn.includes(c) && !inMemoryOnly.some((m) => m.path === c.path)), []);

  check('no console errors on the new build', errors.new, []);
  notes.push(`old build console errors: ${errors.old.length ? errors.old.join(' || ') : 'none'}`);

  // ---- 4. Baseline: the same link opened on the OLD build -----------------
  old = true;
  await boot(`${origin}/${hash}`);
  const linkOld = await params();
  notes.push(`old link on OLD build differs from its own source in: ${JSON.stringify(diff(oldParams, linkOld))}`);
  notes.push(`old link: new-build vs old-build open differs in ${changes(linkOld, linkNew).length} leaves: ${JSON.stringify(changes(linkOld, linkNew).slice(0, 12))}`);
  old = false;
  await context.unroute(`${origin}/**`);

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'upgrade-226-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got).slice(0, 3000)}\n      want ${JSON.stringify(r.want)}`).join('\n') +
      '\nNOTES:\n' + notes.join('\n'),
    );
  }
  return { passed: results.length, notes };
}
