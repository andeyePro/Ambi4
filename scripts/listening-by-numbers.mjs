/**
 * A listening review by numbers: every genre and factory preset, played by the
 * real engine and counted. Method, table and limits: docs/listening-by-numbers.md.
 *
 *   node scripts/listening-by-numbers.mjs                       # notes only, about a minute
 *   node scripts/listening-by-numbers.mjs --audio               # renders the sound as well
 *   ... --only lofi-beats,push --seeds 5 --minutes 5 --seconds 60 --json out.json
 *
 * The notes pass needs nothing but Node: the engine runs against a silent
 * stand-in for Web Audio, its scheduler ticked by hand, and only its own
 * 'note', 'chord' and 'bar' events are read. The audio pass renders through the
 * npm package node-web-audio-api, which is not a dependency of this repo:
 * install it anywhere and name the folder in AMBI4_WEB_AUDIO (the package's own
 * folder). --solo <track> renders one track alone.
 *
 * Nothing here passes or fails. It prints numbers for a person to read.
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { installHandTicker } from '../tests/fixtures/hand-ticker.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return fallback;
  const value = process.argv[at + 1];
  return value === undefined || value.startsWith('--') ? true : value;
};
const AUDIO = !!arg('audio', false);
const ONLY = arg('only', '') ? String(arg('only', '')).split(',') : null;
const SEEDS = Number(arg('seeds', AUDIO ? 1 : 3));
const MINUTES = Number(arg('minutes', 5));
const SECONDS = Number(arg('seconds', 60));
const SOLO = arg('solo', null);
const SR = 44100;
const STEMS = 6;

/** The page's own seeded stream (index.astro makeRng), so a seed here is a seed there. */
const makeRng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const round = (x, places = 1) => (Number.isFinite(x) ? Number(x.toFixed(places)) : null);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const quantile = (xs, q) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
};
const pc = (m) => ((Math.round(m) % 12) + 12) % 12;

// ---------------------------------------------------------------- the silent context

const noop = () => {};
const makeParam = (value) => {
  const param = { value };
  const set = (v) => { param.value = v; return param; };
  Object.assign(param, { setValueAtTime: set, linearRampToValueAtTime: set, exponentialRampToValueAtTime: set,
    setTargetAtTime: set, setValueCurveAtTime: () => param, cancelScheduledValues: () => param, cancelAndHoldAtTime: () => param });
  return param;
};
const PARAMS = { gain: 1, frequency: 440, detune: 0, Q: 1, pan: 0, delayTime: 0.25, playbackRate: 1, offset: 1,
  threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 };
const makeNode = () => {
  const node = { type: 'sine', buffer: null, curve: null, fftSize: 2048, frequencyBinCount: 1024, connect: noop, disconnect: noop,
    start: noop, stop: noop, setPeriodicWave: noop, addEventListener: noop, removeEventListener: noop,
    getByteTimeDomainData: (a) => a.fill(128), getByteFrequencyData: (a) => a.fill(0), getFloatTimeDomainData: (a) => a.fill(0) };
  for (const [name, value] of Object.entries(PARAMS)) node[name] = makeParam(value);
  return node;
};
class SilentContext {
  constructor() {
    this.currentTime = 0; this.sampleRate = SR; this.state = 'running'; this.destination = makeNode();
    SilentContext.last = this;
  }
  createPeriodicWave() { return {}; }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (i) => data[i], copyToChannel: noop };
  }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
for (const kind of ['Gain', 'Oscillator', 'BiquadFilter', 'StereoPanner', 'Panner', 'Convolver', 'Delay', 'DynamicsCompressor',
  'Analyser', 'BufferSource', 'ConstantSource', 'WaveShaper', 'ChannelMerger', 'ChannelSplitter']) {
  SilentContext.prototype[`create${kind}`] = makeNode;
}

// ---------------------------------------------------------------- the pieces

