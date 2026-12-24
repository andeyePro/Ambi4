/**
 * The modulation graph's error states, at a share link's ARRIVAL — run with:
 *   npm run build && node tests/routing-link-page.mjs
 *
 * The engine has refused a routing edge it cannot honour since v0.0.211 (an
 * unknown source such as a newer build's lfo.2, a destination off the walk-key
 * grammar, malformed, past the 64-edge cap) and REPORTS it — routingRefusals()
 * and a `routing-refused` event — but nothing on screen listened. A link
 * carrying such a connection played without it and said nothing, which is the
 * quiet mangling the share schema stamp exists to prevent. An edge naming a
 * track the piece does not have is kept but inert (v0.0.170) — the same
 * silence. Per boot:
 *   - the page boots;
 *   - the ENGINE holds exactly the edges it can (the refused ones are gone,
 *     the inert one is kept as the contract says);
 *   - the share note says how many of the link's connections cannot work
 *     here, counted per reason, naming an unknown source;
 *   - a link whose every connection arrives says nothing about them.
 *
 * Boot machinery: hostile-link.mjs's (about:blank first, a fresh JSDOM per
 * boot, the shared prefs Map emptied between them — CLAUDE.md "Traps").
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from './lib/jsdom.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(repoRoot, 'dist');
const indexHtml = join(distDir, 'index.html');
if (!existsSync(indexHtml)) {
  console.error('routing-link-page: dist/index.html is missing — run `npm run build` first.');
  process.exit(1);
}
const html = readFileSync(indexHtml, 'utf8');
const scriptMatch = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html);
if (!scriptMatch) {
  console.error('routing-link-page: no module script in dist/index.html');
  process.exit(1);
}
const bundlePath = join(distDir, scriptMatch[1].replace(/^\//, ''));

// Determinism: the opening genre and every seed come from Math.random.
let rngState = 0x0badf00d;
Math.random = () => {
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// "Ambi4 init failed" is a console.error from the bundle, which runs in this
// realm: catch it here.
const consoleErrors = [];
const realError = console.error.bind(console);
{
  const original = realError;
  console.error = (...args) => {
    const line = args.map((a) => (a && a.message ? a.message : String(a))).join(' ');
    consoleErrors.push(line);
    if (process.env.ROUTING_LINK_VERBOSE === '1') original(...args);
  };
}

// --------------------------------------------------------------------------
// Stubs (share-roundtrip's)
// --------------------------------------------------------------------------
function stubCanvasContext() {
  const noop = () => {};
  return new Proxy({ canvas: null, measureText: () => ({ width: 0 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }) }, {
    get: (target, key) => (key in target ? target[key] : noop),
    set: (target, key, value) => { target[key] = value; return true; },
  });
}
function stubAudioParam(value = 0) {
  const param = { value, defaultValue: value };
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime',
    'setValueCurveAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime']) param[m] = () => param;
  return param;
}
function stubAudioNode(extra = {}) {
  const node = { connect: () => node, disconnect: () => {}, addEventListener: () => {}, removeEventListener: () => {}, ...extra };
  return node;
}
class StubAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.baseLatency = 0.01;
    this.outputLatency = 0.02;
    this.destination = stubAudioNode({ channelCount: 2 });
    this.listener = {};
  }
  createGain() { return stubAudioNode({ gain: stubAudioParam(1) }); }
  createOscillator() {
    return stubAudioNode({ frequency: stubAudioParam(440), detune: stubAudioParam(0), type: 'sine', start() {}, stop() {}, setPeriodicWave() {} });
  }
  createBufferSource() {
    return stubAudioNode({ buffer: null, playbackRate: stubAudioParam(1), detune: stubAudioParam(0), loop: false, start() {}, stop() {} });
  }
  createBiquadFilter() {
    return stubAudioNode({ type: 'lowpass', frequency: stubAudioParam(350), Q: stubAudioParam(1), gain: stubAudioParam(0), detune: stubAudioParam(0) });
  }
  createStereoPanner() { return stubAudioNode({ pan: stubAudioParam(0) }); }
  createPanner() { return stubAudioNode({ positionX: stubAudioParam(0) }); }
  createDelay() { return stubAudioNode({ delayTime: stubAudioParam(0) }); }
  createConvolver() { return stubAudioNode({ buffer: null, normalize: true }); }
  createDynamicsCompressor() {
    return stubAudioNode({ threshold: stubAudioParam(-24), knee: stubAudioParam(30), ratio: stubAudioParam(12),
      attack: stubAudioParam(0.003), release: stubAudioParam(0.25), reduction: 0 });
  }
  createWaveShaper() { return stubAudioNode({ curve: null, oversample: 'none' }); }
  createAnalyser() {
    return stubAudioNode({ fftSize: 2048, frequencyBinCount: 1024, smoothingTimeConstant: 0.8, minDecibels: -100, maxDecibels: -30,
      getByteTimeDomainData: (a) => a.fill(128), getFloatTimeDomainData: (a) => a.fill(0),
      getByteFrequencyData: (a) => a.fill(0), getFloatFrequencyData: (a) => a.fill(-100) });
  }
  createMediaStreamDestination() { return stubAudioNode({ stream: { getTracks: () => [] } }); }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (i) => data[i] };
  }
  createPeriodicWave() { return {}; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
  addEventListener() {}
  removeEventListener() {}
}

const passthrough = [
  'window', 'document', 'navigator', 'location', 'history', 'localStorage',
  'sessionStorage', 'getComputedStyle', 'matchMedia', 'requestAnimationFrame',
  'cancelAnimationFrame', 'HTMLElement', 'HTMLCanvasElement', 'Element', 'Node',
  'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'PointerEvent',
  'CSS', 'DOMParser', 'Image', 'Blob', 'URL', 'AudioContext',
];
function adoptGlobals(win) {
  for (const key of passthrough) {
    if (win[key] !== undefined) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: win[key] });
    }
  }
  globalThis.self = win;
}

const clipboard = { text: '' };
function installClipboard(win) {
  const stub = { writeText: (text) => { clipboard.text = String(text); return Promise.resolve(); } };
  try {
    win.navigator.clipboard = stub;
    if (win.navigator.clipboard !== stub) throw new Error('read-only');
  } catch {
    Object.defineProperty(win.navigator, 'clipboard', { configurable: true, value: stub });
  }
}

async function waitUntil(check, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return check();
}

let bootCount = 0;
/**
 * A fresh jsdom on `url` (after about:blank, so a fragment-only change can
 * never be a same-document navigation), the bundle imported under a query of
 * its own. Resolves to { win, failed } — failed names why the page did not
 * come up, rather than throwing, so one dead boot does not hide the rest.
 */
