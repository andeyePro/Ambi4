/**
 * scope.js — phosphor-style oscilloscope views for the voice editor (v5).
 *
 * export function renderPatchWave(canvas, patch, { freq = 220 })
 *   Static trace: renders ~2 cycles of the patch's oscillator mix
 *   (shape1/shape2 morphable Fourier shapes, mix/detune/octave applied)
 *   through the patch filter — NO ADSR — via OfflineAudioContext when
 *   available. Concurrent calls per canvas coalesce (latest wins); returns a
 *   promise that resolves once the canvas shows a trace for the latest call.
 *   Fallback without OfflineAudioContext: the same waveform is synthesised
 *   mathematically (Fourier series per oscillator, each harmonic scaled by a
 *   second-order approximation of the filter magnitude), so the trace still
 *   responds to every control qualitatively.
 *   Range-mode fields (v7 dials can carry number|{min,max}): the preview
 *   shows the range MIDPOINT — see docs/engine-v2-contract.md v19 roadmap
 *   "Offline waveform rule".
 *   Percussion/noise voices (source.noise present): the oscillator (skin)
 *   trace is summed with a deterministic broadband "noise burst through the
 *   patch filter" (a fixed comb of partials, not fresh randomness per call),
 *   scaled by source.noise — mirrors engine-voices.js's real noiseBurst()
 *   layer, which is mixed under the skin oscillator rather than crossfaded
 *   against it. source.pitch (semitones), where present, replaces octave for
 *   the base frequency, same as the real percussion voices.
 *
 * export function renderPatchWaveComposite(canvas, entries)
 *   entries: [{ id, patch, freq }] — draws the shared graticule once, then
 *   each entry's static trace on top (thin: no glow underlay), coloured by
 *   trackColor(canvas, id) (falls back to an evenly-spaced hue, same as
 *   attachMultiScope). For the front oscilloscope's stopped-state composite
 *   preview (v19 roadmap "Offline waveform rule"). Concurrent calls per
 *   canvas coalesce (latest wins).
 *
 * export function attachLiveScope(canvas, analyser) => { destroy() }
 *   rAF time-domain trace (getFloatTimeDomainData, byte fallback) with a
 *   simple rising-edge trigger; pauses while document.hidden, and while the
 *   analyser's own audio clock is suspended (a paused piece).
 *
 * export function attachMultiScope(canvas, engine, { tracks, legendContainer,
 *   onSelectionChange, spread, totalAnalyser } = {}) => { destroy(),
 *   setTracks(ids), setSpread(bool), setTotalVisible(bool), getLayout() }
 *   One phosphor trace per selected track (default: every track — from
 *   engine.getTracks() when the engine exposes it, in its order; else the
 *   fallback canonical UI order pad/arp/melody/bass/texture/percussion —
 *   see MULTISCOPE_ALL_TRACKS/trackRegistryFromEngine() below), sharing one
 *   graticule and one rAF loop. Analysers come from engine.getAnalysers(),
 *   lazily re-fetched on the engine's 'state' event and on tab-visible again
 *   (never polled per frame) — the same lazy-refetch/identity-compare shape
 *   the page uses for its single live scope. Each track gets its own
 *   auto-gain (same law as attachLiveScope) and its own reused sample
 *   buffer, so a quiet pad and a loud arp both read; a track under the
 *   silence floor draws no trace at all. Trace colour: getComputedStyle
 *   (canvas) on the registry's own colourToken (or the `--track-<id>`
 *   convention without a registry), falling back to an evenly-spaced hue per
 *   track. setTracks(ids) narrows/reorders the drawn set (draw/z-order
 *   follows the given order); unknown ids are dropped.
 *
 *   Legend: without opts.legendContainer, a small canvas-drawn legend
 *   (colour swatch + id) runs along the bottom — labelling only, not
 *   interactive. With opts.legendContainer (a DOM element), the canvas
 *   legend is skipped and a DOM legend renders into it instead: one real
 *   <button> per track (every known track, fixed canonical/registry order),
 *   labelled with the registry's own label when available (else the id) +
 *   a colour-swatch dot, aria-pressed reflecting whether that track is
 *   currently drawn. Interaction: a single click toggles that track's trace
 *   on/off; Alt/Option-click, a 500 ms press-and-hold, or a double-click SOLOS it (every other track off); a second
 *   double-click on the already-soloed track restores the selection that
 *   was active just before it was soloed (soloing a different track while
 *   one is already soloed does not overwrite that remembered selection —
 *   only a plain single-click toggle clears it, since the user has then
 *   manually changed the set). Click/dblclick are disambiguated by delaying
 *   the single-click toggle ~250ms (MULTISCOPE_LEGEND_CLICK_DELAY_MS) behind
 *   a setTimeout: a second click on the same button within that window
 *   cancels the pending toggle so the following native dblclick event can
 *   solo cleanly, with no toggle-then-correct flicker. Every legend-driven
 *   change (toggle or solo, never a programmatic setTracks() call) fires
 *   opts.onSelectionChange(ids) with the new drawn-track id array, for the
 *   caller to persist. setTracks(ids) stays silent (no callback) and syncs
 *   the legend's aria-pressed/colours either way. The DOM legend places no
 *   assumptions on surrounding panel padding — it only appends <button>s
 *   into opts.legendContainer and never positions or sizes that container
 *   itself, so a page that overlays it (borderless/fullscreen chrome) is
 *   free to style/position it however it likes.
 *
 *   v26 spread mode (opts.spread, default false; runtime via
 *   handle.setSpread(bool)): instead of every selected track's trace sharing
 *   one full-height overlay band (all traces plotted around the same
 *   mid-canvas "zero"), each selected track gets its own equal-height
 *   horizontal band stacked top-to-bottom in selection order, its own
 *   "flatline altitude" (that band's own vertical centre is its zero line)
 *   and amplitude scale (MULTISCOPE_SPREAD_TRACE_HEIGHT of the band's own
 *   height, not the full canvas), plus a small canvas-drawn id label pinned
 *   to the band's top-left corner (drawn regardless of legendContainer,
 *   since it identifies the band itself rather than duplicating the
 *   legend). A silent track still gets its band + label, just no trace line
 *   (same "silent draws nothing" rule as overlay mode) — the flatline
 *   altitude is about layout (a fixed per-track zero-row), not about
 *   forcing a literal flat line to be drawn under the silence floor. The
 *   shared canvas-drawn bottom legend (the opts.legendContainer-less path)
 *   is skipped while spread is on, since the per-band labels already serve
 *   that role; a supplied DOM legend keeps working unchanged in either
 *   mode.
 *
 *   v26 total trace (opts.totalAnalyser: an AnalyserNode of the
 *   post-effects master/compressor output, page-supplied; runtime via
 *   handle.setTotalVisible(bool), default hidden): an extra trace of that
 *   analyser, drawn in WHITE with a thin dark outline stroked underneath it
 *   (TOTAL_TRACE_OUTLINE_COLOR/TOTAL_TRACE_COLOR below) so it reads clearly
 *   against both the dark default scope background and a light-themed one —
 *   deliberately theme-invariant, not derived from --scope-trace/the
 *   per-track tokens, since "the master, not a track" is the whole point of
 *   giving it its own fixed colour. It has its own auto-gain/trigger state
 *   (same law as every other trace) and follows the "silent draws nothing"
 *   rule too. In overlay mode it draws last, on top of the per-track
 *   traces, across the full canvas; in spread mode it gets its own
 *   additional band, always appended AFTER the selected tracks' bands
 *   (never inserted before/between them) — so toggling it on/off never
 *   reorders an existing track's band, though every band's height still
 *   redistributes across the new band count, same as selecting/deselecting
 *   a track does. Without opts.totalAnalyser, setTotalVisible(true) is a
 *   harmless no-op — nothing draws until a real analyser is supplied.
 *
 *   v26 handle.getLayout() => { width, height, dpr, spread, bands }: the
 *   CURRENT frame's drawn geometry, in CSS px (the canvas's own coordinate
 *   space — same units a caller's absolutely-positioned overlay div would
 *   use), for a page that wants to position its own overlay chrome (e.g. a
 *   fullscreen per-band highlight or an overlaid minimise control) against
 *   the module's own layout rather than guessing it. `bands` is
 *   `[{ id, top, bottom, mid, height }]` — one entry per selected track
 *   (plus a trailing `{ id: 'total' }` entry when the total trace is
 *   visible) in spread mode; in overlay mode it's a single
 *   `[{ id: null, top: 0, bottom: height, mid: height / 2, height }]`
 *   entry describing the one shared trace area every track/the total trace
 *   draws into. Before the first frame has drawn (e.g. attached while
 *   document.hidden), it falls back to a fresh best-effort measurement of
 *   the canvas's current CSS box rather than returning stale/null data.
 *
 * All three live-drawing exports are devicePixelRatio-aware (capped, see
 * MAX_DPR) and redraw on size changes (ResizeObserver, device-pixel-
 * content-box where supported). Colours come from --scope-bg / --scope-grid
 * / --scope-trace with amber fallbacks.
 *
 * Shape numbers follow the v5 contract: 0 sine, 1 triangle, 2 sawtooth,
 * 3 square; fractional values interpolate the Fourier coefficients (the same
 * morph the voices use, reimplemented locally — this module imports nothing).
 * Legacy string osc names ('sine'…'square') are accepted everywhere.
 *
 * v20: the 1..2 (triangle→saw) segment is a variable-skew triangle, not a
 * coefficient crossfade — see shapeCoefficients()/skewedTriangleCoefficient()
 * below for the closed-form family and the SHAPE_SKEW_MIN/MAX constants
 * shared with knob.js's doc comment (any mini-waveform readout built from a
 * `glyph`/`markGlyphs` callback should use the same formula, so the readout
 * always matches what this module's own trace — and the real voices — play).
 */