const ticker = installHandTicker();
const { createEngine } = await import('../src/scripts/ambient-engine.js');
const { compileGenre } = await import('../src/scripts/genre-compiler.js');
const DATA = new URL('../src/data/', import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, DATA), 'utf8'));
const genres = readdirSync(new URL('genres/', DATA)).filter((f) => f.endsWith('.json')).sort().map((f) => read(`genres/${f}`));
const presets = read('factory-presets.json');
const items = [
  ...genres.map((genre) => ({ kind: 'genre', slug: genre.slug, name: genre.name, params: (seed) => compileGenre(genre, { rng: makeRng(seed) }) })),
  ...presets.map((preset) => ({ kind: 'preset', slug: preset.slug, name: preset.name, params: () => structuredClone(preset.params) })),
].filter((item) => !ONLY || ONLY.includes(item.slug));

/** Start one piece on whatever globalThis.AudioContext is, and record what it plays. */
async function begin(item, seed) {
  const rng = makeRng(seed * 7919);
  Math.random = makeRng(seed * 104729); // the voices' own small variations
  const params = item.params(seed);
  if (SOLO) for (const [id, track] of Object.entries(params.tracks)) if (id !== SOLO) track.state = 'off';
  const engine = createEngine(params, { rng });
  const rec = { notes: [], chords: [], bars: [] };
  // The voice actually sounding: a track's Voices spread can wander off the one it names.
  let sounding = {};
  engine.on('bar', () => { sounding = engine.getResolved().tracks; });
  engine.on('note', (e) => rec.notes.push({ ...e, voice: sounding[e.track]?.voice }));
  engine.on('chord', (e) => rec.chords.push(e));
  engine.on('bar', (e) => rec.bars.push(e));
  await engine.start();
  if (ticker.size < 1) throw new Error('the engine is not on the hand ticker');
  return { engine, rec, params: engine.getParams() };
}

// ---------------------------------------------------------------- the notes

/** Texture voices that are noise beds: their events carry a pitch nobody hears as one. */
const BEDS = new Set(['colour', 'cloud', 'wash']);

/** How long a piece goes with nothing sounding, by the notes' own written lengths. */
function holes(notes, from, to) {
  const spans = notes.map((n) => [n.time, n.time + n.duration]).sort((a, b) => a[0] - b[0]);
  let end = from; let longest = 0; let total = 0;
  for (const [a, b] of [...spans, [to, to]]) {
    if (a > end) { longest = Math.max(longest, a - end); total += a - end; }
    end = Math.max(end, b);
  }
  return { longest, share: total / Math.max(1, to - from) };
}

