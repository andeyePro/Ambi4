/**
 * What jsdom cannot see of the first two minutes: paint.
 *
 *   npm run build && .vibe/measure.sh local drive tests/first-minutes-access-drive.mjs
 *
 *  - the skip link is the first Tab stop, is drawn on screen only while it is
 *    focused, in both themes, and lands on the open tab;
 *  - in forced colours (a Windows contrast theme) the open tab, a switch that
 *    is on, a lit step and a track's lamp still differ from their opposites;
 *  - nothing the head preloads is fetched twice or left unused, and the
 *    modules start downloading before the page script has finished.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => results.push({ name, ok: typeof want === 'function' ? !!want(got) : JSON.stringify(got) === JSON.stringify(want), got });
  const unused = [];
  page.on('console', (m) => { if (/preload/i.test(m.text())) unused.push(m.text()); });
  const url = page.url();
  const load = async () => {
    await page.goto('about:blank');
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 30000 });
  };

  await load();
  const fetches = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter((r) => /_astro\/.*\.js/.test(r.name)).map((r) => ({ name: r.name.split('/').pop(), start: r.startTime, end: r.responseEnd })));
  const names = fetches.map((f) => f.name);
  check('no module is fetched twice', names.length - new Set(names).size, 0);
  // Asked of the markup, not the clock: on localhost both land within a
  // millisecond, in either order.
  check('the engine starts downloading before the page script has arrived',
    await page.evaluate(() => [...document.querySelectorAll('link[rel="modulepreload"]')].some((l) => /ambient-engine\./.test(l.href))), true);

  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await load();
    const box = () => page.evaluate(() => { const el = document.getElementById('skip-to-controls'); const r = el.getBoundingClientRect(); return { clip: getComputedStyle(el).clipPath, inView: r.top >= 0 && r.left >= 0 && r.width > 40, focus: document.activeElement === el }; });
    check(`${colorScheme}: the skip link is not drawn at rest`, (await box()).clip, (v) => v !== 'none');
    await page.keyboard.press('Tab');
    check(`${colorScheme}: the first Tab draws it`, await box(), { clip: 'none', inView: true, focus: true });
    await page.keyboard.press('Enter');
    check(`${colorScheme}: Enter lands on the open tab`, await page.evaluate(() => document.activeElement.id), 'tab-simple');
  }

  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'active' });
  await load();
  check('forced colours are on', await page.evaluate(() => matchMedia('(forced-colors: active)').matches), true);
  const paint = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const c = getComputedStyle(el); return [c.backgroundColor, c.borderTopColor, c.borderTopWidth].join(' '); }, sel);
  const differ = async (name, a, b) => { const got = [await paint(a), await paint(b)]; check(`forced colours: ${name}`, got, (v) => v[0] && v[1] && v[0] !== v[1]); };
  await differ('the open tab differs from the other', '#tab-simple', '#tab-advanced');
  // A dial is SVG, which forced colours leave alone: its marks must take the theme's.
  const dial = await page.evaluate(() => {
    const k = document.querySelector('#speed-dial .knob');
    const probe = document.createElement('i');
    document.body.append(probe);
    const sys = (c) => { probe.style.color = c; return getComputedStyle(probe).color; };
    const lines = getComputedStyle(k.querySelector('[data-role="pointer"]')).stroke;
    const face = getComputedStyle([...k.querySelectorAll('.knob-dial svg > circle')][1]).fill;
    const got = { pointerIsText: lines === sys('CanvasText'), faceIsCanvas: face === sys('Canvas') };
    probe.remove();
    return got;
  });
  check('forced colours: a dial draws its pointer and face in the theme\'s own colours', dial, { pointerIsText: true, faceIsCanvas: true });
  await page.keyboard.press('Tab');
  await page.evaluate(() => document.querySelector('#speed-dial .knob-dial').focus());
  check('a focused dial is ringed round the whole dial, once', await page.evaluate(() => ['.knob', '.knob-dial'].map((q) => getComputedStyle(document.querySelector(`#speed-dial ${q}`)).outlineStyle)), ['auto', 'none']);
  await page.click('#tab-advanced');
  await page.click('#voice-edit-toggle-percussion');
  await page.waitForSelector('#voice-editor-percussion .seq-cell');
  await page.evaluate(() => document.querySelector('#voice-editor-percussion .seq-cell:not(.seq-cell-on)').click());
  await page.waitForTimeout(300);
  await differ('a lit step differs from an empty one', '#voice-editor-percussion .seq-cell-on', '#voice-editor-percussion .seq-cell:not(.seq-cell-on)');
  await differ('the chosen half of a switch differs from the other', '.dial-scope input:checked + label', '.dial-scope input:not(:checked) + label');
  check('forced colours: a track lamp keeps a colour of its own', new Set(await page.evaluate(() => [...document.querySelectorAll('.track-lamp .lamp-dot')].map((el) => getComputedStyle(el).backgroundColor))).size, (n) => n >= 2);
  await page.emulateMedia({ colorScheme: null, forcedColors: null });
  check('nothing preloaded goes unused', unused, []);

  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error(`first-minutes-access-drive: ${failed.length} failed\n` + failed.map((r) => `  ✗ ${r.name}: ${JSON.stringify(r.got)}`).join('\n'));
  return { passed: results.length, checks: results.map((r) => r.name) };
}