import { VOWEL_HOME, vowelBank, bankMagnitude } from './vowel-formants.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const HARMONICS = 24;
const GRID_COLS = 8;
const GRID_ROWS = 4;
const TRACE_HEIGHT = 0.42; // fraction of canvas height for full amplitude
const OFFLINE_SR = 44100;
const FALLBACK_SAMPLES = 512;
// v0.0.257: 'vowel' is the formant bank (vowel-formants.js), drawn from the
// same design the voices build, so the trace shows the vowel that plays.
const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch', 'vowel'];
const SHAPE_NAMES = { sine: 0, triangle: 1, sawtooth: 2, square: 3 };
// v20: the triangle→saw dial segment (shape 1..2) is a variable-skew
// triangle, not a coefficient crossfade — see shapeCoefficients() below.
// SHAPE_SKEW_MIN is the symmetric triangle's rise fraction (0.5, exact);
// SHAPE_SKEW_MAX stops short of 1 (an ideal sawtooth's rise fraction) so the
// closed form never divides by a vanishing d(1-d) term and the harmonic
// series stays alias-safe, per the v20 contract's "~99%". These two numbers
// are the shared constant the v20 voices agent's audio-side PeriodicWave
// build should match exactly, or the scope trace and the sound will disagree
// about what "shape 1.5" looks/sounds like.
const SHAPE_SKEW_MIN = 0.5;
const SHAPE_SKEW_MAX = 0.99;
const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
/**
 * Under prefers-reduced-motion the loops still run (the trace must stay
 * current) but at the visualiser's reduced cap: 2 frames a second instead of
 * 30. Measured, not assumed — tests/a11y-drive.mjs counts paint calls on the
 * front scope with and without the preference; before this it drew 771
 * frames in two seconds either way. The MediaQueryList's `matches` is live,
 * so a change of preference takes effect on the next frame with no listener.
 */
const REDUCED_MOTION_FPS = 2;
const REDUCED_MOTION_INTERVAL_MS = 1000 / REDUCED_MOTION_FPS;
let reducedMotionMedia; // undefined until first asked; null where matchMedia is missing
// The Processor tier's visual frame rate (power.js visualFps), shared by every
// scope on the page (2026-11-06 hunt: the scope ran at 30 fps whatever the
// tier asked — Low asks 24). Never above TARGET_FPS; reduced motion still wins.
let tierFps = TARGET_FPS;
export function setScopeFps(fps) {
  const n = Number(fps);
  tierFps = Number.isFinite(n) && n > 0 ? Math.min(TARGET_FPS, Math.max(1, n)) : TARGET_FPS;
  return tierFps;
}
function frameIntervalMs() {
  if (reducedMotionMedia === undefined) {
    try {
      reducedMotionMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    } catch {
      reducedMotionMedia = null;
    }
  }
  return reducedMotionMedia && reducedMotionMedia.matches
    ? REDUCED_MOTION_INTERVAL_MS
    : Math.max(FRAME_INTERVAL_MS, 1000 / tierFps);
}
// v14 05:4xZ: MAX_DPR=2 rendered soft under browser zoom on retina (effective
// dpr ~2.5-3). Raised to 3 — this canvas is small (device pixel count stays
// modest even at dpr 3), and the 30fps frame-rate cap (not backing-store
// size) carries the v9 thermal/perf budget, so this doesn't reopen that
// issue.
const MAX_DPR = 3;
const GLOW_ALPHA = 0.25;
const TRACE_COLUMNS_PER_PX = 1; // live-trace columns per CSS px, two points each (see buildTracePath)
const GLOW_LINE_WIDTH = 6;
const DIM_ALPHA = 0.35; // trace alpha multiplier while the silence floor is showing

// -- live-scope auto-gain -----------------------------------------------
// Real per-track analyser signal peaks at ~0.02-0.1 (the static renderPatchWave
// path normalises to full scale; raw analyser data does not), so the live trace
// needs its own adaptive gain or a correctly-playing pad reads as a flat line.
const LIVE_FFT_SIZE = 8192; // longer window: near-DC slow pads still show motion
const SILENCE_FLOOR = 0.002; // below this smoothed peak, never amplify noise
const GAIN_MAX = 40; // cap so near-silent noise can't be blown up into a fake signal
const GAIN_ATTACK_MS = 50; // time constant: rise to a louder signal quickly
const GAIN_DECAY_HALF_LIFE_MS = 2000; // half-life: fall back down slowly (no pumping)
const SCROLL_STEP_SAMPLES = 37; // untriggered-window nudge per drawn frame
const READOUT_FONT = '10px monospace';
const READOUT_ALPHA = 0.55;
const READOUT_PAD = 6;

// -- multi-scope (attachMultiScope) --------------------------------------
// Canonical UI track order — v13/v14 contract: "Track order everywhere:
// pad, arp, melody, bass, texture, percussion." (Distinct from the engine's
// own fixed pad/bass/melody/texture/arp/percussion param order.) Fallback
// only: attachMultiScope prefers engine.getTracks() when available — see
// trackRegistryFromEngine() below — and this list is what it falls back to
// for an engine that doesn't expose one.
const MULTISCOPE_ALL_TRACKS = ['pad', 'arp', 'melody', 'bass', 'texture', 'percussion'];
const MULTISCOPE_LEGEND_FONT = '10px monospace';
const MULTISCOPE_LEGEND_ALPHA = 0.85;
const MULTISCOPE_LEGEND_PAD = 4;
const MULTISCOPE_LEGEND_SWATCH = 7;
const MULTISCOPE_LEGEND_GAP = 12;
// DOM legend (opts.legendContainer) click/dblclick disambiguation window —
// see the attachMultiScope doc comment above for the full rationale.
const MULTISCOPE_LEGEND_CLICK_DELAY_MS = 250;
// v0.0.219: a legend entry also solos on Alt/Option-click and on a press held
// this long (touch has no double-click worth the name). Double-click stays.
const MULTISCOPE_LEGEND_LONGPRESS_MS = 500;

// -- v26: multi-scope spread mode + total trace --------------------------
// Spread mode's per-band amplitude scale is smaller than overlay mode's
// TRACE_HEIGHT (0.42 of the FULL canvas) because a band is only a fraction
// of the canvas height and still needs headroom above/below the trace for
// the id label and a visible gap from its neighbours.
const MULTISCOPE_SPREAD_TRACE_HEIGHT = 0.34; // fraction of a band's own height for full amplitude
const MULTISCOPE_SPREAD_LABEL_FONT = '9px monospace';
const MULTISCOPE_SPREAD_LABEL_ALPHA = 0.85;
const MULTISCOPE_SPREAD_LABEL_PAD = 3;
// Deliberately theme-invariant (not a --scope-* custom property): the total
// trace's whole point is "the master, not a themed track", see the
// attachMultiScope doc comment above.
const TOTAL_TRACE_COLOR = '#ffffff';
const TOTAL_TRACE_OUTLINE_COLOR = 'rgba(8, 8, 8, 0.65)';
const TOTAL_TRACE_OUTLINE_WIDTH = 4;
const TOTAL_TRACE_LINE_WIDTH = 2;
const TOTAL_TRACE_ID = 'total';

const FALLBACK_BG = '#161009';
const FALLBACK_GRID = 'rgba(245, 182, 66, 0.16)';
const FALLBACK_TRACE = '#f5b642';

// ---------------------------------------------------------------------------
// Patch sanitising + waveform maths (local reimplementation of the morph)
// ---------------------------------------------------------------------------