function measureNotes({ rec, params }) {
  const { bars } = rec;
  const t0 = bars[0].time;
  const end = bars[bars.length - 1].time; // the last bar may be half planned
  const notes = rec.notes.filter((n) => n.time < end - 0.03);
  const n = bars.length - 1;
  const minutes = (end - t0) / 60;
  const barOf = (t) => {
    let lo = 0; let hi = n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bars[mid].time <= t + 0.03) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const kit = (id) => Array.isArray(params.tracks[id]?.lanes) || id === 'percussion';
  const pitched = (id) => !kit(id) && !(id === 'texture' && BEDS.has(params.tracks.texture.voice));

  const tracks = {};
  for (const [id, cfg] of Object.entries(params.tracks)) {
    if (cfg.state === 'off') continue;
    const own = notes.filter((x) => x.track === id);
    const midis = own.map((x) => x.midi).filter(Number.isFinite);
    tracks[id] = { state: cfg.state, voice: cfg.voice, perBar: own.length / n, first: own.length ? own[0].time - t0 : null,
      low: midis.length && pitched(id) ? Math.min(...midis) : null, high: midis.length && pitched(id) ? Math.max(...midis) : null,
      hole: own.length ? holes(own, own[0].time, end).longest : end - t0 };
  }

  // Bars as fingerprints: what sounds where on a sixteenth grid, velocity left out.
  const prints = Array.from({ length: n }, () => new Map());
  for (const x of notes) {
    const b = barOf(x.time);
    const step = Math.round(((x.time - bars[b].time) / (bars[b + 1].time - bars[b].time)) * bars[b].beatsPerBar * 4);
    const what = kit(x.track) ? x.lane ?? x.kind : pitched(x.track) ? x.midi : '~';
    if (!prints[b].has(x.track)) prints[b].set(x.track, new Set());
    prints[b].get(x.track).add(`${step}:${what}`);
  }
  const whole = prints.map((p) => [...p].map(([id, s]) => `${id}(${[...s].sort().join(' ')})`).sort().join('|'));
  const seen = new Set(); let repeats = 0; let firstRepeat = null; let run = 0; let longestRun = 0; let newLate = 0;
  whole.forEach((key, b) => {
    if (seen.has(key)) { repeats += 1; firstRepeat ??= b; } else if (b >= n / 2) newLate += 1;
    seen.add(key);
    run = b > 0 && whole[b - 1] === key ? run + 1 : 1;
    longestRun = Math.max(longestRun, run);
  });
// Each line against its own past: the share of its bars it has already played
  // note for note, and how close a whole bar comes to the nearest earlier one.
  for (const id of Object.keys(tracks)) {
    const past = new Set(); let again = 0; let played = 0;
    for (const p of prints) {
      if (!p.has(id)) continue;
      const key = [...p.get(id)].sort().join(' ');
      played += 1; if (past.has(key)) again += 1;
      past.add(key);
    }
    const voiced = {};
    for (const x of notes) if (x.track === id) voiced[x.voice] = (voiced[x.voice] ?? 0) + 1;
    tracks[id].named = notes.length && tracks[id].perBar ? (voiced[tracks[id].voice] ?? 0) / (tracks[id].perBar * n) : null;
    tracks[id].voices = Object.keys(voiced);
    tracks[id].repeats = played ? again / played : null;
  }
  const flat = prints.map((p) => new Set([...p].filter(([id]) => id !== 'texture').flatMap(([id, set]) => [...set].map((x) => id + x))));
  const nearest = flat.map((bar, b) => {
    let best = 0;
    for (let e = 0; e < b; e++) { let same = 0; for (const x of bar) if (flat[e].has(x)) same += 1; best = Math.max(best, same / Math.max(1, bar.size + flat[e].size - same)); }
    return best;
  }).slice(Math.floor(n / 2));

  // Clashes: notes of two tracks (or two notes of the pad) one semitone or one
  // minor ninth apart, or a tritone within an octave and a half of the bass,
  // sounding together for a fifth of a second or more. The same pitch classes
  // two octaves or more apart rub far less, so they are counted by themselves
  // as `far`. Seconds per minute, by the notes' written lengths.
  const lines = notes.filter((x) => pitched(x.track) && Number.isFinite(x.midi)).sort((a, b) => a.time - b.time);
  let semitone = 0; let tritone = 0; let far = 0; const pairs = {};
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i];
    for (let j = i + 1; j < lines.length && lines[j].time < a.time + a.duration; j++) {
      const b = lines[j];
      const both = Math.min(a.time + a.duration, b.time + b.duration) - b.time;
      if (both < 0.2 || (a.track === b.track && a.track !== 'pad')) continue;
      const [lo, hi] = a.midi <= b.midi ? [a, b] : [b, a];
      const d = pc(hi.midi - lo.midi);
      const key = [lo.track, hi.track].join('<');
      const apart = hi.midi - lo.midi;
      if (d === 1 && apart > 13) far += both;
      else if (d === 1) { semitone += both; pairs[key] = (pairs[key] ?? 0) + both; }
      else if (d === 6 && apart <= 18 && lo.track === 'bass') { tritone += both; pairs[`${key} tritone`] = (pairs[`${key} tritone`] ?? 0) + both; }
    }
  }
  const outside = lines.filter((x) => x.role === 'outside').length;
  const melodic = lines.filter((x) => x.track === 'melody' || x.track === 'arp');

  const changes = rec.chords.filter((c, i) => c.time < end && (i === 0 || c.name !== rec.chords[i - 1].name));
  const holds = changes.map((c, i) => (changes[i + 1]?.time ?? end) - c.time);

  // The kit's own clock: how far each hit on a beat sits from that beat, less
  // the lane's usual lateness there, so a laid-back pocket is not counted as
  // unsteadiness. Hits between the beats are left out: swing moves them.
  const drift = {};
  for (const x of notes) {
    if (!kit(x.track)) continue;
    const b = barOf(x.time); const len = bars[b + 1].time - bars[b].time; const steps = bars[b].beatsPerBar * 4;
    const step = Math.round(((x.time - bars[b].time) / len) * steps);
    if (step % 4) continue;
    (drift[`${x.lane}@${step}`] ??= []).push((x.time - bars[b].time - (step * len) / steps) * 1000);
  }
  const off = Object.values(drift).filter((xs) => xs.length > 3).flatMap((xs) => { const m = quantile(xs, 0.5); return xs.map((x) => x - m); });
  const barLengths = bars.slice(1).map((b, i) => b.time - bars[i].time);

  const by = (s) => Object.values(tracks).filter((t) => t.first !== null && t.first <= s).length;
  const gap = holes(notes, t0, end);
  return {
    bpm: params.bpm, metre: params.timeSignature, key: `${params.root} ${params.mode}`, structure: params.structure, bars: n, tracks,
    onsetsPerSecond: notes.length / (minutes * 60), range: [Math.min(...lines.map((x) => x.midi)), Math.max(...lines.map((x) => x.midi))],
    repeatShare: repeats / n, firstRepeat, longestRun, newLateShare: newLate / Math.max(1, n - Math.ceil(n / 2)),
    nearest: mean(nearest),
    chordsPerMinute: changes.length / minutes, distinctChords: new Set(changes.map((c) => c.name)).size, longestChord: Math.max(...holds),
    chordNames: [...new Set(changes.map((c) => c.name))],
    semitone: semitone / minutes, far: far / minutes, tritone: tritone / minutes, pairs: Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, v / minutes])),
    outsideShare: outside / Math.max(1, lines.length), inChord: melodic.length ? melodic.filter((x) => !['passing', 'outside'].includes(x.role)).length / melodic.length : null,
    hole: Math.max(0, holes(notes, Math.min(...notes.map((x) => x.time)), end).longest), silentShare: gap.share, firstNote: Math.min(...notes.map((x) => x.time)) - t0,
    entered: [5, 10, 20, 30].map(by), sounding: Object.keys(tracks).length,
    onsets30: [0, 10, 20].map((s) => notes.filter((x) => x.time - t0 >= s && x.time - t0 < s + 10).length),
    kitJitterMs: off.length ? Math.sqrt(mean(off.map((x) => x * x))) : null, barDriftMs: 1000 * (Math.max(...barLengths) - Math.min(...barLengths)),
  };
}

