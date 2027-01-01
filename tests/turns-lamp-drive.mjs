/**
 * A track on Auto that waits its turn says so, and not as an Off track does —
 *   npm run build && .vibe/measure.sh local drive tests/turns-lamp-drive.mjs
 *
 * 12-Bar Blues, just started: the bass plays and the others have yet to come in.
 * Their rows say "rests", in the room the name has, from a wide window to a small
 * phone; the lamp's words say how much each plays; Stop takes it all away.
 */
export default async function drive(page) {
  const results = [];
  const errors = [];
  const check = (name, ok, got, want) => results.push({ name, ok, got, want });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.evaluate(() => { const s = document.getElementById('genre-select'); s.value = 'g:blues'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => window.__ambi4Engine?.getParams?.()?.genre === 'blues', null, { timeout: 8000 });
  await page.click('#tab-advanced');
  const rows = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.track-row[data-track]')].filter((row) => row.offsetParent).map((row) => {
    const name = row.querySelector('.track-name');
    return [row.dataset.track, { rests: row.hasAttribute('data-rests'), after: getComputedStyle(name, '::after').content, over: name.scrollWidth - name.clientWidth, says: document.getElementById(`track-lamp-${row.dataset.track}`).getAttribute('aria-label') }];
  })));
  const before = await rows();
  check('nobody rests before Play', Object.keys(before).length >= 6 && Object.values(before).every((r) => !r.rests), before, 'no row resting');
  await page.evaluate(() => window.__ambi4Engine.start());
  await page.waitForFunction(() => document.querySelector('.track-row[data-track="pad"][data-rests]'), null, { timeout: 8000 }).catch(() => {});
  for (const [width, height] of [[1280, 800], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const { pad, arp, bass, texture, ...rest } = await rows();
    check(`at ${width}: the pad and arp rest, the bass plays, texture is off`,
      [pad, arp].every((r) => r.rests && r.after === '" rests"') && !bass.rests && bass.after === 'none' && !texture.rests && texture.after.includes('off'),
      { pad, arp, bass, texture }, 'rests, rests, nothing, off');
    check(`at ${width}: every name fits`, [pad, arp, bass, texture, ...Object.values(rest)].every((r) => r.over <= 0), { pad, arp, bass, texture, ...rest }, 'over 0');
    if (width === 1280) check('the arp\u2019s lamp says how much it plays', /Plays about 76% of the piece, in turns.*rests now/.test(arp.says), arp.says, 'Plays about 76%\u2026');
  }
  await page.evaluate(() => window.__ambi4Engine.stop());
  await page.waitForTimeout(800);
  const after = await rows();
  check('stopped, nobody rests', Object.values(after).every((r) => !r.rests), after, 'no row resting');
  check('no errors', errors.length === 0, errors, []);
  return results;
}