function clampRange(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function inRange(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? clampRange(n, lo, hi) : fallback;
}

/** Accepts a shape number 0–3, a legacy osc string, or garbage (→ fallback). */
function shapeNumber(v, fallback) {
  if (typeof v === 'string' && v in SHAPE_NAMES) return SHAPE_NAMES[v];
  const n = Number(v);
  return Number.isFinite(n) ? clampRange(n, 0, 3) : fallback;
}

/** Sine-series coefficient b_n for the pure canonical shapes. */
function pureCoefficient(shape, n) {
  switch (shape) {
    case 0: // sine
      return n === 1 ? 1 : 0;
    case 1: // triangle
      return n % 2 ? ((8 / (Math.PI * Math.PI)) * (n % 4 === 1 ? 1 : -1)) / (n * n) : 0;
    case 2: // sawtooth
      return ((2 / Math.PI) * (n % 2 ? 1 : -1)) / n;
    case 3: // square
      return n % 2 ? 4 / Math.PI / n : 0;
    default:
      return 0;
  }
}

/**
 * v20: sine-series coefficient of a variable-skew (asymmetric) triangle
 * wave whose peak sits at rise-fraction `d` of the period (d=0.5 is the
 * ordinary symmetric triangle; d→1 approaches a sawtooth's all-rise,
 * instant-fall shape). Closed form — no numeric integration — derived from
 * the Fourier sine series of a linear ramp-up/ramp-down pulse:
 *   b_n(d) = 2·sin(nπd) / (π²·n²·d·(1-d))
 * Exact at d=0.5 (matches pureCoefficient(1,n) to float precision — verified
 * boundary case) and converges to pureCoefficient(2,n) as d→1 (verified by
 * limit), so it splices continuously onto the canonical triangle and saw at
 * both ends of the SHAPE_SKEW_MIN..SHAPE_SKEW_MAX travel.
 */
function skewedTriangleCoefficient(d, n) {
  if (d <= 0 || d >= 1) return 0; // guards the shared-boundary case; callers stay inside (0,1)
  const denom = Math.PI * Math.PI * n * n * d * (1 - d);
  return denom !== 0 ? (2 * Math.sin(n * Math.PI * d)) / denom : 0;
}

/**
 * Interpolated Fourier coefficients for a fractional shape, normalised so
 * Σb² = 1 (constant RMS — loudness doesn't jump across the dial). Index 0 is
 * the unused DC term, matching createPeriodicWave's imag layout.
 *
 * v20: the 1..2 segment (triangle→saw) is NOT a linear crossfade of the two
 * canonical coefficient sets — it synthesises the true skewed-triangle shape
 * via skewedTriangleCoefficient, peak rise-fraction travelling
 * SHAPE_SKEW_MIN..SHAPE_SKEW_MAX as t goes 0..1, so the drawn/played wave is
 * the actual asymmetric triangle at every point on the dial, not a blend of
 * two harmonic spectra that happens to sound triangle-ish then saw-ish. The
 * 0..1 (sine→triangle) and 2..3 (saw→square) segments keep the original
 * linear coefficient crossfade — the contract only revises the middle
 * segment.
 */
function shapeCoefficients(shape) {
  const lo = Math.floor(shape);
  const hi = Math.min(3, lo + 1);
  const t = shape - lo;
  const coeffs = new Float32Array(HARMONICS + 1);
  let sum = 0;
  if (lo === 1 && hi === 2) {
    const d = SHAPE_SKEW_MIN + t * (SHAPE_SKEW_MAX - SHAPE_SKEW_MIN);
    for (let n = 1; n <= HARMONICS; n++) {
      const b = skewedTriangleCoefficient(d, n);
      coeffs[n] = b;
      sum += b * b;
    }
  } else {
    for (let n = 1; n <= HARMONICS; n++) {
      const b = (1 - t) * pureCoefficient(lo, n) + t * pureCoefficient(hi, n);
      coeffs[n] = b;
      sum += b * b;
    }
  }
  if (sum > 0) {
    const scale = 1 / Math.sqrt(sum);
    for (let n = 1; n <= HARMONICS; n++) coeffs[n] *= scale;
  }
  return coeffs;
}

/**
 * v7 dial fields can carry number|{min,max} (range mode) — the static
 * preview shows the range MIDPOINT, so a range commit moves the trace
 * exactly like a single-value commit does.
 */
function rangeMid(v) {
  if (v && typeof v === 'object' && Number.isFinite(v.min) && Number.isFinite(v.max)) {
    return (v.min + v.max) / 2;
  }
  return v;
}

/** Pulls the fields the scope needs out of a (possibly partial) patch. */
function sanitisePatch(patch) {
  const source = (patch && patch.source) || {};
  const filter = (patch && patch.filter) || {};
  const shape2Raw = source.shape2 !== undefined ? source.shape2 : source.osc2;
  return {
    source: {
      shape1: shapeNumber(source.shape1 !== undefined ? source.shape1 : source.osc1, 0),
      shape2: shape2Raw == null ? null : shapeNumber(shape2Raw, null),
      mix: inRange(rangeMid(source.mix), 0, 1, 0.5),
      detune: inRange(rangeMid(source.detune), 0, 50, 0),
      octave: inRange(source.octave, -1, 1, 0),
      // v18: percussion tunes in semitones instead of by the octave switch.
      // null (the common case — every non-percussion patch) means "use
      // octave"; only a patch that actually carries source.pitch opts in.
      pitch: source.pitch === undefined ? null : inRange(rangeMid(source.pitch), -24, 24, 0),
      noise: inRange(rangeMid(source.noise), 0, 2, 0),
    },
    filter: {
      type: FILTER_TYPES.includes(filter.type) ? filter.type : 'lowpass',
      cutoff: inRange(rangeMid(filter.cutoff), 40, 12000, 12000),
      q: inRange(rangeMid(filter.q), 0.1, 20, 0.7),
      vowel: inRange(rangeMid(filter.vowel), 0, 4, VOWEL_HOME),
    },
  };
}

/** The patch's base playback frequency: pitch (semitones) when the patch
 * carries one, else the legacy octave switch — same precedence the real
 * percussion voices use (engine-voices.js pitchOf()). */
function baseFrequency(patch, freq) {
  return typeof patch.source.pitch === 'number'
    ? freq * Math.pow(2, patch.source.pitch / 12)
    : freq * Math.pow(2, patch.source.octave);
}

// -- deterministic noise burst (percussion/noise voices) --------------------
// A fixed comb of NOISE_BINS partials (frequency multiplier of fBase + a
// phase), generated once at module load from a seeded LCG — NOT fresh
// randomness per render, so the trace never flickers between identical
// patches, only moves when cutoff/Q/noise/pitch actually change.
const NOISE_BINS = 32;
const NOISE_FREQ_LO_MULT = 1;
const NOISE_FREQ_HI_MULT = 40;

function buildNoiseBinTable() {
  let seed = 0x9e3779b1;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bins = [];
  for (let i = 0; i < NOISE_BINS; i++) {
    bins.push({
      mult: NOISE_FREQ_LO_MULT + rnd() * (NOISE_FREQ_HI_MULT - NOISE_FREQ_LO_MULT),
      phase: rnd() * Math.PI * 2,
    });
  }
  return bins;
}
const NOISE_BIN_TABLE = buildNoiseBinTable();

/**
 * Adds a filtered-noise-burst layer into `samples` (in place), scaled by
 * `patch.source.noise` — mirrors engine-voices.js's noiseBurst(), which is
 * mixed UNDER the skin oscillator rather than crossfaded against it, so this
 * is additive, not a blend of the existing samples.
 */
function addNoiseBurst(patch, fBase, samples, durationSeconds) {
  const weight = Math.min(patch.source.noise, 1);
  // Past 1, the acoustic kit's balance: the skin gives way to the noise.
  const skin = Math.min(2 - patch.source.noise, 1);
  if (!(weight > 0)) return;
  const n = samples.length;
  const amp = 1 / Math.sqrt(NOISE_BIN_TABLE.length);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * durationSeconds;
    let s = 0;
    for (const bin of NOISE_BIN_TABLE) {
      const f = fBase * bin.mult;
      s += filterMagnitude(patch.filter, f) * Math.sin(2 * Math.PI * f * t + bin.phase);
    }
    samples[i] = samples[i] * skin + weight * amp * s;
  }
}

/** Second-order filter magnitude approximation at frequency f. */
function filterMagnitude(filter, f) {
  if (filter.type === 'vowel') {
    return bankMagnitude(f, vowelBank(filter.vowel, filter.q), OFFLINE_SR);
  }
  const r = f / filter.cutoff;
  const denom = Math.sqrt((1 - r * r) * (1 - r * r) + (r / filter.q) * (r / filter.q));
  let mag;
  switch (filter.type) {
    case 'highpass':
      mag = (r * r) / denom;
      break;
    case 'bandpass':
      mag = r / filter.q / denom;
      break;
    case 'notch':
      mag = Math.abs(1 - r * r) / denom;
      break;
    default: // lowpass
      mag = 1 / denom;
      break;
  }
  return Number.isFinite(mag) ? Math.min(mag, 4) : 0;
}

function normalise(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak > 0) {
    for (let i = 0; i < samples.length; i++) samples[i] /= peak;
  }
  return samples;
}

// ---------------------------------------------------------------------------
// Offline render path
// ---------------------------------------------------------------------------

function offlineContextClass() {
  try {
    if (typeof OfflineAudioContext === 'function') return OfflineAudioContext;
  } catch {
    // fall through
  }
  try {
    if (typeof webkitOfflineAudioContext === 'function') return webkitOfflineAudioContext;
  } catch {
    // fall through
  }
  return null;
}

function addOscillator(ctx, destination, shape, freq, detuneCents, gainValue) {
  const osc = ctx.createOscillator();
  const imag = shapeCoefficients(shape);
  try {
    const wave = ctx.createPeriodicWave(new Float32Array(imag.length), imag, {
      disableNormalization: true, // we RMS-normalised the coefficients ourselves
    });
    osc.setPeriodicWave(wave);
  } catch {
    // PeriodicWave unavailable: nearest canonical type still shows something
    try {
      osc.type = ['sine', 'triangle', 'sawtooth', 'square'][Math.round(shape)] || 'sine';
    } catch {
      // ignore
    }
  }
  osc.frequency.value = freq;
  if (osc.detune && typeof osc.detune === 'object') osc.detune.value = detuneCents;
  else osc.frequency.value = freq * Math.pow(2, detuneCents / 1200);
  const gain = ctx.createGain();
  gain.gain.value = gainValue;
  osc.connect(gain);
  gain.connect(destination);
  osc.start(0);
}

/** Renders the patch offline and returns ~2 phase-aligned cycles, or null. */
async function offlineRenderSamples(patch, freq) {
  const AC = offlineContextClass();
  if (!AC) return null;
  const fBase = baseFrequency(patch, freq);
  const period = OFFLINE_SR / fBase;
  const windowLen = Math.max(4, Math.round(period * 2));
  // A few thousand samples: enough cycles that the biquad's startup
  // transient has died down before the drawn window at the end.
  const length = Math.max(2048, Math.ceil(period * 10));
  const ctx = new AC(1, length, OFFLINE_SR);

  let filter;
  if (patch.filter.type === 'vowel') {
    // The voices' own bank: parallel formant band-passes at the design's
    // gains, summed into one input node the oscillators feed.
    const bank = vowelBank(patch.filter.vowel, patch.filter.q);
    filter = ctx.createGain();
    bank.freqs.forEach((centre, k) => {
      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.frequency.value = centre;
      formant.Q.value = bank.Q;
      const level = ctx.createGain();
      level.gain.value = bank.gains[k];
      filter.connect(formant);
      formant.connect(level);
      level.connect(ctx.destination);
    });
  } else {
    filter = ctx.createBiquadFilter();
    try {
      filter.type = patch.filter.type;
    } catch {
      // ignore — default lowpass
    }
    filter.frequency.value = patch.filter.cutoff;
    filter.Q.value = patch.filter.q;
    filter.connect(ctx.destination);
  }

  const single = patch.source.shape2 === null;
  const mix = single ? 0 : patch.source.mix;
  addOscillator(ctx, filter, patch.source.shape1, fBase, 0, 1 - mix);
  if (!single && mix > 0) {
    addOscillator(ctx, filter, patch.source.shape2, fBase, patch.source.detune, mix);
  }

  const buffer = await ctx.startRendering();
  const data = buffer.getChannelData(0);
  if (!data || data.length < windowLen) return null;
  // Start on a whole-period boundary so the trace phase is stable per patch.
  const start = clampRange(
    Math.round(Math.floor((data.length - windowLen) / period) * period),
    0,
    data.length - windowLen
  );
  const out = new Float32Array(windowLen);
  for (let i = 0; i < windowLen; i++) out[i] = data[start + i];
  // Web Audio has no persistent seeded PRNG to hand a noise-buffer source,
  // so the noise-burst layer is the same deterministic math model the
  // fallback path uses, added on top of the offline-rendered oscillator.
  addNoiseBurst(patch, fBase, out, windowLen / OFFLINE_SR);
  return out;
}

// ---------------------------------------------------------------------------
// Math-model fallback (no OfflineAudioContext)
// ---------------------------------------------------------------------------