async function playNotes(item, seed) {
  globalThis.AudioContext = SilentContext;
  globalThis.document = { hidden: true, addEventListener: noop, removeEventListener: noop };
  const piece = await begin(item, seed);
  for (let t = 0; t < MINUTES * 60; t += 0.5) { SilentContext.last.currentTime += 0.5; await ticker.tick(); }
  piece.engine.stop();
  return measureNotes(piece);
}

// ---------------------------------------------------------------- the sound

const BANDS = { sub: [20, 60], bass: [60, 250], lowMid: [250, 500], mid: [500, 2000], presence: [2000, 6000], air: [6000, 16000] };

/** ITU-R BS.1770 K-weighting at SR, as two biquads. */
function kWeighted(x) {
  const biquad = (f0, Q) => { const K = Math.tan((Math.PI * f0) / SR); return { K, Q, a0: 1 + K / Q + K * K }; };
  const s = biquad(1681.974450955533, 0.7071752369554196); const h = biquad(38.13547087602444, 0.5003270373238773);
  const Vh = 10 ** (3.999843853973347 / 20); const Vb = Vh ** 0.4996667741545416;
  let y = Float64Array.from(x);
  for (const [b0, b1, b2, a1, a2] of [
    [(Vh + (Vb * s.K) / s.Q + s.K * s.K) / s.a0, (2 * (s.K * s.K - Vh)) / s.a0, (Vh - (Vb * s.K) / s.Q + s.K * s.K) / s.a0,
      (2 * (s.K * s.K - 1)) / s.a0, (1 - s.K / s.Q + s.K * s.K) / s.a0],
    [1, -2, 1, (2 * (h.K * h.K - 1)) / h.a0, (1 - h.K / h.Q + h.K * h.K) / h.a0]]) {
    let z1 = 0; let z2 = 0;
    y = y.map((v) => { const o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b2 * v - a2 * o; return o; });
  }
  return y;
}
/** What a phone's speaker leaves: everything under about 300 Hz rolled off (fourth-order Butterworth high-pass). */
function onPhone(x) {
  let y = Float64Array.from(x);
  for (const Q of [0.54119610, 1.3065630]) {
    const w = (2 * Math.PI * 300) / SR; const alpha = Math.sin(w) / (2 * Q); const c = Math.cos(w); const a0 = 1 + alpha;
    const b0 = (1 + c) / 2 / a0; const b1 = -(1 + c) / a0; const a1 = (-2 * c) / a0; const a2 = (1 - alpha) / a0;
    let z1 = 0; let z2 = 0;
    y = y.map((v) => { const o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b0 * v - a2 * o; return o; });
  }
  return y;
}
const lufs = (p) => (p > 0 ? -0.691 + 10 * Math.log10(p) : -120);

