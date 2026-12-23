/**
 * Reverb tail parity under stress: fast drags (no rest between them), wheel
 * ticks, typed values, all while sounding, then settle and compare the
 * ENGINE's reverbTail with the readout (capped by the Processor cap). Every
 * reverbTail the page sent to setParams is logged so a failure carries it.
 *
 *   npm run build && .vibe/measure.sh local drive tests/reverb-tail-stress-drive.mjs
 */
const sleep = (page, ms) => page.waitForTimeout(ms);

const centre = (page, slotId) =>
  page.evaluate((id) => {
    const slot = document.getElementById(id);
    const k = slot?.querySelector('.knob') || slot;
    if (!k) return null;
    k.scrollIntoView({ block: 'center' });
    const r = k.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, slotId);

async function dragDial(page, slotId, dx, dy, steps = 12) {
  const c = await centre(page, slotId);
  if (!c) return false;
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(c.x + Math.round((dx * i) / steps), c.y + Math.round((dy * i) / steps));
  }
  await page.mouse.up();
  await sleep(page, 350);
  return true;
}

/** Click-to-type: open the readout's editor, type, Enter. */
async function typeInto(page, slotId, text) {
  const ok = await page.evaluate((id) => {
    const v = document.getElementById(id)?.querySelector('.knob-value');
    if (!v) return false;
    v.scrollIntoView({ block: 'center' });
    v.click();
    return true;
  }, slotId);
  if (!ok) return false;
  await sleep(page, 100);
  const has = await page.evaluate((id) => {
    const i = document.getElementById(id)?.querySelector('input.knob-value-edit');
    if (!i) return false;
    i.focus();
    i.select();
    return true;
  }, slotId);
  if (!has) return false;
  await page.keyboard.type(String(text));
  await page.keyboard.press('Enter');
  await sleep(page, 350);
  return true;
}

const readout = (page, slotId) =>
  page.evaluate((id) => document.getElementById(id)?.querySelector('.knob')?.querySelector('.knob-dial')?.getAttribute('aria-valuetext') ?? null, slotId);

const numberIn = (text) => {
  const m = /-?[\d.]+/.exec(text || '');
  return m ? Number(m[0]) : NaN;
};

const engine = (page) =>
  page.evaluate(() => {
    const p = window.__ambi4Engine.getParams();
    return {
      bpm: p.bpm,
      bpmSpan: p.spans?.bpm ?? null,
      reverbTail: p.reverbTail,
      drive: p.drive ?? 0,
      root: p.root,
      mode: p.mode,
      genre: p.genre,
      landing: p.tempoLanding,
    };
  });

const openFoldFor = async (page, selector) => {
  const more = await page.evaluate((s) => (typeof window.__ambi4FoldMore === 'function' ? window.__ambi4FoldMore(s) : null), selector);
  if (more) {
    await page.click(more);
    await sleep(page, 150);
  }
};

const pickGenre = async (page, value) => {
  await page.evaluate((v) => {
    const sel = document.getElementById('genre-select');
    sel.value = v;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await sleep(page, 700);
};

const pinGenre = async (page, slug) => {
  await pickGenre(page, `g:${slug}`);
  return page
    .waitForFunction((s) => window.__ambi4Engine?.getParams?.()?.genre === s, slug, { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
};

const timers = (page) =>
  page.evaluate(() => ({
    hidden: document.getElementById('timers-popover').hidden,
    focusInside: document.getElementById('timers-popover').contains(document.activeElement),
    sleepChip: document.getElementById('sleep-chip').textContent,
    countdown: document.getElementById('sleep-countdown').textContent,
  }));

const leaveGuard = (page) =>
  page.evaluate(() => {
    const g = document.getElementById('leave-guard');
    return g ? g.querySelector('#leave-guard-title')?.textContent || 'open' : null;
  });


async function fastDrag(page, slotId, dx, dy, steps) {
  const c = await centre(page, slotId);
  if (!c) return false;
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(c.x + Math.round((dx * i) / steps), c.y + Math.round((dy * i) / steps));
  await page.mouse.up();
  return true;
}

export default async function drive(page) {
  const results = [];
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e && e.message ? e.message : String(e))));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const url = page.url();
  await page.goto('about:blank');
  await page.goto(url);
  await page.waitForFunction(() => !!window.__ambi4Engine, { timeout: 15000 });
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await sleep(page, 300);
  await pinGenre(page, 'synthwave');
  await page.click('#tab-advanced');
  await sleep(page, 400);
  await openFoldFor(page, '#reverb-tail-dial .knob');
  await page.evaluate(() => {
    const e = window.__ambi4Engine;
    const real = e.setParams.bind(e);
    window.__rtLog = [];
    e.setParams = (p) => { if (p && 'reverbTail' in p) window.__rtLog.push(p.reverbTail); return real(p); };
    // The governor's tier cap (Eco 1, Low 2, Med 4, Full 6) moves while the
    // drive runs (Auto tier follows the machine's load), and the page re-pushes
    // min(asked, cap) each time. So the cap is a moving part, logged here.
  });
  await page.click('#toggle-play');
  await sleep(page, 1500);
  // The cap the Processor applies: read it by typing a huge value once.
  await typeInto(page, 'reverb-tail-dial', '99');
  const cap = (await engine(page)).reverbTail;
  results.push({ name: 'cap', got: cap });
  const capsSeen = new Set([cap]);
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let round = 0; round < 12; round++) {
    await page.evaluate(() => { window.__rtLog.length = 0; });
    const kinds = [];
    const n = 4 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const k = Math.floor(rnd() * 4);
      kinds.push(k);
      if (k === 0) await fastDrag(page, 'reverb-tail-dial', 0, Math.round((rnd() - 0.5) * 120), 3 + Math.floor(rnd() * 5));
      else if (k === 1) {
        const c = await centre(page, 'reverb-tail-dial');
        await page.mouse.move(c.x, c.y);
        for (let j = 0; j < 1 + Math.floor(rnd() * 4); j++) await page.mouse.wheel(0, rnd() < 0.5 ? -100 : 100);
      } else if (k === 2) await typeInto(page, 'reverb-tail-dial', (Math.round(rnd() * 70) / 10).toFixed(1));
      else await dragDial(page, 'reverb-tail-dial', 0, i % 2 ? 50 : -50, 6);
    }
    const text = await readout(page, 'reverb-tail-dial');
    const nowCap = await page.evaluate((f) => window.__ambi4Governor?.stats?.()?.budget?.reverbSeconds ?? f, cap);
    const caps = [nowCap];
    const want = Math.min(numberIn(text), nowCap);
    const settled = await page
      .waitForFunction((w) => Math.abs(window.__ambi4Engine.getParams().reverbTail - w) < 1e-9, want, { timeout: 1500 })
      .then(() => true).catch(() => false);
    const eng = (await engine(page)).reverbTail;
    caps.forEach((c) => capsSeen.add(c));
    results.push({ round, kinds: kinds.join(''), text, eng, cap: nowCap, ok: settled, sent: settled ? undefined : await page.evaluate(() => window.__rtLog.slice(-12)) });
  }
  const bad = results.filter((r) => r.ok === false);
  const out = { cap, capsSeen: [...capsSeen], rounds: results.length - 1, bad, errors, all: results.slice(1).map((r) => `${r.kinds}:${r.text}/${r.eng}@${r.cap}`) };
  if (bad.length || errors.length) throw new Error('reverb-tail-stress: ' + JSON.stringify(out));
  return out;
}