function mathModelSamples(patch, freq) {
  const fBase = baseFrequency(patch, freq);
  const single = patch.source.shape2 === null;
  const mix = single ? 0 : patch.source.mix;
  const f2 = fBase * Math.pow(2, patch.source.detune / 1200);

  // Pre-scale each harmonic by the filter magnitude at its own frequency, so
  // the summed series IS the filtered steady-state waveform.
  const c1 = shapeCoefficients(patch.source.shape1);
  const amp1 = new Float32Array(HARMONICS + 1);
  for (let n = 1; n <= HARMONICS; n++) {
    amp1[n] = (1 - mix) * c1[n] * filterMagnitude(patch.filter, n * fBase);
  }
  let amp2 = null;
  if (!single && mix > 0) {
    const c2 = shapeCoefficients(patch.source.shape2);
    amp2 = new Float32Array(HARMONICS + 1);
    for (let n = 1; n <= HARMONICS; n++) {
      amp2[n] = mix * c2[n] * filterMagnitude(patch.filter, n * f2);
    }
  }

  const out = new Float32Array(FALLBACK_SAMPLES);
  const cycles = 2;
  for (let i = 0; i < FALLBACK_SAMPLES; i++) {
    const t = (i / FALLBACK_SAMPLES) * (cycles / fBase);
    let s = 0;
    for (let n = 1; n <= HARMONICS; n++) {
      if (amp1[n]) s += amp1[n] * Math.sin(2 * Math.PI * n * fBase * t);
      if (amp2 && amp2[n]) s += amp2[n] * Math.sin(2 * Math.PI * n * f2 * t);
    }
    out[i] = s;
  }
  addNoiseBurst(patch, fBase, out, cycles / fBase);
  return out;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function cssColor(canvas, name, fallback) {
  try {
    const v = getComputedStyle(canvas).getPropertyValue(name);
    const s = typeof v === 'string' ? v.trim() : '';
    return s || fallback;
  } catch {
    return fallback;
  }
}

function currentDpr() {
  try {
    const raw = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return Math.min(MAX_DPR, raw);
  } catch {
    return 1;
  }
}

/**
 * Measures the canvas's current CSS box (no side effects on the canvas
 * itself) — the shared measurement step fitCanvas uses before it sizes the
 * backing store, and also what attachMultiScope's getLayout() falls back to
 * before a first frame has drawn. Holds at any CSS size, including a
 * fullscreen-scale (e.g. 3840×2160) box — this is plain arithmetic on
 * whatever getBoundingClientRect()/clientWidth/clientHeight report.
 */
// The last CSS size each canvas measured while it was laid out (2026-11-06).
const lastCssSize = new WeakMap();

function measureCanvasCssSize(canvas) {
  let w = 0;
  let h = 0;
  try {
    const rect = canvas.getBoundingClientRect();
    w = Math.round(rect.width);
    h = Math.round(rect.height);
  } catch {
    // fall through to the DOM-less fallbacks
  }
  w = w || canvas.clientWidth || 0;
  h = h || canvas.clientHeight || 0;
  if (w > 0 && h > 0) {
    lastCssSize.set(canvas, { w, h });
    return { w, h };
  }
  // A hidden canvas (its panel display:none) measures 0×0. It used to fall
  // back to canvas.width — the BACKING store, already in device pixels — so
  // every draw while hidden multiplied it by the pixel ratio: 600×240 grew
  // to 9600×3840 in four frames (2026-11-06 hunt). The last laid-out size
  // stands in, or a small default; never the backing store.
  return lastCssSize.get(canvas) || { w: 300, h: 120 };
}

/** Sizes the backing store to CSS px × dpr; returns the CSS-px draw size. */
function fitCanvas(canvas, ctx) {
  const dpr = currentDpr();
  const { w, h } = measureCanvasCssSize(canvas);
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;
  if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h, dpr };
}

// -- device-pixel snapping (crisp hairlines/text at any dpr) ---------------
//
// Coordinates are in CSS px but the canvas transform scales by `dpr`, so a
// coordinate that isn't a whole number of device pixels renders as a
// blurred antialiased edge. snapPixel rounds a CSS coordinate onto the
// device-pixel grid; snapHairline additionally offsets by half a device
// pixel so a 1-CSS-px-wide stroke centres on a single device pixel row
// instead of straddling two.

function snapPixel(v, dpr) {
  return Math.round(v * dpr) / dpr;
}

function snapHairline(v, dpr) {
  return snapPixel(v, dpr) + 0.5 / dpr;
}

/** Reads the three scope CSS vars once; callers on a per-frame loop cache this. */
function readScopeColors(canvas) {
  return {
    bg: cssColor(canvas, '--scope-bg', FALLBACK_BG),
    grid: cssColor(canvas, '--scope-grid', FALLBACK_GRID),
    trace: cssColor(canvas, '--scope-trace', FALLBACK_TRACE),
  };
}

/**
 * Backing-store fit + background fill + 8×4 graticule — the part every
 * scope frame shares, whether it draws zero, one, or several traces on top.
 */
function drawGraticule(canvas, ctx, colors) {
  const { w, h, dpr } = fitCanvas(canvas, ctx);
  const { bg, grid } = colors;

  // Defensive: a caller (the live-scope gain readout) may leave globalAlpha
  // non-1 after its own draw; every frame must start from a known state.
  ctx.globalAlpha = 1;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= GRID_COLS; i++) {
    const x = snapHairline((w * i) / GRID_COLS, dpr);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let j = 0; j <= GRID_ROWS; j++) {
    const y = snapHairline((h * j) / GRID_ROWS, dpr);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  return { w, h, dpr };
}

/**
 * Builds (beginPath..lineTo, no stroke()) the trace path for `samples` around
 * vertical centre `mid` at amplitude `amp`. The path outlives a stroke(), so a
 * caller stroking the same trace twice (glow, then line) builds it once.
 *
 * A live window is 4096 samples, several to every CSS pixel of the canvas.
 * Where there are more than two a pixel, each pixel column is drawn as the
 * lowest and highest sample in it, in the order they came: the same envelope
 * under a line two pixels wide, and no peak can be missed. This was
 * the single largest cost of the page in view (tests/power-budget-smoke.mjs).
 */
function buildTracePath(ctx, samples, w, mid, amp) {
  const n = samples.length;
  const yOf = (v) => mid - clampRange(v, -1.2, 1.2) * amp;
  ctx.beginPath();
  ctx.moveTo(0, yOf(samples[0]));
  const columns = Math.max(1, Math.round(w * TRACE_COLUMNS_PER_PX));
  if (n <= columns * 2) {
    for (let i = 1; i < n; i++) ctx.lineTo((w * i) / (n - 1), yOf(samples[i]));
    return;
  }
  for (let c = 0; c < columns; c++) {
    const from = Math.max(1, Math.floor((c * n) / columns));
    const to = Math.min(n - 1, Math.floor(((c + 1) * n) / columns));
    if (to <= from) continue;
    let lo = from;
    let hi = from;
    for (let i = from + 1; i < to; i++) {
      if (samples[i] < samples[lo]) lo = i;
      else if (samples[i] > samples[hi]) hi = i;
    }
    const first = Math.min(lo, hi);
    const second = Math.max(lo, hi);
    ctx.lineTo((w * first) / (n - 1), yOf(samples[first]));
    if (second !== first) ctx.lineTo((w * second) / (n - 1), yOf(samples[second]));
  }
  ctx.lineTo(w, yOf(samples[n - 1]));
}

/**
 * Strokes one trace (glow underlay + main line) in `color` over whatever is
 * already on the canvas. No-ops on too-short/missing sample sets, so a
 * caller can skip past a silent track just by not calling this.
 * `thin` (the front oscilloscope's multi-track composite preview) skips the
 * glow underlay and strokes a 1px line instead of 2px, so several overlaid
 * traces stay legible rather than blurring together.
 * `band` (v26 spread mode), if supplied, overrides the trace's vertical
 * centre/amplitude with `{ mid, amp }` instead of deriving them from the
 * full `h` — a track confined to its own horizontal band rather than the
 * whole canvas.
 */
