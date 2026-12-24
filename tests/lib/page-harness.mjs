/**
 * Shared jsdom boot machinery for the storage and consent page suites
 * (link-hold-page, dead-storage-page, consent-reopen-page). It lives in
 * tests/lib/ so tests/all.mjs, which runs only tests/*.mjs, never runs it as
 * a suite of its own. The stubs are hostile-prefs' (hostile-link's), copied
 * rather than imported because those files are suites that run on import.
 *
 * boot(url, { label, cookie, seed, storage }):
 *   - about:blank first, so a fragment-only change is never a same-document
 *     navigation (the trap CLAUDE.md names);
 *   - cookie: written before the bundle runs ('ambi4-consent=granted', ...);
 *   - seed(win): writes stored values raw, the way a device holds them;
 *   - storage: 'dead' makes every localStorage write throw (a private window
 *     or a locked-down browser), 'blocked' makes touching localStorage at all
 *     throw (a SecurityError); anything else leaves jsdom's own.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from './jsdom.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const distDir = join(repoRoot, 'dist');
const indexHtml = join(distDir, 'index.html');
if (!existsSync(indexHtml)) {
  console.error('page-harness: dist/index.html is missing, run `npm run build` first.');
  process.exit(1);
}
export const html = readFileSync(indexHtml, 'utf8');
const scriptMatch = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html);
if (!scriptMatch) {
  console.error('page-harness: no module script in dist/index.html');
  process.exit(1);
}
const bundlePath = join(distDir, scriptMatch[1].replace(/^\//, ''));

let rngState = 0x0badf00d;
Math.random = () => {
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const consoleErrors = [];
export const realError = console.error.bind(console);
console.error = (...args) => {
  consoleErrors.push(args.map((a) => (a && a.message ? a.message : String(a))).join(' '));
  if (process.env.PAGE_HARNESS_VERBOSE === '1') realError(...args);
};

// --------------------------------------------------------------------------
// Stubs (hostile-link's)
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
export function adoptGlobals(win) {
  for (const key of passthrough) {
    let value;
    try {
      value = win[key];
    } catch (err) {
      // A window whose localStorage getter throws (storage: 'blocked') keeps
      // throwing through the global too, every time it is adopted again.
      Object.defineProperty(globalThis, key, { configurable: true, get() { throw err; } });
      continue;
    }
    if (value !== undefined) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  }
  globalThis.self = win;
}

export const clipboard = { text: '' };
function installClipboard(win) {
  const stub = { writeText: (text) => { clipboard.text = String(text); return Promise.resolve(); } };
  try {
    win.navigator.clipboard = stub;
    if (win.navigator.clipboard !== stub) throw new Error('read-only');
  } catch {
    Object.defineProperty(win.navigator, 'clipboard', { configurable: true, value: stub });
  }
}

export async function waitUntil(check, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return check();
}

/** A Storage whose every write throws, as Safari's private window did. */
function deadStorage() {
  const full = () => { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; };
  return { length: 0, key: () => null, getItem: () => null, setItem: full, removeItem: () => {}, clear: () => {} };
}
const securityError = () => { const e = new Error('SecurityError'); e.name = 'SecurityError'; throw e; };

let bootCount = 0;
export async function boot(url, { label = 'page', cookie = null, seed = null, storage = null } = {}) {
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
  if (cookie) win.document.cookie = `${cookie}; Path=/`;
  if (seed) seed(win);
  if (storage === 'dead') {
    Object.defineProperty(win, 'localStorage', { configurable: true, value: deadStorage() });
  } else if (storage === 'blocked') {
    // On the window itself, so every later adoptGlobals(win) (a test's own
    // re-adopt before a click) keeps it blocked rather than adopting jsdom's.
    Object.defineProperty(win, 'localStorage', { configurable: true, get: securityError });
  }
  installClipboard(win);
  adoptGlobals(win);
  bootCount += 1;
  const errorsBefore = consoleErrors.length;
  await import(`${pathToFileURL(bundlePath).href}?harness-${bootCount}-${label}`);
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

// The bundle's prefs module is shared by every boot (same chunk URL); its
// memory Map outlives a boot, unlike a real reload, so forgetDevice() empties
// it between boots.
const prefsChunk = readdirSync(join(distDir, '_astro')).find((f) => /^prefs\..*\.js$/.test(f));
export const { prefs } = await import(pathToFileURL(join(distDir, '_astro', prefsChunk)).href);
const PREFS_KEYS = ['generator', 'genre', 'genres', 'hidden', 'layout', 'presets', 'voices'];
export const forgetDevice = () => { for (const key of PREFS_KEYS) prefs.remove(key); };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
