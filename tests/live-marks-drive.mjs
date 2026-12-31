/**
 * Every spread dial shows where it stands while the piece plays.
 *
 *   npm run build && .vibe/measure.sh local drive tests/live-marks-drive.mjs
 *
 * Plays 12-Bar Blues, opens each track's editor, types a spread into every dial
 * that takes one, and looks for the live mark ("now …") on each. Then Rules, whose
 * spreads show what this piece drew from them.
 */
export default async function drive(page) {
  const base = page.url().split('#')[0].split('?')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto('about:blank');
  await page.goto(`${base}#genre=blues`);
  await page.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 30000 });
  await page.waitForTimeout(800);
  // Everybody plays from the first bar, and nobody changes instrument.
  await page.evaluate(() => {
    const E = window.__ambi4Engine;
    const voice = { pad: 'polysaw', arp: 'epiano', melody: 'sync', bass: 'double', percussion: 'acoustic' };
    E.setParams({ tracks: Object.fromEntries(Object.keys(voice).map((id) => [id, { state: 'on', voice: voice[id], voiceRule: null, entersAt: 0 }])) });
  });
  await page.click('#tab-advanced');
  await page.click('#toggle-play');
  await page.waitForTimeout(2500);
  const out = { errors, tracks: {}, missing: [] };
  for (const track of ['melody', 'pad', 'arp', 'bass', 'percussion']) {
    const spread = await page.evaluate(async (id) => {
      const shown = () => { const e = document.getElementById(`voice-editor-${id}`); return e && !e.hidden && e.querySelector('.knob'); };
      if (!shown()) document.getElementById(`voice-edit-toggle-${id}`)?.click();
      for (let i = 0; i < 40 && !shown(); i += 1) await new Promise((r) => setTimeout(r, 100));
      const box = document.getElementById(`voice-editor-${id}`);
      for (const d of box.querySelectorAll('details')) d.open = true;
      const done = [];
      for (const knob of box.querySelectorAll('.knob')) {
        const value = knob.querySelector('.knob-value');
        const slider = knob.querySelector('.knob-dial');
        if (!value || !slider || !knob.offsetParent) continue;
        const [lo, hi] = [Number(slider.getAttribute('aria-valuemin')), Number(slider.getAttribute('aria-valuemax'))];
        if (!(hi > lo)) continue;
        slider.focus();
        for (let i = 0; i < 6; i += 1) slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
        done.push(knob.querySelector('.knob-label')?.textContent);
        slider.blur();
      }
      return done;
    }, track);
    // A mark waits for a note that uses its dial, so give the piece a while.
    const read = () => page.evaluate((id) => {
      const rows = [];
      for (const knob of document.getElementById(`voice-editor-${id}`).querySelectorAll('.knob')) {
        const text = knob.querySelector('.knob-value')?.textContent ?? '';
        if (!knob.offsetParent || !/\S\s?–\s?\S/.test(text)) continue;
        const live = knob.querySelector('.knob-live');
        rows.push([knob.querySelector('.knob-label')?.textContent, text, live && live.style.display !== 'none' ? live.textContent : null]);
      }
      return rows;
    }, track);
    // No glide is played while a track is free to sound several notes at once.
    const waiting = (rows) => rows.filter(([label, , now]) => !now && label !== 'Glide');
    for (let i = 0; i < 30; i += 1) {
      await page.waitForTimeout(1000);
      out.tracks[track] = await read();
      if (out.tracks[track].length > 4 && !waiting(out.tracks[track]).length) break;
    }
    for (const [label, text] of waiting(out.tracks[track])) out.missing.push(`${track}: ${label} ${text}`);
    out.tracks[track].unshift(`${spread.length} dials`);
  }
  // A dial holding one value has nothing more to say.
  out.idle = await page.evaluate(() => [...document.querySelectorAll('.knob')].filter((k) => k.offsetParent
    && k.querySelector('.knob-live')?.textContent && !/\S\s?–\s?\S/.test(k.querySelector('.knob-value')?.textContent ?? '')).map((k) => k.textContent));
  if (out.idle.length) out.missing.push(`one value, yet marked: ${out.idle}`);
  // Rules marks what this piece drew from inside each of the genre's spreads.
  await page.evaluate(() => document.getElementById('genre-rules-toggle')?.click());
  await page.waitForTimeout(2500);
  out.rules = await page.evaluate(() => [...document.querySelectorAll('#genre-rules .knob')]
    .filter((k) => /\S\s?–\s?\S/.test(k.querySelector('.knob-value')?.textContent ?? ''))
    .map((k) => [k.querySelector('.knob-label').firstChild.textContent, k.querySelector('.knob-value').textContent, k.querySelector('.knob-live')?.textContent || null]));
  if (out.rules.length < 2) out.missing.push('Rules has no spread dials');
  for (const [label, text, now] of out.rules) if (!now) out.missing.push(`Rules: ${label} ${text}`);
  if (errors.length || out.missing.length || Object.values(out.tracks).some((rows) => rows.length < 4)) throw new Error(JSON.stringify(out));
  return out;
}