function strokeTraceLine(ctx, samples, w, h, color, dimFactor, thin = false, band = null) {
  if (!samples || samples.length < 2) return;

  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const mid = band ? band.mid : h / 2;
  const amp = band ? band.amp : h * TRACE_HEIGHT;
  buildTracePath(ctx, samples, w, mid, amp);

  if (thin) {
    ctx.globalAlpha = dimFactor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }

  // Phosphor glow without per-frame shadowBlur: shadowBlur forces the canvas
  // backend to rasterise a soft-mask blur on every draw call; a wide,
  // low-alpha underlay stroke of the same trace is two ordinary path
  // strokes instead, at a fraction of the cost, same look.
  ctx.globalAlpha = GLOW_ALPHA * dimFactor;
  ctx.lineWidth = GLOW_LINE_WIDTH;
  ctx.stroke();

  ctx.globalAlpha = dimFactor;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/**
 * v26: strokes the "total" (post-effects master) trace — a dark outline
 * stroked first, then a white line on top, so it stays legible against both
 * the dark default scope background and a light-themed one without being
 * derived from either theme's colour tokens (see the attachMultiScope doc
 * comment's "v26 total trace" section for why it's deliberately
 * theme-invariant). Same no-op-on-too-short-samples contract as
 * strokeTraceLine; takes an explicit `mid`/`amp` rather than a `{ w, h }`
 * pair since both attachMultiScope draw paths (overlay: full-canvas;
 * spread: its own band) already have those numbers computed.
 */
function strokeTotalTraceLine(ctx, samples, w, mid, amp, dimFactor) {
  if (!samples || samples.length < 2) return;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.globalAlpha = dimFactor;

  ctx.strokeStyle = TOTAL_TRACE_OUTLINE_COLOR;
  ctx.lineWidth = TOTAL_TRACE_OUTLINE_WIDTH;
  buildTracePath(ctx, samples, w, mid, amp);
  ctx.stroke();

  ctx.strokeStyle = TOTAL_TRACE_COLOR;
  ctx.lineWidth = TOTAL_TRACE_LINE_WIDTH;
  ctx.stroke();

  ctx.globalAlpha = 1;
}

/**
 * `colors`, if supplied, skips the getComputedStyle reads (attachLiveScope
 * passes its cached theme colours in on every frame; renderPatchWave's
 * one-shot static render reads fresh each call).
 */
function drawScope(canvas, ctx, samples, colors, opts) {
  const resolved = colors || readScopeColors(canvas);
  const { w, h, dpr } = drawGraticule(canvas, ctx, resolved);
  const dimFactor = opts && opts.dim ? DIM_ALPHA : 1;
  strokeTraceLine(ctx, samples, w, h, resolved.trace, dimFactor);
  return { w, h, dpr };
}

/** Tiny corner readout of the current auto-gain; no-ops without fillText (bare Node). */
function drawGainReadout(ctx, w, h, label, color, dpr = 1) {
  if (typeof ctx.fillText !== 'function') return;
  try {
    ctx.font = READOUT_FONT;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.globalAlpha = READOUT_ALPHA;
    ctx.fillStyle = color;
    ctx.fillText(label, snapPixel(w - READOUT_PAD, dpr), snapPixel(h - READOUT_PAD, dpr));
    ctx.globalAlpha = 1;
  } catch {
    // a readout failure must never break the trace draw
  }
}

/** measureText, if the canvas supports it; a monospace-width guess otherwise. */
function textWidthEstimate(ctx, text) {
  try {
    if (typeof ctx.measureText === 'function') {
      const m = ctx.measureText(text);
      if (m && typeof m.width === 'number' && m.width > 0) return m.width;
    }
  } catch {
    // fall through to the estimate
  }
  return text.length * 6;
}

/**
 * Small canvas-drawn legend row along the bottom: a colour swatch + id per
 * entry, left to right. Labelling only — non-interactive, the caller's page
 * owns track selection UI. No-ops without fillText (bare Node).
 */
function drawMultiScopeLegend(ctx, w, h, entries, dpr) {
  if (!entries.length || typeof ctx.fillText !== 'function') return;
  try {
    ctx.font = MULTISCOPE_LEGEND_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const y = snapPixel(h - MULTISCOPE_LEGEND_PAD, dpr);
    let x = MULTISCOPE_LEGEND_PAD;
    for (const { id, color } of entries) {
      ctx.globalAlpha = MULTISCOPE_LEGEND_ALPHA;
      ctx.fillStyle = color;
      ctx.fillRect(
        snapPixel(x, dpr),
        snapPixel(y - MULTISCOPE_LEGEND_SWATCH, dpr),
        MULTISCOPE_LEGEND_SWATCH,
        MULTISCOPE_LEGEND_SWATCH
      );
      x += MULTISCOPE_LEGEND_SWATCH + 4;
      ctx.fillText(id, snapPixel(x, dpr), y);
      x += textWidthEstimate(ctx, id) + MULTISCOPE_LEGEND_GAP;
    }
    ctx.globalAlpha = 1;
  } catch {
    ctx.globalAlpha = 1;
  }
}

function observeResize(canvas, callback) {
  try {
    if (typeof ResizeObserver !== 'function') return null;
    const ro = new ResizeObserver(callback);
    try {
      // device-pixel-content-box also fires on devicePixelRatio changes
      ro.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      ro.observe(canvas);
    }
    return ro;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// renderPatchWave — coalesced static trace
// ---------------------------------------------------------------------------

const patchJobs = new WeakMap(); // canvas -> { busy, queued, waiters, last, ro }
const liveCanvases = new WeakSet(); // canvases currently owned by a live scope

async function renderOnce(canvas, patch, opts) {
  const p = sanitisePatch(patch);
  const freq = inRange(opts && opts.freq, 20, 4000, 220);
  let samples = null;
  try {
    samples = await offlineRenderSamples(p, freq);
  } catch {
    samples = null;
  }
  if (!samples) {
    try {
      samples = mathModelSamples(p, freq);
    } catch {
      samples = null;
    }
  }
  try {
    let ctx = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (ctx) drawScope(canvas, ctx, samples ? normalise(samples) : null);
  } catch {
    // a draw failure must not reject the caller's promise chain
  }
}

async function pumpJobs(canvas, job) {
  job.busy = true;
  while (job.queued) {
    const { patch, opts } = job.queued;
    job.queued = null;
    const waiters = job.waiters;
    job.waiters = [];
    await renderOnce(canvas, patch, opts);
    for (const resolve of waiters) resolve();
  }
  job.busy = false;
}

/**
 * Let go of a static trace's canvas: its resize observer and its job. The
 * editor calls this on teardown (2026-11-06: an observer was released only
 * when a resize reached a detached canvas, and a canvas hidden before it was
 * detached never reported one — churn-drive counted one observation left
 * behind per editor opened).
 */
export function releasePatchWave(canvas) {
  const job = canvas ? patchJobs.get(canvas) : null;
  if (!job) return;
  try { job.ro && job.ro.disconnect && job.ro.disconnect(); } catch { /* gone already */ }
  patchJobs.delete(canvas);
}

export function renderPatchWave(canvas, patch, opts) {
  if (!canvas || typeof canvas.getContext !== 'function') return Promise.resolve();
  let job = patchJobs.get(canvas);
  if (!job) {
    job = { busy: false, queued: null, waiters: [], last: null, ro: null };
    patchJobs.set(canvas, job);
    job.ro = observeResize(canvas, () => {
      // 2026-11-06 hunt: an editor rebuild (container.innerHTML = '') left
      // the old canvas observed for ever, and its 0×0 report re-rendered a
      // whole offline trace for a canvas nobody can see. A detached canvas
      // lets go of its observer; a hidden one (0×0) skips the render.
      if (canvas.isConnected === false) {
        try { job.ro && job.ro.disconnect && job.ro.disconnect(); } catch { /* gone already */ }
        patchJobs.delete(canvas);
        return;
      }
      if (liveCanvases.has(canvas) || !job.last) return;
      try {
        const r = canvas.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return;
      } catch { /* no layout API: render as before */ }
      renderPatchWave(canvas, job.last.patch, job.last.opts);
    });
  }
  job.last = { patch, opts };
  return new Promise((resolve) => {
    job.queued = { patch, opts };
    job.waiters.push(resolve);
    if (!job.busy) pumpJobs(canvas, job);
  });
}

// -- renderPatchWaveComposite — front oscilloscope's stopped-state preview --
// A separate, simpler token-based coalescer (not the patchJobs queue above):
// each call fully supersedes the last, there's no live/analyser handle to
// protect, and entries render into ONE shared drawScope pass rather than
// draw independently (renderPatchWave per track would each clear the
// canvas and erase the previous track's trace).
const compositeJobs = new WeakMap(); // canvas -> { token }

export function renderPatchWaveComposite(canvas, entries) {
  if (!canvas || typeof canvas.getContext !== 'function') return Promise.resolve();
  const job = compositeJobs.get(canvas) || { token: 0 };
  compositeJobs.set(canvas, job);
  const token = ++job.token;
  return renderCompositeOnce(canvas, Array.isArray(entries) ? entries : [], job, token);
}

async function renderCompositeOnce(canvas, entries, job, token) {
  const rendered = [];
  for (const entry of entries) {
    if (!entry || !entry.patch) continue;
    const p = sanitisePatch(entry.patch);
    const freq = inRange(entry.freq, 20, 4000, 220);
    let samples = null;
    try {
      samples = await offlineRenderSamples(p, freq);
    } catch {
      samples = null;
    }
    if (!samples) {
      try {
        samples = mathModelSamples(p, freq);
      } catch {
        samples = null;
      }
    }
    if (job.token !== token) return; // a newer call superseded this one mid-flight
    if (samples) rendered.push({ samples: normalise(samples), id: entry.id });
  }
  if (job.token !== token) return;
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return;
  try {
    const colors = readScopeColors(canvas);
    const { w, h } = drawGraticule(canvas, ctx, colors);
    for (const { samples, id } of rendered) {
      strokeTraceLine(ctx, samples, w, h, trackColor(canvas, id), 1, true);
    }
  } catch {
    // a draw failure must not reject the caller's promise chain
  }
}

// ---------------------------------------------------------------------------
// Shared live-trace state, auto-gain, and rAF-loop lifecycle
// (attachLiveScope and attachMultiScope both build on these.)
// ---------------------------------------------------------------------------

/** Per-analyser scratch: sample buffers + auto-gain + trigger-scroll state. */
function createTraceState() {
  return { floatBuf: null, byteBuf: null, gainPeak: 0, lastGainTs: null, scrollOffset: 0 };
}

// A longer time-domain window means a slow, near-DC-per-buffer pad still has
// somewhere for the trigger/scroll to find motion in. Only ever grow an
// analyser's fftSize — never shrink one a caller deliberately set higher.
function bumpFftSize(analyser) {
  try {
    if (typeof analyser.fftSize === 'number' && analyser.fftSize < LIVE_FFT_SIZE) {
      analyser.fftSize = LIVE_FFT_SIZE;
    }
  } catch {
    // analyser rejected the resize (e.g. a stub/mock) — keep its current fftSize
  }
}

/** Reads one frame of time-domain samples into `state`'s reused buffer(s). */
function readAnalyserSamples(analyser, state) {
  const useFloat = typeof analyser.getFloatTimeDomainData === 'function';
  const useByte = !useFloat && typeof analyser.getByteTimeDomainData === 'function';
  if (!useFloat && !useByte) return null;
  const size = analyser.fftSize || (analyser.frequencyBinCount ? analyser.frequencyBinCount * 2 : 1024);
  if (useFloat) {
    if (!state.floatBuf || state.floatBuf.length !== size) state.floatBuf = new Float32Array(size);
    analyser.getFloatTimeDomainData(state.floatBuf);
    return state.floatBuf;
  }
  if (!state.byteBuf || state.byteBuf.length !== size) state.byteBuf = new Uint8Array(size);
  analyser.getByteTimeDomainData(state.byteBuf);
  if (!state.floatBuf || state.floatBuf.length !== size) state.floatBuf = new Float32Array(size);
  for (let i = 0; i < size; i++) state.floatBuf[i] = (state.byteBuf[i] - 128) / 128;
  return state.floatBuf;
}

function bufferPeak(data) {
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > peak) peak = a;
  }
  return peak;
}

/** One-pole attack / half-life decay of `state.gainPeak` towards `target`. */
function updateGainPeak(state, target, ts) {
  if (state.lastGainTs === null) {
    state.gainPeak = target;
    state.lastGainTs = typeof ts === 'number' ? ts : 0;
    return;
  }
  const dt = typeof ts === 'number' ? Math.max(0, ts - state.lastGainTs) : 0;
  if (typeof ts === 'number') state.lastGainTs = ts;
  if (target >= state.gainPeak) {
    const alpha = 1 - Math.exp(-dt / GAIN_ATTACK_MS);
    state.gainPeak += (target - state.gainPeak) * alpha;
  } else {
    const decay = Math.pow(0.5, dt / GAIN_DECAY_HALF_LIFE_MS);
    state.gainPeak = target + (state.gainPeak - target) * decay;
  }
}

// One scratch buffer per caller slot, reused frame to frame (2026-11-06 hunt:
// a fresh Float32Array per track per frame was ~2.9 MB/s of garbage at 30 fps
// with six tracks). A trace is drawn before the next is scaled, so a slot is
// free again by the time it is asked for.
const scaleScratch = new Map();
function scaleWindow(win, factor, slot = 'default') {
  if (factor === 1) return win;
  let out = scaleScratch.get(slot);
  if (!out || out.length !== win.length) {
    out = new Float32Array(win.length);
    scaleScratch.set(slot, out);
  }
  for (let i = 0; i < win.length; i++) out[i] = win[i] * factor;
  return out;
}

/**
 * Rising-edge trigger: start the trace at a −→+ zero crossing. Slow pads are
 * near-DC across a single buffer and may have no edge at all in the search
 * window — falling back to a fixed start then looks frozen frame to frame
 * even though fresh data IS arriving, because the same window position gets
 * redrawn every time. Instead, walk `state.scrollOffset` forward each frame
 * so the trace still visibly scrolls.
 */
function triggeredWindow(state, data) {
  const windowLen = Math.max(2, Math.floor(data.length / 2));
  const searchEnd = data.length - windowLen;
  for (let i = 1; i < searchEnd; i++) {
    if (data[i - 1] <= 0 && data[i] > 0) {
      return data.subarray ? data.subarray(i, i + windowLen) : data;
    }
  }
  const maxStart = Math.max(0, data.length - windowLen);
  if (maxStart > 0) state.scrollOffset = (state.scrollOffset + SCROLL_STEP_SAMPLES) % (maxStart + 1);
  const start = Math.min(state.scrollOffset, maxStart);
  return data.subarray ? data.subarray(start, start + windowLen) : data;
}

function isDocumentHidden() {
  try {
    return typeof document !== 'undefined' && !!document.hidden;
  } catch {
    return false;
  }
}

// Every requestAnimationFrame makes the browser run a whole frame, drawn or
// not. So after a drawn frame the loop sleeps on a timer until this long
// before the next one is due, and only then asks for a frame: the display
// still decides when it lands, and the frames in between are never made.
const FRAME_REST_MARGIN_MS = 15;

/** The audio clock behind this analyser is stopped, so its samples cannot change. */
function isClockHeld(analyser) {
  const state = analyser && analyser.context && analyser.context.state;
  return typeof state === 'string' && state !== 'running';
}

/**
 * Shared rAF-loop lifecycle: 30fps cap, 2fps under prefers-reduced-motion
 * (timestamp-gated on the frame clock, asleep on a timer between frames),
 * IntersectionObserver viewport gating, document.hidden pause, and a
 * resize-triggered redraw while paused/no-rAF so a frozen frame stays
 * current. `onVisible`, if supplied, fires when the tab becomes visible
 * again, before the loop resumes — attachMultiScope hangs its "identity
 * changed without a 'state' event" analyser re-fetch off this. `isStill`, if
 * supplied, is asked after each drawn frame: true (a paused piece) ends the
 * loop on that frame, and poke() starts it again when something changed.
 */
function createRafLoop(canvas, drawFrame, { onVisible, isStill } = {}) {
  let destroyed = false;
  let rafId = null;
  let restTimer = null; // asleep between two frames
  let still = false; // ended by isStill, not by being hidden or destroyed
  let inView = true; // no IO support → this axis never pauses the loop
  let intersectionObserver = null;

  function stopLoop() {
    if (restTimer !== null) {
      clearTimeout(restTimer);
      restTimer = null;
    }
    if (rafId !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      } catch {
        // ignore
      }
      rafId = null;
    }
  }

  function ensureLoop() {
    if (destroyed || rafId !== null || restTimer !== null || isDocumentHidden() || !inView) return;
    still = false;
    const reqAF = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
    if (!reqAF) {
      drawFrame(); // no rAF (bare Node): single static frame
      return;
    }
    let lastFrameTs = -Infinity;
    const loop = (ts) => {
      if (destroyed || isDocumentHidden() || !inView) {
        rafId = null;
        return;
      }
      const interval = frameIntervalMs();
      if (ts - lastFrameTs >= interval) {
        lastFrameTs = ts;
        drawFrame(ts);
        if (typeof isStill === 'function' && isStill()) {
          still = true;
          rafId = null;
          return;
        }
        rafId = null;
        restTimer = setTimeout(() => {
          restTimer = null;
          rafId = reqAF(loop);
        }, interval - FRAME_REST_MARGIN_MS);
        return;
      }
      rafId = reqAF(loop);
    };
    rafId = reqAF(loop);
  }

  function onIntersect(entries) {
    try {
      const entry = entries && entries[entries.length - 1];
      inView = entry ? !!entry.isIntersecting : true;
    } catch {
      inView = true;
    }
    if (inView) ensureLoop();
    else stopLoop();
  }
  try {
    if (typeof IntersectionObserver === 'function') {
      intersectionObserver = new IntersectionObserver(onIntersect, { threshold: 0 });
      intersectionObserver.observe(canvas);
    }
  } catch {
    intersectionObserver = null;
  }

  function onVisibilityChange() {
    if (isDocumentHidden()) {
      stopLoop();
      return;
    }
    if (typeof onVisible === 'function') {
      try {
        onVisible();
      } catch {
        // ignore
      }
    }
    ensureLoop();
  }
  try {
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
  } catch {
    // ignore
  }

  const ro = observeResize(canvas, () => {
    if (!destroyed && rafId === null && restTimer === null) {
      try {
        drawFrame();
      } catch {
        // ignore
      }
    }
  });

  return {
    start: ensureLoop,
    /** Something other than the sound changed: redraw, if the loop ended as still. */
    poke() {
      if (still) ensureLoop();
    },
    stop() {
      if (destroyed) return;
      destroyed = true;
      stopLoop();
      try {
        if (ro) ro.disconnect();
      } catch {
        // ignore
      }
      try {
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
      } catch {
        // ignore
      }
      try {
        if (intersectionObserver) intersectionObserver.disconnect();
      } catch {
        // ignore
      }
    },
  };
}