/** Power per FFT bin over Hann windows of 8192 samples. */
function spectrum(x) {
  const N = 8192; const out = new Float64Array(N / 2);
  const window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  let count = 0;
  for (let at = 0; at + N <= x.length; at += N / 2, count++) {
    const re = new Float64Array(N); const im = new Float64Array(N);
    for (let i = 0, j = 0; i < N; i++) {
      re[j] = x[at + i] * window[i];
      let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    }
    for (let len = 2; len <= N; len <<= 1) {
      const step = (-2 * Math.PI) / len;
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(step * k); const s = Math.sin(step * k);
        for (let i = k; i < N; i += len) {
          const m = i + len / 2; const r = re[m] * c - im[m] * s; const q = re[m] * s + im[m] * c;
          re[m] = re[i] - r; im[m] = im[i] - q; re[i] += r; im[i] += q;
        }
      }
    }
    for (let i = 0; i < N / 2; i++) out[i] += re[i] * re[i] + im[i] * im[i];
  }
  return out.map((v) => v / Math.max(1, count));
}

function measureSound(L, R) {
  const kl = kWeighted(L); const kr = kWeighted(R);
  const hop = SR / 10;
  const powers = (a, b) => { const out = []; for (let at = 0; at + hop <= a.length; at += hop) { let s = 0; for (let i = at; i < at + hop; i++) s += a[i] * a[i] + b[i] * b[i]; out.push(s / hop); } return out; };
  const tenths = powers(kl, kr); const small = powers(onPhone(kl), onPhone(kr));
  const blocks = (size, from = tenths) => { const out = []; for (let i = 0; i + size <= from.length; i++) out.push(mean(from.slice(i, i + size))); return out; };
  const gated = (ps, below) => { const loud = ps.filter((p) => lufs(p) > -70); const gate = lufs(mean(loud)) - below; return loud.filter((p) => lufs(p) > gate); };
  const integrated = lufs(mean(gated(blocks(4), 10)));
  const short = blocks(30); const ranged = gated(short, 20).map(lufs);
  let peak = 0; let sum = 0; let mid = 0; let side = 0; let lr = 0; let ll = 0; let rr = 0;
  const mono = new Float64Array(L.length);
  for (let i = 0; i < L.length; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); sum += (L[i] ** 2 + R[i] ** 2) / 2;
    const m = (L[i] + R[i]) / 2; const s = (L[i] - R[i]) / 2; mono[i] = m; mid += m * m; side += s * s; lr += L[i] * R[i]; ll += L[i] ** 2; rr += R[i] ** 2;
  }
  // Both channels' power, so out-of-phase width is not lost to a mono sum.
  const pl = spectrum(L); const pr = spectrum(R); const power = pl.map((v, i) => v + pr[i]); const hz = SR / 8192;
  const between = (lo, hi) => { let s = 0; for (let i = Math.ceil(lo / hz); i < hi / hz && i < power.length; i++) s += power[i]; return s; };
  const total = between(20, 16000);
  const bands = Object.fromEntries(Object.entries(BANDS).map(([k, [lo, hi]]) => [k, 10 * Math.log10(between(lo, hi) / total + 1e-12)]));
  // Tilt: a straight line through third-octave levels as density, 100 Hz to 4 kHz.
  const pts = []; for (let f = 100; f <= 4000; f *= 2 ** (1 / 3)) pts.push([Math.log2(f), 10 * Math.log10(between(f / 2 ** (1 / 6), f * 2 ** (1 / 6)) + 1e-12) - 10 * Math.log10(f)]);
  const mx = mean(pts.map((p) => p[0])); const my = mean(pts.map((p) => p[1]));
  const tilt = mean(pts.map(([x, y]) => (x - mx) * (y - my))) / mean(pts.map(([x]) => (x - mx) ** 2));
  const long = []; for (let f = 25; f < 16000; f *= 2 ** (1 / 3)) long.push([round(f, 0), round(10 * Math.log10(between(f / 2 ** (1 / 6), f * 2 ** (1 / 6)) / total + 1e-12))]);
  const third = [0, 1, 2].map((k) => lufs(mean(tenths.slice(k * 100, (k + 1) * 100))));
  return { integrated, phone: lufs(mean(gated(blocks(4, small), 10))) - integrated, shortMax: lufs(Math.max(...short)), lra: quantile(ranged, 0.95) - quantile(ranged, 0.1), peak: 20 * Math.log10(peak),
    crest: 20 * Math.log10(peak / Math.sqrt(sum / L.length)), bands, tilt, thirds: long, opening: third,
    width: 10 * Math.log10(side / mid + 1e-12), correlation: lr / Math.sqrt(ll * rr || 1) };
}