async function boot(url, label) {
  new JSDOM('', { url: 'about:blank' }).window.close();
  const dom = new JSDOM(html, { url, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const contexts = new WeakMap();
  win.HTMLCanvasElement.prototype.getContext = function getContext() {
    let ctx = contexts.get(this);
    if (!ctx) { ctx = stubCanvasContext(); ctx.canvas = this; contexts.set(this, ctx); }
    return ctx;
  };
  win.HTMLCanvasElement.prototype.toDataURL = () => 'data:,';
  win.AudioContext = StubAudioContext;
  win.OfflineAudioContext = undefined;
  win.devicePixelRatio = 1;
  installClipboard(win);
  adoptGlobals(win);
  bootCount += 1;
  const errorsBefore = consoleErrors.length;
  await import(`${pathToFileURL(bundlePath).href}?routing-link-page-${bootCount}-${label}`);
  const booted = await waitUntil(() => {
    const el = win.document.getElementById('generator-app');
    const un = win.document.getElementById('generator-unavailable');
    return (Boolean(el) && el.dataset.parts === 'ready' && Boolean(win.__ambi4Engine)) || (un && !un.hidden);
  }, 30000);
  const reasons = [];
  const app = win.document.getElementById('generator-app');
  const un = win.document.getElementById('generator-unavailable');
  if (!booted || !app || app.hidden) reasons.push('#generator-app never unhid');
  if (un && !un.hidden) reasons.push(`fallback showing: ${un.textContent.trim().slice(0, 160)}`);
  const initErrors = consoleErrors.slice(errorsBefore).filter((line) => line.includes('Ambi4 init failed'));
  if (initErrors.length) reasons.push(`init reported: ${initErrors.join(' | ').slice(0, 200)}`);
  return { win, failed: reasons.join('; ') };
}

// The bundle's prefs module is shared by every boot (same chunk URL); before
// consent it is an in-module Map. Emptied before every boot: each is a fresh
// device, unless the case is the stored blob itself.
const prefsChunk = readdirSync(join(distDir, '_astro')).find((f) => /^prefs\..*\.js$/.test(f));
const { prefs } = await import(pathToFileURL(join(distDir, '_astro', prefsChunk)).href);
const PREFS_KEYS = ['generator', 'genre', 'genres', 'hidden', 'layout', 'presets', 'voices'];
const forgetDevice = () => { for (const key of PREFS_KEYS) prefs.remove(key); };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function decodeLink(link) {
  const at = link.indexOf('#p=');
  if (at < 0) return null;
  return JSON.parse(Buffer.from(link.slice(at + 3).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}
function encodePayload({ h: _sum, ...payload }) { // the copied link's checksum is not this payload's
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// --------------------------------------------------------------------------
// What a booted page holds, and what its engine holds
// --------------------------------------------------------------------------
// ==========================================================================
// The sender: a page-minted compact link on a pinned genre
// ==========================================================================
const failures = [];

forgetDevice();
const senderBoot = await boot('https://ambi4.work/', 'sender');
if (senderBoot.failed) {
  realError(`routing-link-page FAILED — the sender did not boot: ${senderBoot.failed}`);
  process.exit(1);
}
const sender = senderBoot.win;
{
  const select = sender.document.getElementById('genre-select');
  select.value = 'g:synthwave';
  select.dispatchEvent(new sender.Event('change', { bubbles: true }));
  await waitUntil(() => sender.__ambi4Engine.getParams().genre === 'synthwave');
}
adoptGlobals(sender);
clipboard.text = '';
sender.document.getElementById('preset-share').click();
if (!(await waitUntil(() => clipboard.text.includes('#p=')))) {
  realError('routing-link-page FAILED — Share put no link on the clipboard');
  process.exit(1);
}
const minted = decodeLink(clipboard.text);
const liveTracks = Object.keys(sender.__ambi4Engine.getParams().tracks || {});
sender.close();
if (!minted || !minted.o || !minted.d || typeof minted.d !== 'object') {
  realError('routing-link-page FAILED — the sender did not mint a compact link');
  process.exit(1);
}
// A real track of the piece, and one it does not have.
const T = liveTracks.includes('pad') ? 'pad' : liveTracks[0];
const GHOST = 'ghosttrack';
if (liveTracks.includes(GHOST)) {
  realError(`routing-link-page FAILED — the piece really has a track called ${GHOST}`);
  process.exit(1);
}

/** Boot on the minted link with `routing` in its diff; read engine and note. */
async function arrive(label, routing) {
  const payload = structuredClone(minted);
  payload.d.routing = routing;
  forgetDevice();
  const { win, failed } = await boot(`https://ambi4.work/#p=${encodePayload(payload)}`, label);
  if (failed) { win.close(); return { failed }; }
  const note = win.document.getElementById('share-note');
  const out = {
    routing: structuredClone(win.__ambi4Engine.getParams().routing || []),
    note: note && !note.hidden ? note.textContent : '',
  };
  win.close();
  return out;
}
const dests = (routing) => routing.map((e) => `${e.source}>${e.destination}`).sort();
const check = (label, ok, detail) => { if (!ok) failures.push(`${label}: ${detail}`); };
let checks = 0;
const expect = (label, ok, detail) => { checks += 1; check(label, ok, detail); };

// 1. Control: every connection arrives — nothing said about them.
{
  const r = await arrive('clean', [{ source: 'macro.1', destination: `${T}:level` }]);
  if (r.failed) failures.push(`clean: ${r.failed}`);
  else {
    expect('clean', same(dests(r.routing), [`macro.1>${T}.level`]), `engine routing ${JSON.stringify(r.routing)}`);
    expect('clean', r.note.length > 0, 'the shared-preset note did not show');
    expect('clean', !/modulation connection/.test(r.note), `a link whose connections all arrived must not mention them: "${r.note}"`);
  }
}

// 2. Every error class at once: two unknown sources, an unreadable address, a
//    malformed edge, and a track the piece lacks — beside one good edge.
{
  const r = await arrive('mixed', [
    { source: 'macro.1', destination: `${T}:level` },
    { source: 'lfo.2', destination: `${T}:pan` },
    { source: 'env.1', destination: `${T}:volume` },
    { source: 'macro.1', destination: 'no colon here' },
    'not an edge',
    { source: 'lfo.1', destination: `${GHOST}:level` },
  ]);
  if (r.failed) failures.push(`mixed: ${r.failed}`);
  else {
    expect('mixed engine', same(dests(r.routing), [`lfo.1>${GHOST}.level`, `macro.1>${T}.level`].sort()),
      `the engine must keep the good edge and the inert one, nothing else; holds ${JSON.stringify(r.routing)}`);
    expect('mixed note', r.note.includes('5 of this link’s 6 modulation connections cannot work here'),
      `the count is missing or wrong: "${r.note}"`);
    expect('mixed note', r.note.includes('2 name sources this version does not have (lfo.2, env.1)'),
      `the unknown sources are not named: "${r.note}"`);
    expect('mixed note', r.note.includes('2 are not a dial address this version can read'),
      `the unreadable addresses are not counted: "${r.note}"`);
    expect('mixed note', r.note.includes('1 names a track this piece does not have'),
      `the inert edge is not counted: "${r.note}"`);
  }
}

// 3. Past the cap: 65 edges, the 65th refused.
{
  const many = Array.from({ length: 65 }, () => ({ source: 'macro.1', destination: `${T}:level` }));
  const r = await arrive('cap', many);
  if (r.failed) failures.push(`cap: ${r.failed}`);
  else {
    expect('cap engine', r.routing.length === 1, `one slot per destination: ${r.routing.length} edges stored`);
    expect('cap note', r.note.includes('1 of this link’s 65 modulation connections cannot work here: 1 is past the limit of 64'),
      `the over-cap edge is not said: "${r.note}"`);
  }
}

// 4. A routing that is not a list at all.
{
  const r = await arrive('not-a-list', 'x');
  if (r.failed) failures.push(`not-a-list: ${r.failed}`);
  else {
    expect('not-a-list engine', r.routing.length === 0, `engine holds ${JSON.stringify(r.routing)}`);
    expect('not-a-list note', r.note.includes('modulation connections could not be read'),
      `an unreadable list is not said: "${r.note}"`);
  }
}
// 5. Dials driving dials: one whole round is one connection too many, and a
//    source on a track the piece lacks waits as a destination there does.
{
  const r = await arrive('loop', [
    { source: `param.${T}.randomness`, destination: `${T}.level` },
    { source: `param.${T}.level`, destination: `${T}.randomness` },
    { source: `param.${GHOST}.level`, destination: '@global.volume' },
  ]);
  if (r.failed) failures.push(`loop: ${r.failed}`);
  else {
    expect('loop engine', same(dests(r.routing), [`param.${GHOST}.level>@global.volume`, `param.${T}.randomness>${T}.level`].sort()),
      `engine holds ${JSON.stringify(r.routing)}`);
    expect('loop note', r.note.includes('2 of this link’s 3 modulation connections cannot work here: 1 would drive a dial from itself, round a loop; 1 names a track this piece does not have'),
      `the loop and the missing track are not said: "${r.note}"`);
  }
}
forgetDevice();

if (failures.length) {
  realError(`routing-link-page FAILED — ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log(`routing-link-page ok — ${checks} checks over ${bootCount} boots`);
process.exit(0);