// ---------------------------------------------------------------------------
// attachLiveScope — rAF time-domain trace
// ---------------------------------------------------------------------------

export function attachLiveScope(canvas, analyser) {
  if (!canvas || typeof canvas.getContext !== 'function' || !analyser) {
    return { destroy() {} };
  }
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return { destroy() {} };

  const useFloat = typeof analyser.getFloatTimeDomainData === 'function';
  const useByte = typeof analyser.getByteTimeDomainData === 'function';
  if (!useFloat && !useByte) return { destroy() {} };

  bumpFftSize(analyser);

  let destroyed = false;
  const trace = createTraceState();

  liveCanvases.add(canvas);

  // -- theme colours: read once, refresh only on an actual theme flip -----
  // (drawScope used to call getComputedStyle 3x per frame at up to 30fps;
  // caching turns that into 1x per attach + 1x per prefers-color-scheme flip.)
  let themeColors = readScopeColors(canvas);
  let themeMedia = null;
  function onThemeChange() {
    themeColors = readScopeColors(canvas);
    loop.poke();
  }
  try {
    themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof themeMedia.addEventListener === 'function') {
      themeMedia.addEventListener('change', onThemeChange);
    } else if (typeof themeMedia.addListener === 'function') {
      themeMedia.addListener(onThemeChange);
    }
  } catch {
    themeMedia = null;
  }

  function drawFrame(ts) {
    try {
      const data = readAnalyserSamples(analyser, trace);
      updateGainPeak(trace, bufferPeak(data), ts);
      const silent = trace.gainPeak < SILENCE_FLOOR;
      const gain = silent ? 0 : Math.min(GAIN_MAX, 1 / trace.gainPeak);
      const window = triggeredWindow(trace, data);
      const size = drawScope(canvas, ctx, scaleWindow(window, gain), themeColors, { dim: silent });
      if (size) {
        const label = silent ? 'silent' : `×${gain.toFixed(1)} (${(20 * Math.log10(gain)).toFixed(1)} dB)`;
        drawGainReadout(ctx, size.w, size.h, label, themeColors.trace, size.dpr);
      }
    } catch {
      // never let a draw error kill the loop
    }
  }

  const loop = createRafLoop(canvas, drawFrame, { isStill: () => isClockHeld(analyser) });
  loop.start();
  // Paused, the trace is one still picture; the clock starting again wakes it.
  const clock = analyser.context && typeof analyser.context.addEventListener === 'function'
    ? analyser.context : null;
  if (clock) clock.addEventListener('statechange', loop.poke);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      loop.stop();
      if (clock) clock.removeEventListener('statechange', loop.poke);
      liveCanvases.delete(canvas);
      try {
        if (themeMedia) {
          if (typeof themeMedia.removeEventListener === 'function') {
            themeMedia.removeEventListener('change', onThemeChange);
          } else if (typeof themeMedia.removeListener === 'function') {
            themeMedia.removeListener(onThemeChange);
          }
        }
      } catch {
        // ignore
      }
    },
  };
}

// ---------------------------------------------------------------------------
// attachMultiScope — one phosphor trace per track, engine-driven
// ---------------------------------------------------------------------------

// -- track registry (engine.getTracks(), feature-detected) ----------------
//
// attachMultiScope prefers the live engine.getTracks() list — for lane
// count/order AND legend labels — over the hardcoded MULTISCOPE_ALL_TRACKS
// fallback above. This module imports nothing (see the header doc), so this
// is a local reimplementation of the same validate-or-null shape used in
// visualiser.js's own trackRegistryFromEngine().

/** Validates engine.getTracks(); any entry missing a non-empty string `id` invalidates the whole list. */
function normaliseTrackRegistry(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry.id !== 'string' || !entry.id) return null;
    out.push({
      id: entry.id,
      label: typeof entry.label === 'string' && entry.label ? entry.label : entry.id,
      colourToken: typeof entry.colourToken === 'string' && entry.colourToken
        ? entry.colourToken
        : `--track-${entry.id}`,
    });
  }
  return out;
}