/** One track's own loudness while it plays, and what a phone keeps of it. */
function stemLoudness(x) {
  const loud = (y) => { const out = []; for (let at = 0; at + SR / 2.5 <= y.length; at += SR / 10) { let s = 0; for (let i = at; i < at + SR / 2.5; i++) s += 2 * y[i] * y[i]; out.push(s / (SR / 2.5)); }
    const on = out.filter((v) => lufs(v) > -100); return on.length ? lufs(mean(on)) : -120; }; // quiet by nature: the taps sit ahead of the output's own gain
  const y = kWeighted(x);
  return { all: loud(y), phone: loud(onPhone(y)) };
}

async function playSound(item, seed) {
  const folder = process.env.AMBI4_WEB_AUDIO;
  if (!folder) throw new Error('--audio needs AMBI4_WEB_AUDIO: the folder of an installed node-web-audio-api');
  const lib = createRequire(import.meta.url)(folder);
  for (const [name, value] of Object.entries(lib)) if (/Node$|Buffer$|Wave$|Param$/.test(name)) globalThis[name] = value;
  globalThis.document = { hidden: false, addEventListener: noop, removeEventListener: noop };
  let ctx;
  globalThis.AudioContext = class extends lib.OfflineAudioContext {
    constructor() { super(2 + STEMS, SECONDS * SR, SR); ctx = this; this.destination.channelInterpretation = 'discrete'; }
    get state() { return 'running'; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  };
  const piece = await begin(item, seed);
  // Channels 3 and up carry each track on its own, dry and mono, for the balance between them.
  const stems = Object.keys(piece.params.tracks).filter((id) => piece.params.tracks[id].state !== 'off').slice(0, STEMS);
  const merger = ctx.createChannelMerger(2 + STEMS);
  stems.forEach((id, i) => { const mono = ctx.createGain(); mono.channelCount = 1; mono.channelCountMode = 'explicit'; piece.engine.getAnalysers()[id].connect(mono); mono.connect(merger, 0, 2 + i); });
  merger.connect(ctx.destination);
  await ticker.tick();
  let paused = 0;
  const offline = lib.OfflineAudioContext.prototype;
  for (let t = 0.05; t < SECONDS - 0.05; t += 0.05) offline.suspend.call(ctx, t).then(async () => { paused += 1; await ticker.tick(); offline.resume.call(ctx); }, noop);
  await new Promise((resolve) => setTimeout(resolve, 200)); // the library books the pauses on its own thread
  const buffer = await ctx.startRendering();
  if (paused < Math.floor(SECONDS / 0.05) - 3) throw new Error(`${item.slug}: the scheduler ran only ${paused} times`);
  const L = buffer.getChannelData(0); const R = buffer.getChannelData(1);
  if (arg('wav', null)) writeFileSync(`${arg('wav')}/${item.slug}-${seed}.f32`, Buffer.from(Float32Array.from(L, (v, i) => (v + R[i]) / 2).buffer));
  const balance = Object.fromEntries(stems.map((id, i) => [id, stemLoudness(buffer.getChannelData(2 + i))]));
  return { bpm: piece.params.bpm, balance, ...measureSound(L, R) };
}

// ---------------------------------------------------------------- the tables

const db = (x) => (x === null || x === undefined ? '-' : round(x, 1));
const results = [];
for (const item of items) {
  const runs = [];
  for (let s = 1; s <= SEEDS; s++) runs.push(await (AUDIO ? playSound : playNotes)(item, s * 1001));
  results.push({ kind: item.kind, slug: item.slug, name: item.name, runs });
  const avg = (f) => mean(runs.map(f)); const worst = (f) => Math.max(...runs.map(f));
  if (AUDIO) {
    console.log(`${item.name.padEnd(14)} LUFS ${db(avg((r) => r.integrated))} LRA ${db(avg((r) => r.lra))} crest ${db(avg((r) => r.crest))} | ${
      Object.keys(BANDS).map((k) => `${k} ${db(avg((r) => r.bands[k]))}`).join(' ')} | phone ${db(avg((r) => r.phone))} tilt ${db(avg((r) => r.tilt))} width ${db(avg((r) => r.width))} corr ${round(avg((r) => r.correlation), 2)} | open ${
      [0, 1, 2].map((k) => db(avg((r) => r.opening[k]))).join(' ')}`);
    console.log(`    each track alone, LUFS (on a phone): ${Object.entries(runs[0].balance).map(([id, b]) => `${id} ${db(b.all)} (${db(b.phone)})`).join(', ')}`);
  } else {
    const ids = Object.keys(runs[0].tracks);
    console.log(`${item.name.padEnd(14)} on/s ${round(avg((r) => r.onsetsPerSecond), 2)} | repeat ${round(100 * avg((r) => r.repeatShare), 0)}% first bar ${
      runs.map((r) => r.firstRepeat ?? 'never').join('/')} run ${worst((r) => r.longestRun)} likeness ${round(avg((r) => r.nearest), 2)} | chords/min ${
      db(avg((r) => r.chordsPerMinute))} (${runs.map((r) => r.distinctChords).join('/')}) | clash s/min semi ${db(avg((r) => r.semitone))} far ${db(avg((r) => r.far))} tri ${db(avg((r) => r.tritone))} | starts ${runs.map((r) => db(r.firstNote)).join('/')} s hole ${
      db(worst((r) => r.hole))}s silent ${round(100 * avg((r) => r.silentShare), 0)}% | tracks at 5/10/20/30 s ${runs.map((r) => `${r.entered.join(',')} of ${r.sounding}`).join('; ')} | kit ${db(worst((r) => r.kitJitterMs ?? 0))} ms`);
    if (arg('tracks', false)) console.log(`    clash pairs s/min: ${JSON.stringify(runs.map((r) => Object.fromEntries(Object.entries(r.pairs).map(([k, v]) => [k, round(v)]))))} chords ${runs.map((r) => r.chordNames.join(' ')).join(' ; ')}`);
    if (arg('tracks', false)) for (const id of ids) console.log(`    ${id.padEnd(10)} ${runs.map((r) => { const t = r.tracks[id]; return t ? `${t.state} ${t.voice} ${round(t.perBar, 2)}/bar ${t.low ?? '-'}-${t.high ?? '-'} first ${db(t.first)} gap ${db(t.hole)} again ${round(100 * (t.repeats ?? 0), 0)}% own voice ${round(100 * (t.named ?? 0), 0)}%` : 'off'; }).join(' ; ')}`);
  }
}
if (arg('json', null)) writeFileSync(arg('json'), JSON.stringify(results));
process.exit(0);