/** engine.getTracks(), feature-detected and validated; null if unavailable/malformed. */
function trackRegistryFromEngine(engine) {
  try {
    if (typeof engine?.getTracks === 'function') {
      return normaliseTrackRegistry(engine.getTracks());
    }
  } catch {
    // fall through to the caller's fallback
  }
  return null;
}

function fallbackTrackHue(id, allTracks = MULTISCOPE_ALL_TRACKS) {
  const i = allTracks.indexOf(id);
  return Math.round((360 * (i < 0 ? 0 : i)) / allTracks.length);
}

/** `colourTokens`, if supplied, prefers a registry track's own colourToken field over the `--track-<id>` convention. */
function trackColor(canvas, id, allTracks = MULTISCOPE_ALL_TRACKS, colourTokens = null) {
  const token = (colourTokens && colourTokens[id]) || `--track-${id}`;
  return cssColor(canvas, token, `hsl(${fallbackTrackHue(id, allTracks)}, 70%, 55%)`);
}

function isDomElement(el) {
  return !!el && typeof el.appendChild === 'function' && typeof el.removeChild === 'function';
}

/** Filters/dedupes a requested track list to known ids, in caller order; falls back to all of `allTracks`. */
function normaliseTracks(ids, allTracks = MULTISCOPE_ALL_TRACKS) {
  if (!Array.isArray(ids)) return [...allTracks];
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (typeof id === 'string' && allTracks.includes(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function attachMultiScope(canvas, engine, opts) {
  const inert = {
    destroy() {},
    setTracks() {},
    setSpread() {},
    setTotalVisible() {},
    getLayout() {
      return { width: 0, height: 0, dpr: 1, spread: false, bands: [] };
    },
  };
  if (!canvas || typeof canvas.getContext !== 'function' || !engine) return inert;
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return inert;

  // -- track registry (engine.getTracks(), feature-detected at attach) ----
  //
  // Drives the default/known track set (fallback list, legend order, colour
  // lookup) throughout this instance — a future user track just means a
  // different-length ALL_TRACKS here, nothing below hardcodes "six".
  const registryTracks = trackRegistryFromEngine(engine);
  const ALL_TRACKS = registryTracks ? registryTracks.map((t) => t.id) : MULTISCOPE_ALL_TRACKS;
  const TRACK_LABELS = registryTracks
    ? Object.fromEntries(registryTracks.map((t) => [t.id, t.label]))
    : Object.fromEntries(MULTISCOPE_ALL_TRACKS.map((id) => [id, id]));
  const TRACK_COLOUR_TOKENS = registryTracks
    ? Object.fromEntries(registryTracks.map((t) => [t.id, t.colourToken]))
    : Object.fromEntries(MULTISCOPE_ALL_TRACKS.map((id) => [id, `--track-${id}`]));

  let destroyed = false;
  let selected = normaliseTracks(opts && opts.tracks, ALL_TRACKS);
  const trackStates = new Map(); // track id -> createTraceState() + { analyser }

  // -- v26: spread mode + total (master) trace -----------------------------
  let spread = !!(opts && opts.spread);
  let totalAnalyser = (opts && opts.totalAnalyser) || null;
  let totalVisible = false; // default hidden — see the doc comment's "v26 total trace" section
  const totalTraceState = createTraceState();
  if (totalAnalyser) bumpFftSize(totalAnalyser);
  let lastLayout = null; // getLayout()'s cache of the most recently drawn frame's band geometry

  // v27: spread-mode labels are dismissable. A click on a label's hit zone
  // (the top-left strip of any band) hides every label; once hidden, ANY
  // click on the canvas restores them. Overlay mode ignores clicks entirely.
  let spreadLabelsHidden = false;
  const SPREAD_LABEL_HIT_W = 140; // CSS px — generous, labels are short words
  const SPREAD_LABEL_HIT_H = 20;
  function onCanvasClick(event) {
    if (!spread) return;
    if (spreadLabelsHidden) {
      spreadLabelsHidden = false;
      loop.poke();
      return;
    }
    const layout = lastLayout;
    if (!layout || !layout.spread) return;
    let x = event.offsetX;
    let y = event.offsetY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      if (!rect) return;
      x = event.clientX - rect.left;
      y = event.clientY - rect.top;
    }
    const hit = layout.bands.some(
      (band) =>
        x >= 0 && x <= SPREAD_LABEL_HIT_W && y >= band.top && y <= band.top + SPREAD_LABEL_HIT_H
    );
    if (hit) {
      spreadLabelsHidden = true;
      loop.poke();
    }
  }
  if (typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('click', onCanvasClick);
  }

  liveCanvases.add(canvas);

  function getTrackState(id) {
    let st = trackStates.get(id);
    if (!st) {
      st = { analyser: null, ...createTraceState() };
      trackStates.set(id, st);
    }
    return st;
  }

  // -- theme + per-track colours: cache, refresh only on an actual theme flip --
  let themeColors = readScopeColors(canvas);
  let trackColors = new Map();
  function refreshColors() {
    themeColors = readScopeColors(canvas);
    trackColors = new Map(ALL_TRACKS.map((id) => [id, trackColor(canvas, id, ALL_TRACKS, TRACK_COLOUR_TOKENS)]));
    syncLegend();
  }

  // -- DOM legend (opts.legendContainer) — see the doc comment above -------
  const legendContainer = opts && isDomElement(opts.legendContainer) ? opts.legendContainer : null;
  const onSelectionChange =
    opts && typeof opts.onSelectionChange === 'function' ? opts.onSelectionChange : null;
  const legendButtons = new Map(); // track id -> { btn, dot, onClick, onDblClick }
  let pendingClickId = null;
  let pendingClickTimer = null;
  let longPressTimer = null;
  let suppressClickUntil = 0; // a long-press's own release click is swallowed until this time
  function clearLongPress() {
    if (longPressTimer !== null) {
      try {
        clearTimeout(longPressTimer);
      } catch {
        // ignore
      }
    }
    longPressTimer = null;
  }
  let preSoloSelection = null; // selection to restore on the soloed track's second dblclick

  function syncLegend() {
    if (!legendContainer) return;
    try {
      for (const [id, { btn, dot }] of legendButtons) {
        btn.setAttribute('aria-pressed', selected.includes(id) ? 'true' : 'false');
        dot.style.backgroundColor = trackColors.get(id) || themeColors.trace;
      }
    } catch {
      // a legend sync failure must never break the trace loop
    }
  }

  /** setTracks()'s path: updates the drawn set + legend, no callback (caller-driven, not user-driven). */
  function applySelectionSilently(next) {
    selected = normaliseTracks(next, ALL_TRACKS);
    syncLegend();
    loop.poke();
  }

  /** Legend-driven path (click/dblclick): updates the set, legend, AND fires onSelectionChange. */
  function applySelectionFromLegend(next) {
    applySelectionSilently(next);
    if (onSelectionChange) {
      try {
        onSelectionChange([...selected]);
      } catch {
        // a consumer callback failure must never break the trace loop
      }
    }
  }

  function toggleTrack(id) {
    preSoloSelection = null; // a manual toggle supersedes any pending solo-restore
    const idx = selected.indexOf(id);
    applySelectionFromLegend(idx >= 0 ? selected.filter((t) => t !== id) : [...selected, id]);
  }

  function soloTrack(id) {
    const alreadySoloedOnId = preSoloSelection !== null && selected.length === 1 && selected[0] === id;
    if (alreadySoloedOnId) {
      applySelectionFromLegend(preSoloSelection);
      preSoloSelection = null;
      return;
    }
    if (preSoloSelection === null) preSoloSelection = [...selected];
    applySelectionFromLegend([id]);
  }

  function clearPendingClick() {
    if (pendingClickTimer !== null) {
      try {
        clearTimeout(pendingClickTimer);
      } catch {
        // ignore
      }
    }
    pendingClickTimer = null;
    pendingClickId = null;
  }

  // Click vs dblclick disambiguation: a plain click's toggle is delayed
  // MULTISCOPE_LEGEND_CLICK_DELAY_MS behind a timer; a second click on the
  // SAME button within that window cancels the pending toggle (so no
  // toggle-then-correct flicker) and lets the native dblclick event solo.
  function onLegendClick(id, evt) {
    // The click that ends a long-press already soloed on the hold; swallow it.
    if (suppressClickUntil && Date.now() < suppressClickUntil) {
      suppressClickUntil = 0;
      return;
    }
    suppressClickUntil = 0;
    // Alt/Option-click solos at once: no double-click window to wait out.
    if (evt && evt.altKey) {
      clearPendingClick();
      soloTrack(id);
      return;
    }
    if (pendingClickTimer !== null && pendingClickId === id) {
      clearPendingClick();
      return;
    }
    clearPendingClick();
    pendingClickId = id;
    pendingClickTimer = setTimeout(() => {
      pendingClickTimer = null;
      pendingClickId = null;
      toggleTrack(id);
    }, MULTISCOPE_LEGEND_CLICK_DELAY_MS);
  }

  function onLegendPointerDown(id, evt) {
    if (evt && evt.button !== undefined && evt.button !== 0) return;
    clearLongPress();
    suppressClickUntil = 0;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      suppressClickUntil = Date.now() + 1500;
      clearPendingClick();
      soloTrack(id);
    }, MULTISCOPE_LEGEND_LONGPRESS_MS);
  }

  function onLegendDblClick(id) {
    clearPendingClick();
    soloTrack(id);
  }

  function buildLegend() {
    if (!legendContainer) return;
    try {
      legendContainer.textContent = '';
      legendButtons.clear();
      for (const id of ALL_TRACKS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'scope-legend-track';
        btn.setAttribute('aria-pressed', selected.includes(id) ? 'true' : 'false');
        const dot = document.createElement('span');
        dot.className = 'scope-legend-dot';
        dot.style.backgroundColor = trackColors.get(id) || themeColors.trace;
        const label = document.createElement('span');
        label.className = 'scope-legend-label';
        label.textContent = TRACK_LABELS[id] || id;
        btn.appendChild(dot);
        btn.appendChild(label);
        const onClick = (evt) => onLegendClick(id, evt);
        const onDblClick = () => onLegendDblClick(id);
        const onDown = (evt) => onLegendPointerDown(id, evt);
        btn.addEventListener('click', onClick);
        btn.addEventListener('dblclick', onDblClick);
        btn.addEventListener('pointerdown', onDown);
        btn.addEventListener('pointerup', clearLongPress);
        btn.addEventListener('pointerleave', clearLongPress);
        btn.addEventListener('pointercancel', clearLongPress);
        legendContainer.appendChild(btn);
        legendButtons.set(id, { btn, dot, onClick, onDblClick, onDown });
      }
    } catch {
      // a legend build failure must never break the trace loop
    }
  }

  function destroyLegend() {
    clearPendingClick();
    clearLongPress();
    if (!legendContainer) return;
    try {
      for (const { btn, onClick, onDblClick, onDown } of legendButtons.values()) {
        btn.removeEventListener('click', onClick);
        btn.removeEventListener('dblclick', onDblClick);
        btn.removeEventListener('pointerdown', onDown);
        btn.removeEventListener('pointerup', clearLongPress);
        btn.removeEventListener('pointerleave', clearLongPress);
        btn.removeEventListener('pointercancel', clearLongPress);
      }
      legendContainer.textContent = '';
    } catch {
      // ignore
    }
    legendButtons.clear();
  }

  refreshColors();
  buildLegend();
  let themeMedia = null;
  function onThemeChange() {
    refreshColors();
    loop.poke();
  }
  try {
    themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof themeMedia.addEventListener === 'function') {
      themeMedia.addEventListener('change', onThemeChange);
    } else if (typeof themeMedia.addListener === 'function') {
      themeMedia.addListener(onThemeChange);
    }
  } catch {
    themeMedia = null;
  }

  // -- analyser identity: lazily re-fetched, never polled per frame -------
  // Mirrors the page's own single-scope pattern: re-fetch engine.getAnalysers()
  // on the engine's 'state' event, and again when the tab becomes visible
  // (a context rebuild — e.g. iOS interrupt recovery — can swap analyser
  // node identity without ever emitting 'state').
  function refreshAnalysers() {
    let analysers = null;
    try {
      if (engine.running && typeof engine.getAnalysers === 'function') {
        analysers = engine.getAnalysers() || null;
      }
    } catch {
      analysers = null;
    }
    for (const id of ALL_TRACKS) {
      const st = getTrackState(id);
      const next = (analysers && analysers[id]) || null;
      if (next !== st.analyser) {
        st.analyser = next;
        st.floatBuf = null;
        st.byteBuf = null;
        st.gainPeak = 0;
        st.lastGainTs = null;
        st.scrollOffset = 0;
        if (next) bumpFftSize(next);
      }
    }
    // The total trace follows the engine's master tap too, so a rebuilt
    // context does not leave it reading a closed one.
    const nextTotal = analysers && analysers.total;
    if (nextTotal && nextTotal !== totalAnalyser) {
      totalAnalyser = nextTotal;
      Object.assign(totalTraceState, createTraceState());
      bumpFftSize(nextTotal);
    }
  }
  refreshAnalysers();

  let unsubState = null;
  let unsubRebuilt = null;
  try {
    if (typeof engine.on === 'function') {
      unsubState = engine.on('state', () => {
        refreshAnalysers();
        loop.poke();
      });
      // 2026-11-06 hunt: a rebuilt AudioContext (resume() after an iOS
      // interruption or a rate change) swaps every analyser and emits only
      // 'rebuilt', so the traces kept reading the dead context until the
      // next Stop/Play.
      unsubRebuilt = engine.on('rebuilt', () => refreshAnalysers());
    }
  } catch {
    unsubState = null;
  }

  /** One track's trace for the current frame; `band` non-null confines it to a spread-mode row instead of the full h. */
  function drawTrackTrace(id, ts, w, h, band) {
    const st = getTrackState(id);
    const analyser = st.analyser;
    if (!analyser) return;
    const data = readAnalyserSamples(analyser, st);
    if (!data) return;
    updateGainPeak(st, bufferPeak(data), ts);
    if (st.gainPeak < SILENCE_FLOOR) return; // silent: draw nothing, no flat-line clutter
    const gain = Math.min(GAIN_MAX, 1 / st.gainPeak);
    const windowSamples = triggeredWindow(st, data);
    const color = trackColors.get(id) || themeColors.trace;
    strokeTraceLine(ctx, scaleWindow(windowSamples, gain), w, h, color, 1, false, band);
  }

  /** The v26 total (master) trace for the current frame, at vertical centre `mid`/amplitude `amp`. */
  function drawTotalTrace(ts, w, mid, amp) {
    if (!totalVisible || !totalAnalyser) return;
    const data = readAnalyserSamples(totalAnalyser, totalTraceState);
    if (!data) return;
    updateGainPeak(totalTraceState, bufferPeak(data), ts);
    if (totalTraceState.gainPeak < SILENCE_FLOOR) return; // same "silent draws nothing" rule as every other trace
    const gain = Math.min(GAIN_MAX, 1 / totalTraceState.gainPeak);
    const windowSamples = triggeredWindow(totalTraceState, data);
    strokeTotalTraceLine(ctx, scaleWindow(windowSamples, gain), w, mid, amp, 1);
  }

  function totalTraceActive() {
    return totalVisible && !!totalAnalyser;
  }

  /** v26: this frame's band geometry (CSS px) — one shared overlay band, or one row per drawn id in spread mode. */
  function computeBands(h) {
    if (!spread) return [{ id: null, top: 0, bottom: h, mid: h / 2, height: h }];
    const ids = totalTraceActive() ? [...selected, TOTAL_TRACE_ID] : [...selected];
    if (!ids.length) return [];
    const bandH = h / ids.length;
    return ids.map((id, i) => {
      const top = i * bandH;
      return { id, top, bottom: top + bandH, mid: top + bandH / 2, height: bandH };
    });
  }

  function drawSpreadLabel(id, band) {
    if (typeof ctx.fillText !== 'function') return;
    try {
      const label = id === TOTAL_TRACE_ID ? TOTAL_TRACE_ID : (TRACK_LABELS[id] || id);
      const color = id === TOTAL_TRACE_ID ? TOTAL_TRACE_COLOR : (trackColors.get(id) || themeColors.trace);
      ctx.font = MULTISCOPE_SPREAD_LABEL_FONT;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.globalAlpha = MULTISCOPE_SPREAD_LABEL_ALPHA;
      ctx.fillStyle = color;
      ctx.fillText(label, MULTISCOPE_SPREAD_LABEL_PAD, band.top + MULTISCOPE_SPREAD_LABEL_PAD);
      ctx.globalAlpha = 1;
    } catch {
      ctx.globalAlpha = 1;
    }
  }

  function drawFrame(ts) {
    try {
      const { w, h, dpr } = drawGraticule(canvas, ctx, themeColors);
      const bands = computeBands(h);
      lastLayout = { width: w, height: h, dpr, spread, bands };

      if (spread) {
        // Every band (including 'total', when active) gets its own id label —
        // there's no separate canvas-drawn legend in spread mode, see the
        // doc comment's "v26 spread mode" section. v27 owner request: a click
        // on a label hides the whole set (the traces speak for themselves);
        // a click anywhere on the canvas brings them back.
        for (const band of bands) {
          if (!spreadLabelsHidden) drawSpreadLabel(band.id, band);
          if (band.id === TOTAL_TRACE_ID) {
            drawTotalTrace(ts, w, band.mid, band.height * MULTISCOPE_SPREAD_TRACE_HEIGHT);
          } else {
            drawTrackTrace(band.id, ts, w, 0, { mid: band.mid, amp: band.height * MULTISCOPE_SPREAD_TRACE_HEIGHT });
          }
        }
      } else {
        for (const id of selected) drawTrackTrace(id, ts, w, h, null);
        // Drawn last: on top of every per-track trace, across the shared band.
        drawTotalTrace(ts, w, h / 2, h * TRACE_HEIGHT);
        if (!legendContainer) {
          const legendEntries = selected.map((id) => ({ id, color: trackColors.get(id) || themeColors.trace }));
          if (totalTraceActive()) legendEntries.push({ id: TOTAL_TRACE_ID, color: TOTAL_TRACE_COLOR });
          drawMultiScopeLegend(ctx, w, h, legendEntries, dpr);
        }
      }
    } catch {
      // never let a draw error kill the loop
    }
  }

  // Paused: the clock has stopped, so the traces are one still picture.
  const isStill = () => {
    if (engine.paused !== true) return false;
    const any = totalAnalyser || [...trackStates.values()].map((st) => st.analyser).find(Boolean);
    return isClockHeld(any);
  };
  const loop = createRafLoop(canvas, drawFrame, { onVisible: refreshAnalysers, isStill });
  loop.start();

  return {
    setTracks(ids) {
      // A programmatic set supersedes any pending solo-restore — unless it
      // only ECHOES the selection already showing: the page answers every
      // legend change by setting the same ids back, which cleared the
      // restore, so a second double-click never brought the old selection
      // back (2026-11-06 hunt).
      const same = Array.isArray(ids) && ids.length === selected.length && ids.every((id) => selected.includes(id));
      if (!same) preSoloSelection = null;
      applySelectionSilently(ids);
    },
    setSpread(v) {
      spread = !!v;
      if (!spread) spreadLabelsHidden = false; // labels return with overlay mode
      loop.poke();
    },
    getSpreadLabelsHidden() {
      return spreadLabelsHidden;
    },
    setTotalVisible(v) {
      totalVisible = !!v;
      loop.poke();
    },
    getLayout() {
      if (lastLayout) return lastLayout;
      const { w, h } = measureCanvasCssSize(canvas);
      return { width: w, height: h, dpr: currentDpr(), spread, bands: computeBands(h) };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      loop.stop();
      liveCanvases.delete(canvas);
      destroyLegend();
      try {
        if (typeof canvas.removeEventListener === 'function') {
          canvas.removeEventListener('click', onCanvasClick);
        }
      } catch {
        // ignore
      }
      try {
        if (unsubState) unsubState();
        if (unsubRebuilt) unsubRebuilt();
      } catch {
        // ignore
      }
      try {
        if (themeMedia) {
          if (typeof themeMedia.removeEventListener === 'function') {
            themeMedia.removeEventListener('change', onThemeChange);
          } else if (typeof themeMedia.removeListener === 'function') {
            themeMedia.removeListener(onThemeChange);
          }
        }
      } catch {
        // ignore
      }
    },
  };
}
