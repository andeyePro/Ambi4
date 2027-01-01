# Ambient engine v2 — integration contract

Fixed interfaces between four workstreams. Do not deviate without updating this file.

> **Reading note, 2026-07-31.** This file is the ORIGINAL v2 contract plus
> corrections where the shipped code has moved past it; the audit found its
> param bounds and enums stale enough to mislead. Where this file and
> `sanitiseParams` disagree, **the sanitiser is the contract** — it is the one
> thing every caller actually meets, and `tests/engine-smoke.mjs` pins it.
> Fields added after v2 (per-step gate/tie/group/midi, `spans`, `padBreath`,
> `sequencerAdvance`, the patch schema's sculpting and call fields) are
> documented at their definitions in the engine rather than here.
File ownership (no agent touches another's file):

- **Engine core**: `src/scripts/ambient-engine.js` (+ `tests/engine-smoke.mjs`)
- **Voice library**: `src/scripts/engine-voices.js` (+ `tests/voices-smoke.mjs`)
- **UI**: `src/pages/generator.astro`
- **Visualiser**: `src/scripts/visualiser.js`

## Tracks

Six tracks, fixed order and ids: `pad`, `bass`, `melody`, `texture`, `arp`, `percussion`.

## Params (engine `setParams` / `getParams`)

```js
{
  speed: 1,                // 0.25–2, tempo multiplier
  complexity: 0.5,         // 0–1 — drives density, chord colour, AND auto choices (structure, arp, auto-track activity)
  repetition: 0.5,         // 0–1
  root: 'C',               // 'C'..'B' (sharps; flats accepted, normalised)
  // CORRECTED 2026-07-31 (audit: this block had drifted from the shipped
  // sanitiser — a maintainer reading it would have written illegal params).
  mode: 'majorPentatonic', // majorPentatonic|minorPentatonic|ionian|dorian|phrygian|
                           // lydian|mixolydian|aeolian|wholeTone|blues|harmonicMinor|
                           // melodicMinor|locrian|diminished|chromatic
  timeSignature: '4/4',    // named: 3/4|4/4|5/4|6/8|7/8 — PLUS custom N/4 (2–5)
                           // and N/8 (3–10) since v0.0.98, anything metrePulses() grids.
                           // v0.0.160 (his 134): ADDITIVE '4/4+3/4' — a repeating
                           // CYCLE of bars, up to four components, each a legal
                           // single metre; this is how 7/4 fits the five-beat lane.
                           // metrePulses()/beatsPerBar() answer for the WIDEST
                           // component (storage/readout); metreAt(ts, barIndex)
                           // names each bar's own component and the scheduler,
                           // planners and capture grid all read the bar they are
                           // actually planning. Shorter bars play a lane's prefix,
                           // the law shorter metres have always had.
  bpm: 60,                 // 20–220 (widened at v0.0.71 when tempo left Energy)
  volume: 0.8,             // 0–1
  // drive: 0.3,           // v0.0.254, SPARSE: master saturation 0–1 (absent/0/null =
                           // off, no node built); tracks.<id>.drive the same per track.
                           // See "Opt-in saturation" below.
  structure: 'auto',       // 'auto'|'drone'|'waves'|'build'|'abab'|'journey'|'custom'
                           // 'auto' = engine picks a preset from complexity
  customStructure: [       // used only when structure === 'custom'
    { label: 'A', bars: 8, intensity: 0.4 },   // label 'A'–'D', bars 1–32, intensity 0–1
    { label: 'B', bars: 8, intensity: 0.7 },
  ],                       // loops forever in order; max 8 blocks
  arp: {
    mode: 'auto',          // 'auto' (complexity-driven) | 'manual' (fields below apply)
    pattern: 'up',         // 'up'|'down'|'updown'|'random'
    rate: '1/8',           // '1/4'|'1/8'|'1/16'|'1/8T'
    octaves: 2,            // 1–3
    gate: 0.6,             // 0.1–1
    steps: [true × 16],    // 16 booleans, step-enable mask
    // phase: 1.5,         // v0.0.217, SPARSE: % slower a copy of the figure runs (0.1–10;
                           // absent/0/null = no copy). See "The arp's phase process" below.
  },
  tracks: {
    pad:        { state: 'auto', voice: 'warm' },
    bass:       { state: 'off',  voice: 'sub' },  // off by default since v14; genres turn it on
    melody:     { state: 'auto', voice: 'pluck' },
    texture:    { state: 'auto', voice: 'sparkle' },
    arp:        { state: 'auto', voice: 'softPluck' },
    percussion: { state: 'auto', voice: 'soft' },
  },
}
```

- Track `state`: `'off'` never plays; `'on'` always plays; `'auto'` — engine decides from
  structure-section intensity + complexity (low complexity → fewer active tracks; arp and
  percussion are the last to join).
- v1 `voices: 1–4` param is REMOVED. Sanitiser ignores unknown keys.
- Everything clamps/validates as v1; partial `setParams` merges deeply for `arp`, `tracks`.

## Structure presets (engine behaviour)

Sections have `{ label, intensity 0–1 }`; intensity scales note density, active auto-tracks,
filter brightness, chord extension chance. Section changes only on bar boundaries; crossfade
gracefully (pads may sustain across).

**Filter brightness is each track's tone ceiling** (owner item 80, Energy's
filter axis). Every track chain runs input → lowpass `tone` (Q 0.4) → dry and
sends; `applyTracks` glides its frequency (setTargetAtTime, never a step) to
`toneCeiling(name)` = `clamp(energyToneCeiling(mix.tone × (0.55 + 0.75 ×
intensity), complexity), 300, 18000)`. `energyToneCeiling` (exported, pure) is
the identity from complexity 0.15 to 0.85 (Energy 9 % to 80 %) — bit for bit,
so the default Energy and every shipped preset and genre (the lowest compiles
to 0.175, techno-tools; the highest to 0.825, lofi-beats) is untouched — and
above it opens the ceiling towards 18 kHz evenly in octaves on a smoothstep
(`energyTopOpen`), fully open at complexity 1 whatever the section says ("LPFs
would likely be open" at max Energy). Below 0.15 (`ENERGY_TONE_CLOSE_BELOW`,
the bass's calm floor) it closes on the same smoothstep, by up to one octave
(`ENERGY_TONE_CLOSE_OCTAVES`) at complexity 0 — "less energy brings in less,
of any or all of these" (2026-12-18). 0.85 is where the
wall-of-sound octave double starts, the same sentence of his brief; the rhythm
axes (doubled floor, fill tab, bass-follows-kick) start at 0.75. It is the track's shared
tone stage, never a voice's Cutoff dial: a patch filter keeps exactly the
value its dial shows, and opening those waits on the patch sockets
(parameters as sources). The ceiling is read back as `tone` (Hz) in
`getResolved().tracks`. Pinned by `tests/energy-measure.mjs` D5/D5b and
`tests/energy-clauses-smoke.mjs` A.
`audio-reference` hashes scheduled notes, not filters, so it cannot see this
axis; the threshold is what keeps the shipped configs' sound unchanged.
- `drone`: single section, intensity 0.35, no changes
- `waves`: slow sine of intensity 0.25→0.75, ~16-bar period
- `build`: 0.2 → 0.85 over ~32 bars, then release to 0.3, repeat
- `abab`: A(8 bars, 0.4) B(8, 0.7) alternating
- `journey`: A(8, 0.35) A(8, 0.45) B(8, 0.65) A(8, 0.45) C(8, 0.8) B(8, 0.6), loop
- `auto`: complexity <0.33 → drone, <0.55 → waves, <0.75 → abab, else journey

## Voice library — `src/scripts/engine-voices.js`

```js
export const VOICES = {
  pad:        { warm: {label:'Warm', play}, glass: {label:'Glass', play}, strings: {label:'Strings', play}, choir: {label:'Choir', play} },
  bass:       { sub: {label:'Sub', play}, round: {label:'Round', play}, breath: {label:'Breath', play} },
  melody:     { pluck: {label:'Pluck', play}, bell: {label:'Bell', play}, flute: {label:'Flute', play}, keys: {label:'Keys', play} },
  texture:    { sparkle: {label:'Sparkle', play}, grains: {label:'Grains', play}, chimes: {label:'Chimes', play}, wash: {label:'Wash', play} },
  arp:        { softPluck: {label:'Soft pluck', play}, crystal: {label:'Crystal', play}, marimba: {label:'Marimba', play} },
  percussion: { soft: {label:'Soft kit', play}, hand: {label:'Hand drum', play}, tick: {label:'Ticks', play} },
};
```

`play(ctx, destination, note)` where `note = { midi, freq, velocity 0–1, duration seconds,
when (ctx time), pan -1..1, kind }`:
- Schedules its own nodes starting at `note.when`; must ramp (no clicks), self-stop and
  disconnect after release; may exceed `duration` slightly with a release tail.
- Must honour `note.pan` (StereoPannerNode) and `note.velocity`.
- Renders DRY into `destination` (a per-track GainNode); engine owns reverb/delay sends.
- Percussion notes have `midi: null, freq: null` and `kind: 'low'|'mid'|'high'`; pitched
  tracks have `kind: null`.
- Optional return `{ cancel(at?, fade?) }`: end the note from `at` (ctx time, default now)
  by fading its own output to silence over `fade` seconds — default 50 ms, a click-free
  hard stop; a longer fade (up to 30 s) is a release. The engine passes one wherever the
  note is still part of the music: a pad chord ended early (closing bar, key change, a
  repeat coming round, a Jam chord change) releases over 3 s, and `stop()` releases every
  note over its own 0.5 s fade. (2026-12-15: the 50 ms default on a sustained chord is
  a cut — the owner heard Far Rain's chord "cut out abruptly" at Finish's closing bar.)
  2026-12-18: a mono track's re-struck note leaves over MONO_HANDOVER_FADE (0.5 s, 16 dB
  per 100 ms: a crossfade under the new note's attack; a track playing the texture voices
  takes MONO_HANDOVER_FADE_TEXTURE, 0.75 s, by the 30 dB per 100 ms law below), and Play pressed during an ending
  ends the outro's sounding notes over Stop's 0.5 s fade. Later the same day a note the
  power budget steals while it sounds leaves over STEAL_FADE (0.75 s; a note it steals
  before it has begun is silenced at once and never starts), and a key the player lets go
  of (noteOff, All notes off) over KEY_RELEASE_FADE (0.75 s). The steal's trade was
  measured: a stolen note renders on for the fade while it is off the budget's books, but
  sounding steals run at 0.01-0.31 a second at Energy 100 % under the eco and low caps, so
  0.5 s exceeds the cap by 0.15 notes on average (0.02 at 50 ms, ~0.23 at 0.75 s) and the
  worst instant is the same at every fade. The length is set by the law instead:
  tests/onset-render.mjs renders both fades on every voice, and no sounding note may fall
  more than 30 dB in 100 ms; 0.5 s failed it on texture/call (a whistle falling 15.9 dB per
  100 ms on its own, 32 dB with the fade), 0.75 s passes. The 50 ms default is left to a context about to be suspended.
- Pure module: no import-time AudioContext, no other imports.

## Engine events + analysers (for visualiser)

```js
const off = engine.on(type, cb);   // returns unsubscribe fn
// 'note':    { track, midi|null, kind|null, velocity, time, duration }  (time = ctx seconds)
// 'section': { label, intensity, bar, time }
// 'bar':     { bar, beatsPerBar, time }
// 'state':   { running }
// 'rebuilt': { sampleRate, by }   (by > 0: the piece only moved to a new context on
//            a phone's reserve, whose clock began that long after the old one's. Else: v0.0.304: the AudioContext was rebuilt — an iOS
//            interruption or a rate change; anything tapped off the old graph is dead)
engine.now();          // AudioContext.currentTime, 0 if not started
engine.getAnalysers(); // { pad: AnalyserNode|null, ... } per track, null before start()
engine.getParams(); engine.setParams(partial); await engine.start(); engine.stop(); engine.running;
```

Events fire at schedule time (≤ ~0.15 s before audible time); consumers use `time` vs `now()`.

## Visualiser — `src/scripts/visualiser.js`

```js
export function initVisualiser(canvas, engine) => { destroy() }
```
Six labelled horizontal lanes (track order above); scrolling note events + per-track level
from analysers; theme via CSS variables (`--text`, `--secondary`, `--border`, `--link`) read
off `getComputedStyle(canvas)`; devicePixelRatio-aware; rAF only while `engine.running`
(idle = single static frame); respect `prefers-reduced-motion` (levels only, no scroll).

## UI (`generator.astro`) additions

- Per-track panel: 3-state segmented control Off / Auto / On + voice `<select>` (labels from
  this contract; UI hardcodes them — do not import engine-voices.js into frontmatter).
- Advanced concertina gains: Structure `<select>` (Auto/Drone/Waves/Build/ABAB/Journey/Custom)
  + block builder: up to 8 blocks, each label A–D select, bars 1–32 number, intensity
  dial; add/remove/reorder (up/down buttons). A block's intensity is NOT rangeable: the
  blocks themselves are how intensity moves through a piece, and a level that wandered
  inside one would re-band the bass groove and bring auto-tracks in and out bar to bar
  (the per-bar re-roll the bass contract fixed); a sideways drag says so under the dials
  rather than refusing in silence. Since v0.0.202 it also shows the blocks of
  ABAB and Journey (picked, or what Auto resolves to; `PRESET_BLOCKS` and
  `structureBlocksFor()` are engine exports), and the first edit takes the structure over as
  Custom starting from exactly those blocks — the engine keys the playhead on the blocks
  (`blocks:<count>:<labels>`), so the takeover does not restart the cycle. Drone, Waves and
  Build are curves and say so. `getRecipe()` names the blocks a block preset plays as
  `customStructure`.
- Arpeggiator editor: Auto/Manual toggle; pattern, rate, octaves and gate are always shown.
  Under Auto they read what Complexity chose (`getResolved().arp`, tagged "· auto", dimmed),
  and touching one takes over in Manual starting from exactly that choice (v0.0.201, "auto
  writes its choice into Now"); `getRecipe()` names the resolved pattern/rate/octaves under
  Auto. Plus the 16-step toggle grid. Octaves, Gate, Phase and Additive are dials and NOT
  rangeable: the arp is one repeating figure and these are its shape — its span, its
  articulation, and the two processes whose steady rate IS their movement (a wandering
  phase slip would never land back in unison; a wandering additive count would blur the
  build-up). Each says so under the dials on a sideways drag or Shift+Arrow.
- Voices slider (v1) is removed. localStorage key becomes `ambi4-generator-settings-v2`
  (ignore/discard v1 key).
- `<canvas id="track-visualiser">` above the sliders; page script calls
  `initVisualiser(canvas, engine)` after engine creation.

---

# v3 addendum (wave 3 — NOT in scope for the v2 agents; ignore if you are building v2)

## Engine API additions

```js
engine.arm();                  // create+resume AudioContext silently (call from a user gesture);
                               // lets start() later succeed outside a gesture. Idempotent.
await engine.finish(opts?);    // graceful musical ending: complete current bar, one closing
                               // bar resolving to the tonic, the sounding pad chord released
                               // into it over min(3 s, fade/2), fade master over
                               // opts.fadeSeconds (default 8, 1–30) FROM THE CLOSING BAR;
                               // resolves fade + 0.6 s after it (so up to one bar more
                               // after the call). Nothing is cut: tests/finish-outro-render-drive.mjs.
                               // 'state' event fires {running:false, finished:true} at the end.
engine.stop();                 // stays: immediate ~0.5 s fade of the master AND of every
                               // sounding note (used for hard stop/page hide)
```

## Tempo model change (interlinking)

`speed` param is DEPRECATED at the UI level: the UI keeps one tempo value (bpm 40–120);
the Simple speed slider is a log-mapped view of bpm. Engine keeps accepting `speed`
(back-compat) but UI always sends `speed: 1` and drives `bpm`.

## Per-voice patch model (voice editor)

New param `patches: { [track]: { [voiceId]: Patch } }` — sparse; absent = voice defaults.
```js
Patch = {
  source: { // subtractive core (voices with FM/physical sources expose what applies)
    osc1: 'sine'|'triangle'|'sawtooth'|'square', osc2: same|null,
    mix: 0–1, detune: -50–50 (cents; see below), octave: -2..2 (int; see below)
  },
  filter: { type: 'lowpass'|'highpass'|'bandpass'|'notch'|'vowel', cutoff: 40–12000 (Hz, log UI),
            q: 0.1–20, envAmount: 0–1, vowel: 0–4 (u–o–a–e–i; v0.0.257) },
  adsr:   { attack: 0.001–8 s, decay: 0.001–8 s, sustain: 0–1, release: 0.01–12 s },
  sends:  { reverb: 0–1, delay: 0–1 },
}
```
- engine-voices.js: every voice's `play()` gains an optional 4th arg `patch` (sanitised,
  merged over that voice's own defaults) and must honour filter/adsr; subtractive-source
  voices honour `source` too; FM/noise/physical voices ignore `source` fields that don't
  apply. Each voice exports its defaults: `VOICES[track][id].defaults` (full Patch).
- **The Vowel filter (v0.0.257).** `type: 'vowel'` replaces the voice's main
  filter (`mainFilter()` / `insertFilter()`) with three parallel band-passes at
  the formant table in `vowel-formants.js`, positioned by `filter.vowel`
  (geometric between rows; whole numbers are the table), Q = 5·√q from the
  Resonance dial, gains [1, ½, ¼] normalised to sum to 1 — so the bank's
  response is at most unity everywhere, by construction, under the same
  path-sum accounting voices-smoke holds every voice to. `cutoff` and
  `envAmount` are kept on the patch but NOT read: the voice's own cutoff sweep
  and LFOs are scheduled on a biquad connected to nothing (the bank input's
  `frequency`/`Q`), because a vowel has no cutoff to move. `filter.vowel` is a
  separate row rather than a reading of `cutoff`: cutoff is Hz on a log curve,
  a position is an index with letters for a readout, and one shared number
  would make every reader of cutoff branch on the type. No stock voice
  publishes `filter.vowel`; the sanitiser rests it on 2 ('a').
  `FILTER_TYPE_DIALS` (`param-registry.js`) says which filter dials each type
  listens to; both editors and the sound finder read it. Measured level: a
  vowel through a stock voice sits 12–20 dB under that voice's own low-pass —
  the band-passes remove energy, they never add it.
- Octave has one bound, two octaves either way: the registry row
  (`patch.source.octave`, `param-registry.js`) declares `-2..2`, and the
  sanitiser is derived from that row, so `-2..2` is what a patch or a link
  can actually carry. Every voice's own `OCTAVES` table (`engine-voices.js`,
  "v12: two octaves either way") also spans `[-2, -1, 0, 1, 2]`, and
  the Octave dial is drawn from the row (open question 11, 2026-12-23; it
  stopped at `-1..1` before, so a link carrying +2 played at +2 under a dial
  reading +1). Resonance is drawn on its row's log curve since the same day
  (open question 10); the stored value is unchanged, only the travel is.
- Routing (v0.0.168, phase 5's first slice): `params.routing` — a list of
  `{ source, destination }` edges, ONE slot per destination (the last edge naming a
  destination wins; the newest patch REPLACES the internal randomiser — nothing
  sums), capped at 64 edges (`ambient-engine.js`, `source.slice(0, 64)`) — a
  route past the cap is silently dropped, the same shape as the LFO bars cap
  just below. Sources: `lfo.1` (a global sine over `params.lfo1.bars` bars, 1–64, from the bottom at every `start()`,
  advanced once a bar) and `macro.1` (`params.macro1`, 0–1), and any dial (below). A destination is a
  dial's address, `<owner>.<dial>` (`src/scripts/dial-address.js`) — the owner
  includes the `@global` pseudo-track the spread global dials walk on, and may name a track the piece no longer has, because a stored link
  outlives the setup it was made in. An edge whose destination addresses no
  live track is INERT, never fatal: nothing that is not a track can be frozen
  or held, and the edges beside it still deliver (v0.0.170 — before it, asking
  a non-track for its randomness threw inside the bar draw and stopped the
  clock on the first bar). While routed, a destination's position IS the
  source's value — resolveRange,
  live readouts and the dial's own mark all follow for free — and hold/freeze
  and `params.sampling` gate a routed value exactly as they gate a walk, so a
  section-sampled route holds its delivered value all section. Envelopes
  (per-voice) and more LFOs/macros are later phases; supplying `routing`
  replaces the list, absent inherits, so a load states it (`[]` for none).
  **Addresses.** Every address the engine hands out (routing, `sampling`,
  `stepRule`, a recipe's `walks`) is dotted, `pad.level`. The colon spelling
  older links and stored setups carry (`pad:level`) is accepted everywhere one
  is read, for ever, and means the same dial; it is never written. The
  internal walk key keeps the colon: a seeded walk's path is a hash of it.
  A link naming any address is stamped share schema 6, since an older build
  drops a dotted one in silence.
  **A dial as a source.** `param.<address>` (`param.@global.complexity`) delivers
  where that dial stands in its own domain, 0–1, read once a bar: a spread dial
  at its walk (or its own source), an Auto dial at the Randomness it follows, a
  log-curve patch dial by its travel, an untouched voice dial at the voice's own
  default. Readable: the `NUMERIC_RANGES` piece dials, the track dials in
  `SOURCE_TRACK_DIALS`, every numeric `patch.<voice>.<section>.<field>` row;
  anything else is `unknown-source`. A chain is delivered whole on the barline,
  whatever order the edges are listed in. A source on a track the piece lacks is
  inert and the destination drifts on its own.
  Error states (v0.0.211): a track that is removed takes every edge whose
  destination OR source names it, and every `params.sampling` and `stepRule`
  override keyed on it, with it — a later track reusing the id inherits nothing. An offered edge the
  sanitiser drops (unknown source, a destination that is no address, `circular`,
  malformed, past the cap) is REPORTED: `routingRefusals(list)` lists each with
  its index and reason, and `setParams` emits `routing-refused`. A loop of
  dials driving dials is refused (`circular`): of the last edge to name each
  destination, taken in list order, the one that would close the loop goes and
  the earlier ones stay. No loop runs through an LFO or a macro, because
  `lfo.1`-shaped words are refused as destinations. A loop closed by an Auto dial
  (Randomness driven by the Dynamics that follows it) is spelled by no edge, so
  it is not refused: it reads the last bar's value and stays inside its span.
  The page SAYS it when a share link arrives (2026-12-18): the shared-preset
  note gains one sentence counting the link's connections that cannot work
  here, per reason — sources this version does not have (named, so a newer
  build's `lfo.2` is visible), addresses it cannot read, edges past the cap,
  and edges naming a track the piece does not have (kept, inert) — e.g.
  "3 of this link's 5 modulation connections cannot work here: …". Read from
  the link's own list with `routingRefusals()` before the merge, the inert
  count from the engine's live tracks after the boot push
  (`routingArrivalNote` in `index.astro`); a link whose every connection
  arrives says nothing about them. Held by `tests/routing-link-page.mjs`.
- Sampling (v0.0.167, routing phase 4's engine half): `params.sampling` — a sparse
  map keyed like the walks (`'track:param'`, the `'@global'` pseudo-track included)
  saying WHEN that spread's walk advances. Honoured values: `chord` (a bar that
  begins a fresh chord) and `section` (a bar that begins a section); `bar` is the
  default and is never stored; `note` is dropped, because a spread is resolved
  once a bar (level, density, swing and every cached patch alike) and an accepted
  token played as bar would be a lying control. The tiny dial offered it as
  "not built yet" until 27.0 beta 4; its place is now **Never**, which is not a
  sampling token but `tracks[t].walkHold` (not on a `@global` dial, which has no
  track; refused while a connection moves the spread, since a route ignores a
  hold). Supplying the map replaces it; absent inherits. Shaped drifts
  (rise/fall/swell/cycle/step) gate their phase counters the same way. The tiny
  sampling dial (D4) is the UI half, shipped v0.0.319: the bottom-left bay of
  a spread dial. The page states the whole map on every load (`{}` when it has
  none), since an absent map is inherited and a preset loaded after a
  chord-sampled piece otherwise kept its sampling.
- Note roles (v0.0.239): every pitched 'note' event carries `role` — `root`,
  `third`, `fifth`, `sixth`, `seventh`, `ninth`, `eleventh` for a chord tone of
  the harmony frame's full stack, `passing` for a scale tone outside it, `outside`
  for a note off the scale — and `interval`, its semitones above the chord's root
  (0-11). Drum notes (a lane-owning track) carry neither. Telemetry only: it reads
  the frame and draws nothing. Under `harmony.beats` (v0.0.241) the chord is the
  one in force at the note's own beat, read a tenth of a beat late so a note
  humanised early onto a change still belongs to the chord it was planned for.
- Note sources (v0.0.245): where `role` says what a note IS, `source` says WHY
  it was chosen — the mechanism that decided its pitch and onset. Every pitched
  'note' event carries one, from `NOTE_SOURCES` (exported) for its track. Pad:
  `voicing` (the chord struck on its span), `breath` (the half-bar re-attack),
  `double` (the energy octave double above its top voice, from complexity 0.85),
  `cover`, `closing`, `restrike` (a repeat's replay striking again the chord its
  opening bar sits inside; see the repeat brackets below). Bass: `groove-root` / `groove-fifth` / `groove-octave` (a
  groove step, by the tone it asked for — the fifth is a perfect fifth, interval
  7, wherever the mode has one; where it does not, as on a pentatonic chord
  built on the mode's fifth, the chord's own fifth, else the octave, so the
  groove never leaves the mode), `approach` (the last off-beat of a bar that turns to a known next chord,
  re-pitched to the tone nearest that chord's root), `owed-root` (the root an
  emptied pattern still owes), `walk` / `walk-in` / `walk-skip` (a beat of a
  walked chord, its last beat leading into the next root, and the short note
  before a beat; see "The walking bass"), `step` (a hand-sequenced step), `cover`, `closing`.
  Melody: `motif` (a cell note as this bar develops it), `lean` (one a dissonance
  draw moved off the cell), `grace` (an ornament leaning into the next cell
  note), `cadence` (the phrase- or section-ending note pulled onto a chord tone;
  a manual grid's last step too), `step`, `cover`; an auto melody note also
  carries `development`, the bar's op from `MOTIF_OPS` (`repeat` is the
  statement). Arp: `figure` (a step of the figure), `phase` (the phase copy,
  always with `phase: true`), `cell` (an additive slot, always with `cell`),
  `double` (the energy octave double beside a lead note), `step` (a manual arp's
  lead note when not additive), `cover`; a bar the arp plays in answer to the
  melody keeps the melody's sources (and `motif: true`). Texture: `drift`,
  `step` (a note of its opt-in grid, v0.0.262), `cover`. User-track lines: `step`. Any note played by hand: `live`. Drum hits
  carry none. Telemetry only: every value is a fact the planner already decided
  — no draw is made to name it — so no piece moves (audio-reference unchanged).
  tests/note-source-smoke.mjs holds the set and the laws tying each to what it
  does.
- Step rule (v0.0.231, the fourth-bay item's engine half): `params.stepRule` — a
  sparse map keyed like the walks saying what value a `step` (sample-and-hold)
  drift takes each time it fires: `walk` (a random step either way from the held
  value, reflected at the ends), `up` / `down` (one step a fire, stopping at the
  end), `pingpong` (to the top and back, repeatedly), `cycle` (to the top, then
  back to the bottom). `absolute` — a fresh value anywhere in the span, what
  every build has done — is the default and is never stored; any other word is
  dropped. The step is the track's walk step (Drift rate × 0.15 of the span); the
  first fire is always absolute, since there is nothing yet to step from; the
  deterministic rules make no rng draw. Inert on a continuous shape. Supplying
  the map replaces it; absent inherits; a removed track takes its keys with it.
  `STEP_RULES` exports the six tokens. Its control shipped v0.0.319: the
  bottom-right bay of a spread dial, shown only while the track's shape is
  Step; a load states the map like sampling's. It has always ridden a
  share link (the page's settings carry the map whole, like sampling), but
  until v0.0.314 nothing stamped it, so a v0.0.230-or-older build played the
  rule as a fresh draw in silence; a link carrying one was stamped schema 3 (6 since the dotted address),
  the first number such a build does not know. `tests/share-roundtrip.mjs`
  opens a step-rule link end to end and holds the stamp.
- Raw takes (v0.0.164): `getLastTake()` / `setLastTake(take)` move the beat-domain
  raw capture out of the engine and back — the page persists it in its own settings
  (NEVER in params, so it cannot reach a share link, a preset or the audio path) and
  hands it back at boot, which is what makes Re-fit outlive a reload. The setter
  sanitises hard: known-shaped track id, finite bounded beat rows, a 2000-row cap,
  and garbage clears rather than stores.
- Voice blends (v0.0.162, his 128 a): `tracks[t].voiceWeights = { voiceId: weight }` —
  several voices on one track; each new SECTION draws the sounding voice from the
  weights on the engine's own rng (seed-deterministic; a track with no blend spends
  no draw, so blend-free pieces are byte-identical). `getParams` keeps reporting the
  configured `voice`; `getResolved` reports the drawn one — the same seam the
  voice wander (`voiceWander`, v0.0.275) uses, and that wander stands down entirely on a blended track,
  because an authored blend IS the voice policy. Editing a blend re-draws at once.
  BY-REGISTER claiming (his option b) is deliberately later.
- Kit envelopes (v0.0.159, his 129a): a kit publishes each sound's OWN envelope in
  `defaults.perKind[kind].adsr` — the values its primary layer is authored with — and
  the engine keeps adsr PROVENANCE across the per-lane merge: the kit-wide dials stay
  in `adsr` and a lane's own overrides arrive separately in `kindAdsr` (runtime-only;
  stored form keeps `perKind[kind].adsr`). The voice then reads the kit-wide DECAY as
  a SCALE over every sound's own decay (published value = factor 1), attack/sustain/
  release as kit-wide values a sound's own tab overrides exactly, and anchors each
  layer's span to its own kind's primary decay — so a kit patched with its own
  defaults reproduces every sound exactly (voices-smoke measures this off the fade
  times, per kit, per sound).
- `detune` (v0.0.158, his 135): `VOICES[track][id].detuneMode` says what the dial IS.
  On a `'pair'` voice (a genuine two-oscillator design) the layer spreads are
  normalised so the dial value IS the signed gap between osc 1 and osc 2 in cents —
  the editor labels it Detune and hides it with osc 2 off, because a gap needs two.
  On a `'stack'` (unison stack — polysaw's five saws) it scales the width of the whole
  field and keeps the conventional name Spread; `'scatter'` (glass/bell/chimes) is
  per-note jitter, Spread again. voices-smoke measures the pair law off the rendered
  graph: one cent of dial must be one cent of gap, and the authored default cents
  must survive any re-voicing.
- Engine: per-track per-note it passes `patches[track]?.[voiceId]` through to play(), and
  applies `sends` by giving each track its OWN reverb-send and delay-send gains (replacing
  any global fixed sends). Patch changes apply to newly scheduled notes (no retro-edit).
- UI: voice editor panel per track voice — collapsible under each track row or a modal;
  controls per Patch schema; "↺ Back to factory" per voice (was "Reset to default" before v0.0.207); persisted inside the same
  localStorage settings object under `patches`.

## Sleep / schedule (UI-owned, engine-agnostic)

- Sleep timer: duration input (15 m / 30 m / 1 h / 2 h / custom minutes, held to 1–720 —
  the field's own min/max, v0.0.285); at expiry call `engine.finish()`. Countdown shown near Play.
- Alarm: time-of-day input; on set: `engine.arm()` (gesture), show armed state + countdown;
  at target call `engine.start()`. Warn inline: works only while this tab stays open and
  the device is awake. Both cancellable. Timers use wall-clock re-check every ≤5 s
  (setTimeout drift-proof), not one long setTimeout.

## UI restructure (wave 3)

- Delete the intro paragraph entirely.
- Tabs "Simple" | "Advanced" (role="tablist", keyboard arrows) replacing the <details>
  concertina. Simple: Play/Finish, visualiser, speed/complexity/repetition/volume sliders,
  sleep+alarm. Advanced: tracks panel (+ per-voice editors), root/scale/timeSig/bpm,
  structure, arpeggiator. Visualiser stays visible on both tabs.
- Button label becomes "Finish" while running (calls finish(); a long-press or small
  secondary "Stop now" affordance may call stop()).
- Slider labels: complexity "Calm – Complex"; repetition gets three labels
  "Random – Evolving – Repetitive" (ends + centre).
- Interlink rules: speed slider ↔ bpm (one tempo, two views, either updates the other);
  complexity slider moves → complexity set (v0.0.316: structure/arp/track-states are left
  as they are — they used to return to Auto, which brought back tracks a preset had Off;
  a commit of the value already stored changes nothing);
  hand-setting structure/arp/forced-on tracks → complexity slider shows a derived
  "combined complexity" estimate (structure preset intensity mean, arp manual density,
  fraction of tracks forced on — document the exact formula in the UI code) without
  overwriting the user's advanced choices.

---

# v4 addendum (site restructure wave — runs WITH wave 3; ownership below)

File ownership for this wave (nobody touches another's files):
- **Engine v3** (wave 3): src/scripts/ambient-engine.js, tests/engine-smoke.mjs
- **Voices v3** (wave 3): src/scripts/engine-voices.js, tests/voices-smoke.mjs
- **Generator page**: src/pages/index.astro, src/pages/generator.astro
- **Playlists/site**: src/pages/playlists.astro, src/layouts/Base.astro, astro.config.mjs,
  src/content.config.ts, src/content/playlists/**, src/components/**, README.md,
  and DELETING src/pages/[...slug].astro (replaced by /playlists/)
- **Prefs/consent**: src/scripts/prefs.js, tests/prefs-smoke.mjs
- **Kept things**: src/scripts/keepsakes.js, tests/keepsakes-smoke.mjs,
  tests/keep-work-page.mjs. Presets, voices, genres, layouts, favourites, pins
  and the hidden list are written only through the page's keepers (`keep()`),
  which merge in what another tab has stored since. A new list a person can add
  to gets a keeper, never a bare `prefs.set`; it is then in the file under Save
  or share → more as well.

## Site map (v4)

- `/` = the generator (was homepage listing). Old `/generator/` → redirect to `/`.
- `/playlists/` = single page: all playlists grouped by genre heading, with a service
  selector. Old `/ambient/eno/`, `/classical/mozart/`, `/instrumental/xander/` → redirect
  to `/playlists/` (astro.config.mjs `redirects`, owned by Playlists/site agent).
- Base.astro header gains nav: "Generator" (/) · "Playlists" (/playlists/).

## Streaming services (free tiers CAN create playlists)

ids: `youtube`, `spotify`, `deezer`, `soundcloud`, `apple` (legacy — needs paid sub).
Content frontmatter replaces `playlist:` with:
```yaml
services:
  apple: 'ambi4-work-ambient-eno/pl.u-oZyl4BYtRpW092'  # keep existing values
  youtube: null      # PL… playlist id (also serves YouTube Music)
  spotify: null      # playlist id
  deezer: null       # numeric playlist id
  soundcloud: null   # user/sets/slug path
```
Embed URL templates (ServiceEmbed component, replaces AppleMusicEmbed):
- youtube: `https://www.youtube-nocookie.com/embed/videoseries?list=<id>` (h≈360)
- spotify: `https://open.spotify.com/embed/playlist/<id>` (h≈380)
- deezer: `https://widget.deezer.com/widget/auto/playlist/<id>` (h≈380)
- soundcloud: `https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2F<encoded path>` (h≈380)
- apple: existing embed.music.apple.com iframe (h=450)
Selector: pill buttons; default = first service for which ANY playlist has an id, else
youtube. Playlists lacking the chosen service show a "Not on <service> yet" note instead
of an iframe. Service choice → `prefs.set('service', id)` (consent flow below).

## Consent + storage — src/scripts/prefs.js (contract)

No third-party cookies anywhere; this governs OUR persistence (cookies/localStorage are
"similar technologies" — same consent bar). API:
```js
export const prefs = {
  consent(),                 // 'granted' | 'denied' | null (unasked)
  setConsent(granted),       // persists the consent decision itself (tiny cookie 'ambi4-consent')
  get(key), set(key, value), remove(key),  // JSON values in localStorage, namespaced 'ambi4:'.
                             // Without granted consent: set() writes to an in-memory map only
                             // (session-scoped) and returns false; get() reads memory first.
  storageWorks(),            // fc-43: does this browser keep anything? One throwaway key
                             // ('ambi4:probe'), written and removed at once, probed once.
  lastFailure(),             // fc-43: why the last set() kept nothing: 'unavailable' (keeps
                             // nothing at all), 'full', 'unasked', 'declined'; null if it landed.
}
export function consentPrompt(container, message) // renders an inline ask (not a banner):
  // message + [Save on this device] [No thanks] buttons, returns Promise<boolean>,
  // calls setConsent() accordingly. Idempotent per container. Theme via CSS vars.
```
Rules: nothing persistent is written before setConsent(true) — INCLUDING the generator's
existing settings localStorage (Generator agent migrates: on first settings change with
consent unasked, show consentPrompt "Remember your settings and presets on this device?";
denied → memory-only for the session, never re-ask that session; the No cookie lasts a year.
fc-44: while the answer is No, the footer shows "Remember on this device" (#consent-reopen),
which reopens the same card (consentPrompt's { reask: true }); a yes there grants and flushes
this visit's settings and presets into storage, a second No keeps the No.
fc-43: when prefs.storageWorks() is false (a private window, storage turned off) the ask is
NOT shown and no cookie is set: the slot says settings and presets last this visit only, and
a refused Save names that reason (never "full", which only a store that takes the probe is).
`ambi4-generator-settings-v2` key migrates to `ambi4:generator` via prefs.

## Generator presets (Generator page agent, using prefs)

- "Presets" row: name input + Save (→ prefs `ambi4:presets` array, consent-gated),
  load select, delete. A preset = full v2/v3 params snapshot + name.
  v0.0.279: the stored list is read through `cleanPresets` like every other
  stored pref — kept only an object with a non-empty string name (trimmed, at
  most 60 characters) and object params; a later entry repeating a name is
  dropped; at most 100. A NEW name at 100 is refused under the dials ("delete
  one to make room"); saving over an existing name still works.
- "Submit preset" button → opens `https://contact.andeye.com/?subject=<enc>&message=<enc JSON>`
  in a new tab AND offers a copy-to-clipboard of the JSON (the domain may not exist yet —
  the copy path is the reliable one; keep the URL in ONE const, in `src/scripts/page/submit-preset.js`).
  27.0: the message (`reference`) and the subject carry a random reference, also shown under
  the button. A published preset holds its SHA-256 as `submission`; `scripts/takedown.mjs`
  matches on it (docs/deploying.md, "Taking a preset down").

---

# v5 addendum (dial aesthetic + wave morphing). Ownership:
# voices-morph: engine-voices.js + tests/voices-smoke.mjs
# knob-scope: src/scripts/knob.js, src/scripts/scope.js, tests/knobscope-smoke.mjs
# page: src/pages/index.astro
# theme: src/styles/global.css, src/layouts/Base.astro
# (engine sanitiser change goes to the engine agent separately)

## Patch source becomes continuous (morphable)

`source.shape1`, `source.shape2`: number 0–3 or null (shape2 only) — 0 sine, 1 triangle,
2 sawtooth, 3 square; fractional = Fourier-interpolated morph (PeriodicWave, ~64 cached
steps per context, normalised so loudness doesn't jump across the dial). Legacy string
`osc1`/`osc2` values remain accepted everywhere (map: sine→0 triangle→1 sawtooth→2
square→3) and defaults now publish numeric shapes. mix/detune/octave unchanged.

## Knob component — src/scripts/knob.js

```js
export function createKnob(container, { label, min, max, value, step?, marks?,
  format?, onInput }) => { el, set(value), destroy() }
```
270° sweep (-135°..+135°), pointer vertical-drag + wheel + full keyboard (role="slider" on `.knob-dial`,
arrows/PgUp/Home/End), double-click resets to initial value, tick ring + engraved pointer,
all colours from the theme tokens below. No imports; import-safe in bare node.

## Scope — src/scripts/scope.js

```js
export function renderPatchWave(canvas, patch, { freq = 220 }) // static trace: offline
  // render ~2 cycles of shape1/shape2 mix (detune/octave applied) through the patch
  // filter, NO adsr; normalised amplitude; draws phosphor-style trace on grid.
export function attachLiveScope(canvas, analyser) => { destroy() } // rAF time-domain trace
```
OfflineAudioContext feature-detected (fallback: draw from a math model of the same mix —
must still show blend/filter qualitatively). Debounce external calls; canvas dpr-aware.

## Theme tokens (theme agent defines; page consumes — names are fixed)

`--panel`, `--panel-edge`, `--panel-inset`, `--knob-face`, `--knob-ring`, `--knob-pointer`,
`--tick`, `--tick-major`, `--scope-bg`, `--scope-grid`, `--scope-trace`, `--accent-warm`,
`--label-font` (small-caps-ish retro label stack). Both light (cream/walnut) and dark
(charcoal/walnut/amber) themes; AA contrast for labels/values; existing tokens unchanged.

## Page (index.astro)

Voice editor rebuilt on knobs: shape1 dial, shape2 dial (+off position), mix/detune/octave,
filter cutoff (log)/Q/envAmount + type dial, ADSR knobs, send knobs — grouped in a 70s
"module" panel per section with the scope canvas centre-top showing renderPatchWave of the
live-edited patch (debounced ~80 ms), switching to attachLiveScope(track analyser) while
the engine is running. Primary sliders/tabs stay (knob treatment optional there); tracks
rows keep selects but pick up panel styling. All existing behaviour (consent, presets,
interlinks, sleep/alarm, hardening) preserved.

---

# v6 addendum (random/hold, schedule UI, arp relocation, percussion sequencer)

## Engine params/API (engine-v6 agent)

- `tracks[track].randomness`: 0–1 (default 0.5) — scales that track's generative variation:
  note-choice spread, velocity jitter, octave wander, timing humanisation (±≤20 ms),
  pattern re-roll eagerness. 0 = deterministic/repetitive as possible, 1 = maximal variation.
- `tracks[track].hold`: boolean (default false) — freeze the track's current material at the
  next bar: melody loops its current phrase, arp freezes its mask+pattern, percussion its
  pattern, pad/bass lock the chord progression loop (harmony keeps following the progression).
  Hold wins over repetition/randomness re-rolls; releasing hold resumes normal generation.
  v0.0.316: a hold never freezes a silence — an EMPTY bar of texture, arp or the kit is not
  kept (the next bar draws again until one has notes); a written grid freezes as drawn.
- v0.0.316, the piece-wide hold: when EVERY track's randomness is a hold (the Simple tab's
  Change at Never), the engine also holds what belongs to no single track — the structure
  stands on its current bar (no new section, so no Auto track joins or leaves), the chord
  loop is not mutated or recalled, and an 'auto' chord length repeats each slot's first
  length. A new seed, Now or structure from the player still lands. tests/energy-change-smoke.mjs.
  2026-12-18: a track ADDED while the piece is held (addTrack) is born held (randomness 0,
  hold on); it used to arrive at the default randomness, which un-held the whole piece.
  tests/engine-leftovers-smoke.mjs.
- v0.0.316, Change reaches the bass: every 16 groove bars the bass groove may be re-drawn,
  chance 0 at randomness ≤ 0.15 rising to 0.6 at 0.85 (bassRedrawChance); none under a rule
  with its own Chance. Before this a one-section structure never re-drew it at any Change.
  The decision and the new groove come from a side stream (seededWalkDraw keyed on the
  groove being replaced, the re-draw count and the groove bar), never the piece's rng: a draw there shifted
  every later draw of the piece, so a bass-only change re-shuffled pad voicings and chords
  (Lofi Beats' pad semitones per strike 0.026 -> 0.056 on fixed seeds). A check that does
  not fire now moves nothing; one that fires changes the stream from that bar on.
  2026-12-18: one that fires no longer moves anything but the bass. Every draw the GROOVE
  makes (its build, its bar-by-bar development, its rule's Chance and Pool, its velocity
  jitter) comes from the groove's own stream (bassStream, a mulberry32 seeded by ONE draw
  of the piece's rng the first time a performance's groove needs it), so a new groove
  taking more or fewer draws than the old one leaves the pad, chords, melody, texture, arp
  and kit note for note. Every fixed-seed stream with a generated bass moved once with
  this (audio-reference 15 of 24, re-frozen in that commit); one without draws nothing
  extra. 2026-12-18: a manual bass grid draws from the same stream (each step's Chance,
  the fifth, the velocity and the pocket), seeded on its first bar whether or not a step
  is on, so turning a step on or off, or moving its Chance, changes only the bass.
  The bar's bass is planned whole at the barline, every draw made there, but each note is
  SENT by the pulse it falls in, timed at the tempo then in force: a mid-bar Tempo change
  reaches the rest of that bar's bass, and none of it lands past the moved barline. A bass
  switched Off mid-bar sends no more. A Jam chord moves the notes still waiting too.
- 2026-12-18, Energy's top for the instruments (owner item 80: "all instruments would be in,
  and showing off ... doubling in many for a wall of sound"). On `energyTopOpen(complexity)`,
  0 at and below 0.85 and a smoothstep to 1 at full: the melody's phrase-breathing rest and
  the pad's rest chance are multiplied by (1 − open), so at full Energy neither sits a bar
  out (the draws are still made, so nothing moves at or below 0.85); and every pad attack
  adds its top voice's octave above (source `double`), at 0.6 × open of that voice's
  velocity, mirrored across the field — the arp was the only instrument that doubled, so a
  piece without one had no doubling at any Energy. Deterministic, no draw; a mono pad has
  none. Held by tests/energy-clauses-smoke.mjs B and C. A melody bar only Energy's top
  keeps in plays from a stream of its own, seeded by the rest draw it overruled, so the
  pad, chords and kit are the ones the same seed plays without it
  (tests/lofi-consonance-smoke.mjs: Lofi's pad back under its 0.08 bar at Energy 100).
- v0.0.316, the bass's calm floor: below complexity 0.15 (Energy 9%) the groove plays 'held'
  and its velocities scale from 0.6× at 0 to 1× at the threshold (bassCalmScale). No stock
  genre or preset sits below it, so their sound is unchanged.
- `engine.randomise(track)` — re-roll that track's material (new phrase/pattern/voicing seed)
  effective next bar; works while held (re-rolls the held material once); no-op when stopped
  is fine but must not throw. Also `engine.randomise()` (no arg) = all tracks.
- Percussion sequencer param:
  `percussion: { mode: 'auto'|'manual', steps: { low: Step[20], mid: Step[20], high: Step[20] } }`
  where `Step = { on: bool, vmin: 0–1, vmax: 0–1, prob: 0–1 }` (vmin ≤ vmax enforced).
  Steps-per-bar by metre (first N slots used): 3/4→12, 4/4→16, 5/4→20, 6/8→12, 7/8→14.
  In 'manual', each bar plays each lane's active steps: trigger iff random() < prob, velocity
  uniform in [vmin, vmax], kind = lane. randomness adds timing/velocity jitter on top; hold
  freezes the per-bar random outcomes (same trigger/velocity draw looping). 'auto' = current
  generative behaviour (complexity/intensity-driven), unchanged.
- Events: add 'perc-step' emission is NOT required; 'note' events already cover the visualiser.

## UI (page-v6 agent)

- Transport row: two icon buttons (inline SVG, aria-labelled, 44 px targets) next to
  Play/Finish — clock icon → "Sleep timer" popover (existing sleep controls; REMOVE the
  tab-open caveat here); alarm-clock icon → popover titled "Schedule start" (existing alarm
  controls; KEEPS the tab-open/device-awake warning). Popovers: anchored panels (module
  styling), Esc/outside-click close, focus-trapped while open, state preserved when closed.
  Countdown chips appear beside the icons when armed.
- Per-track controls (tracks panel rows AND mirrored in each voice editor): a "Random"
  button (dice icon + text) → engine.randomise(track); a "Hold" toggle (aria-pressed) →
  tracks[track].hold; a small Randomness knob (or slider fallback) → tracks[track].randomness.
- Arpeggiator editor MOVES inside the Arp track's Edit panel, ABOVE the voice/source
  sections (delete it from the Advanced tab body). Same controls, panel-labelled "Arpeggiator".
- Percussion sequencer at the TOP of the Percussion track's Edit panel: three lanes
  (Low/Mid/High) × metre-length steps (re-render on time-signature change; persist all 20
  slots). Per step: on/off; velocity BAND (vertical drag on the cell sets vmin–vmax, shown
  as a filled range); probability (per step — compact editable representation, e.g. a
  mini-bar row under each lane or a per-step secondary drag axis; MUST be keyboard/AT
  operable: cells are focusable with arrow navigation, Enter toggles, documented key pairs
  adjust band and probability). Auto/Manual segmented control above (mode param); beat
  numbers marked; all knob/panel styling from the v5 tokens.
- All new engine features feature-detected (engine v6 may deploy later than the page).

## v6 amendment — unified per-track step sequencers (supersedes the percussion-only shape)

Generalise: pulsed tracks `melody`, `bass`, `arp`, `percussion` each get
`tracks[track].sequencer = { mode: 'auto'|'manual', steps }`:
- (owner item 79, built 2026-12-18) The page has NO Auto/Manual switch any more: the field
  stays, as data. 'auto' is a line the app writes — the grid draws only what it
  chose, its stored steps being inert — and the first edit of a step writes
  'manual' with the steps seeded from the app's last whole bar (on where it
  played, default band, chance 1, no pins), so editing one step keeps the
  app's other choices. Old links and stored setups load unchanged.
- melody/bass/arp: `steps: Step[20]` single lane, `Step = { on, prob 0–1, vmin, vmax }`;
  in 'manual' the step grid gates WHEN notes sound (metre-length prefix as v6 mapping);
  PITCHES stay generative (scale/chord-aware — the engine picks them as now), so manual
  sequencing stays musical. Trigger iff random() < prob; velocity uniform in band.
- arp: this REPLACES the old boolean `arp.steps` mask as the source of truth (keep
  accepting the legacy `arp.steps` booleans by mapping to {on, prob:1, band 0.5–0.9});
  pattern/rate/octaves/gate stay in the `arp` param group.
- percussion: three lanes as already specced (`steps: {low, mid, high}` of Step[20]).
- 'auto' everywhere = current generative behaviour; hold/randomness compose as specced.
- UI: ONE shared sequencer component pattern (per-step on/prob/velocity-band editing,
  keyboard/AT operable) rendered at the top of each of those tracks' Edit panels —
  visually identical treatment so users learn it once; percussion shows 3 lanes,
  melodic tracks one lane.

## v6 amendment 2 — per-track randomisation targets

> *History, not the current contract: `vary.*` and the Randomise row are what shipped in v6; the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" below, and `vary.*` is only read (never written) now.*

`tracks[track].vary = { voice, volume, pitch, timing, pan }` — each 0–1 or null
(default null = "follow this track's `randomness`"); an explicit number overrides the
macro for that aspect. Sanitiser: clamp/null per field, deep-merge.
Engine semantics (all bar-quantised where audible):
- voice: probability per bar of wandering to another of that track's voices (new notes
  only — per-note synthesis makes this click-free; re-apply defaults.sends on switch;
  getParams still reports the USER-selected voice, wander is ephemeral).
- volume: bounded slow random walk on the track gain (±up to ~6 dB at 1.0, centre =
  configured level) plus per-note velocity jitter.
- pitch: register/octave wander and passing-note likelihood (scale-aware as ever).
- timing: humanisation spread ±≤25 ms (respect lookahead).
- pan: per-note stereo spread width.
`randomness` remains the macro: it drives every null aspect; explicit aspects ignore it.
UI: a "Randomise" row of five mini knobs (Voice/Volume/Pitch/Timing/Pan) in each track's
Edit panel beside the existing Random/Hold/Randomness controls; each knob has an Auto
detent representing null (left end position, labelled in aria-valuetext); slider fallback.

**Superseded v0.0.275 — the row dissolved (D8).** The section above is the
record of what `vary` was; what a track stores now is below. `vary.*` is
still READ, forever (old share links never expire), and never written.

## v0.0.275 — the Randomise row dissolves into the dials themselves (D8)

`src/scripts/spread-dials.js` is the one table the engine and the page both
read: the field map, the domains and the decode shim.

| Was | Is now | Domain | Law (unchanged) |
|---|---|---|---|
| `vary.pan` a | `tracks[t].pan` — a spread on the **Pan** dial, a → `{min:-a/2, max:a/2}` | [-1, 1] | per note: centre + U(-0.5, 0.5) × width |
| `vary.timing` a | `tracks[t].timing` — a spread on the **Timing** dial, units of 25 ms, a → `{min:-a, max:a}` | [-1, 1] | per note: centre × 25 ms + U(-25, 25 ms) × half-width; on the bass the half-width is the pocket depth and the centre moves the whole line |
| `vary.volume` a | `tracks[t].dynamics` — the **Dynamics** dial | [0, 1] | the ±6 dB volume walk × a and ±15 % velocity jitter × a |
| `vary.pitch` a | `tracks[t].octaveWander` — the **Octave wander** dial | [0, 1] | 18 % × a octave jump per note (per bar on the motif) |
| `vary.voice` a | `tracks[t].voiceWander` — the wander law the **Voice chance** knob (the voice rule's Chance) falls back to | [0, 1] | 25 % × a per bar |
| (new) | `tracks[t].passingNotes` — the **Passing notes** dial, tuned tracks, sparse | [0, 1] | after a Dissonance draw that left a note alone: 45 % × p an in-mode step |
| `null` | the dial's id in `tracks[t].macroPatch` — the track's Randomness MACRO patched to it | subset of `dynamics, timing, pan, octaveWander, voiceWander` | the dial's amount (or width) IS the macro's value |

**Rangeable.** All six are rangeable (registry rows `track.pan`, `track.timing`,
`track.dynamics`, `track.octaveWander`, `track.voiceWander`, `track.passingNotes`).
On Pan and Timing the spread IS the randomisation — it is drawn per note and
never walked, the v7 "per-note-natured" case. On the amount dials a span walks
per bar like any other dial, under the walk keys vary used (`vary.volume`,
`vary.pitch`, `vary.voice`) — the dial half of an address is wire (walkHold,
sampling and routing name it), and those words never rename.

**Defaults** are the old defaults moved: every dial patched to the macro, except
the engine's explicit voice wander on pad and texture (0.15) and the bass (0).
The page has always sent its own all-null vary, so the page's defaults patch
all five on every track.

**Precedence** in the sanitiser, newest first: a field the partial sends; the
partial's `vary` block (the shim); the base's fields, or the base's own `vary`
when the base predates this build; the defaults. A field sent without a
`macroPatch` beside it unpatches its dial (the old "an explicit number overrides
the macro"); a sent `macroPatch` is the whole list.

The page follows the same law, from the same function
(`foldPartialDissolved` in spread-dials.js): its loaders fold a raw tree's
`vary` against what the tree lands on (DEFAULTS, or a share diff's rebuilt
origin) BEFORE the DEFAULTS merge, since after it a sent field and a default
one look alike. Until this the page's normaliser folded `vary` last, so a
track carrying both a `vary` block and the new fields read one way in the
engine and the other on the page (`tests/vary-fold-order-page.mjs`).

**Exactness.** Halving and doubling are exact in floating point, so every
mapping above renders to the byte: `tests/vary-migration-smoke.mjs` holds two
frozen schema-1 links and every shipped preset and genre against digests taken
from the v0.0.271 engine — notes at full precision, per-note pan, and every
ramp the static graph (track gains included) was given. The one lossy case: a
SPAN on `vary.pan` or `vary.timing` was an amount that walked; a spread's width
is fixed, so it lands on its middle.

**Wire.** A link that CARRIES any of these is stamped schema 5: a
v0.0.274-or-older build reads only `vary` and would play it with every aspect
following Randomness, so it must say the link is newer. "Carries" is read off
the payload, not the settings: a compact link (origin plus diff) carries a
field only when its diff does — the receiver rebuilds the origin with its own
presets and compiler, so a preset's pad voice wander or a genre's bass pocket
arrives as the `vary` it always was — and a whole-tree link carries every
field away from the page's defaults. Stamping from the settings instead put
5 on nearly every link (v0.0.275's fix, page-boot's plain-link check). The
`getResolved().tracks[t].vary` readout is `spreads` now, the same five amounts
under their new names. Note events carry `pan` (telemetry).

---

# v7 addendum (range dials: min/max randomisable values; screws removed)

## RangeValue

Designated numeric params accept `number | { min: number, max: number }` (min ≤ max
enforced, both clamped to the param's range). A range means the EFFECTIVE value drifts
over time between min and max: engine keeps one bounded random-walk phase per
(track, param) updated per bar (coherent drift, not per-note white noise), except
per-note-natured params (velocity already banded; pan spread) which draw per note.
Sequencer step `prob` becomes rangeable too: the effective probability itself drifts
between min and max.

**This list is history, not the current source of truth.** D9
(`docs/dial-control-plane-plan.md`) turned `rangeable` into a column on every
patch-field row in `src/scripts/param-registry.js` — true by default, false
only where `kind === 'enum'` — and `tests/engine-smoke.mjs` ("v0.0.165: the
registry and the patch schema cannot drift") asserts that invariant for every
row, so it cannot silently drift again. Check the registry row, not the
paragraph below, for whether a field is rangeable today; what follows is the
record of why each field first became rangeable.

Rangeable + DEFAULT RANGE mode (ships as {min,max} in defaults where marked *):
filter cutoff*, sends reverb/delay, sequencer step prob, track randomness macro.
Rangeable + default SINGLE: mix, detune, Q, envAmount, ADSR (all four), the per-track
randomness dials (v0.0.275, D8: Pan, Timing, Dynamics, Octave wander, the voice wander
and Passing notes, all `track.*` registry rows),
volume knobs. Every dial that DRAWS a range must hand the engine one:
page-boot's range sweep spreads every dial that takes the sideways gesture
(`data-spread="yes"`) and asserts a {min, max} lands in `getParams()` — or,
for the genre-rules dials, in the applied genreRules. NOT rangeable: filter type, structure/arp discrete selects,
timeSignature/root/mode.

v0.0.74 amendment. The owner's instruction was "either tell me why you won't add
variation to all dials, or add it to them all, including OSCs and picker dials
like filter type", and most of the v7 exclusions did not survive it:

- **shapes (shape1/shape2)** — rangeable. The morph was always CONTINUOUS
  (fractional positions between sine, triangle, saw and square have been legal
  since v5), so calling it discrete was simply wrong.
- **octave** — rangeable, rounded at RESOLUTION rather than at sanitise, so the
  stored span keeps the ends the dial drew and the walk still only ever lands
  on a stop the switch has.
- **track glide** — rangeable. It was a plain number only because nothing had
  walked it yet; the fix was `sanitiseRangeValue` in the sanitiser and
  `resolveRange` in `glideSeconds`.
- **bpm/speed and master volume** — already walked, through `params.spans`.
- **filter type** — still single, and this is the one reason that does survive:
  it is a STRING enum, so a `{min, max}` has no numeric axis to mean anything
  along. Same for the processor tier and the groove feel, which are named
  positions rather than points on a scale.

`patchFieldRange()` (`ambient-engine.js`) still derives a field's rangeable-ness
by ROUND TRIP against `PATCH_SCHEMA`, never from a hand-kept list, but it now
serves a narrower job than it once did: it is the v23 user-instrument manifest
compiler's OWN check, for a dial a manifest author names, not what any patch
editor or the sanitiser's own gate consults. No PRODUCTION reader calls
`isRangeable()` (the registry's accessor, `param-registry.js`) — its one
caller is `tests/registry-contract.mjs`, which asserts the column against the
sanitiser's real behaviour so a `rangeable` that stops being true fails a
gate rather than waiting for a phase to adopt it. At a dial call site, every
`addKnob`'s `allowRange` is still the hand-passed literal this section
describes, so the registry's `rangeable` column is declared ahead of its
adoption (`docs/dial-control-plane-plan.md` phase 2c).
Sanitisers (engine + voices patch layer) accept both forms everywhere rangeable;
`number` behaves exactly as today. getParams returns whatever form is stored.

## Dual knob (knob.js)

`createKnob` gains `range: {enabled, value2?}` support: opts `{allowRange?: bool,
rangeDefault?: bool}`; value may be number or {min,max}. Visual: single mode = current
pointer; range mode = inner pointer (min) + outer arc pointer (max) with the arc between
them tinted (--accent-warm at low alpha). CLICK on the knob face toggles single ↔ range
(preserving values: split → min=max=value; merge → value=(min+max)/2); drag/keys edit
min (inner) by default, the outer max via a modifier (Shift-drag / Shift-arrows) AND by
grabbing the outer arc directly; aria: two-thumb pattern (the knob exposes
aria-valuetext "from X to Y, drifting" in range mode; the slider, `.knob-dial`,
sits beside the readout button and the bays in the named group `.knob`). onInput receives number or
{min,max} matching mode. Double-click still resets (to the initial form).

## Screws

The `.screw` decoration is retired — remove usages from pages; the theme keeps (or
drops) the class definition harmlessly.

---

# v8 addendum (user round 2026-07-25 early)

- Tracks list: per-track VOLUME knob (RangeValue-capable, click toggles min/max drift)
  visible in the main tracks rows; engine param `tracks[track].level` number|{min,max}
  0–1 default 0.8, multiplying the track gain (distinct from the vary.volume walk).
- Voice editor visibility: the per-track editor panel opens when its track row gains
  focus/selection (click or keyboard), collapsing others (accordion; remembers scroll).
  Explicit Edit buttons may remain as secondary affordance.
- Default track states: melody and bass ship state 'off' (defaults change in engine
  DEFAULT_PARAMS.tracks) until the musicality rework passes the USER's subjective
  "catchy" gate — that verdict is hard-escalate (user-only), never auto-passed.
- Bass harmonic contract (musicality rework): bass MUST voice the root of the CURRENT
  chord the pad/melody/arp share (approach notes only into changes); add a property test
  (bass note pitch-class == chord root pc on strong beats ≥95% of bars).
- Structure presets: every preset begins with a staged entry (never all active tracks at
  bar 0; pad first, others join per activation order across the first section).
- Voice control metadata: each voice's `defaults` is joined by `controls` — a descriptor
  of which patch sections/fields genuinely apply (e.g. wash: filter/adsr/sends only).
  The editor renders ONLY applicable controls; inapplicable = hidden (not greyed).

## v8 clarification — spec-critic rulings (2026-07-25, binding)

> *History, not the current contract: a dated ruling; where it names `vary.*` (e.g. vary.voice wander) read the spread dials of the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" instead, and where it names the Randomise row read the dials themselves.*

Headlines: controls schema uniform
true|false|string[] per section (adsr/sends always true); gain chain
TRACK_MIX × clamp(drift(level)×walk,·,1) preserves v5 headroom; randomness stays a
number default (page probe must widen before any range default ships); sequencer
grid = sixteenths (6/8→12, accents from pulse starts) EXCEPT the arp lane which is
indexed by arp-step-within-bar at the current rate; hold freezes the realised bar
plan but harmony keeps advancing; vary.voice wander is ephemeral and off-state is
absolute; staging is piece-level (bar 0 = pad only, all presets, even forced-on
tracks; all eligible by bar 5); tracks-row knob is labelled "Level" (master stays
"Master volume", vary mini-knob stays "Volume"); tracks.percussion.sequencer is
authoritative (top-level percussion param accepted as legacy input only); voice
defaults stay NUMBERS — the engine resolves every RangeValue to a number before
play(); RangeValue walk: w∈[0,1], ±0.15/bar, effective = min+(max-min)·w.

---

# v9 addendum (performance/thermal)

- Visual perf floor (immediate): no shadowBlur in any rAF loop (pre-rendered glow
  sprite/gradient allowed); visualiser + live scope ≤30 fps active, ≤2 fps hidden-tab
  (already off), pause via IntersectionObserver when scrolled out; dpr capped at 3, and at 2 on a
  touch screen (`pixelRatio`, src/scripts/frame-clock.js).
- Nothing runs that nobody can see or hear (27.0 beta 4; budgets held by
  tests/power-budget-smoke.mjs, as counts per second on a virtual clock):
  - The scheduler sleeps until the next pulse enters its horizon (`nextWakeMs`)
    instead of waking every 25 ms: about 3 wakes a second in view, 2 in a hidden
    tab, where it books 2.5 s ahead. The notes are the same to the microsecond.
    Jam listens between pulses, so while it is on every 25 ms wake stays, as it
    does in the no-Worker fallback.
  - Every canvas draws on one clock (src/scripts/frame-clock.js). It asks for an
    animation frame only when one is nearly due, asleep on a timer in between, and
    everything due draws in the same one: asking makes the browser run a whole
    frame, and the scope and the roll, each on its own 30, cost 60 a second.
    How early it asks it learns: a phone-shaped WebKit runs a frame asked for too
    soon at once, for nobody.
  - Paused, the displays draw one still picture and stop; what changes it
    (Resume, a resize, a scope control, a repeat mark) draws it again. A hidden
    tab stops both displays, the cost meters, the live marks and the playhead.
  - A live trace is drawn as the lowest and highest sample of every two CSS pixels
    (27.0 beta 30, one before: 4% of the whole page), not
    all 4096 of its window. A readout is written only when it changes.
- Power governor (src/scripts/power.js): quality tiers eco|low|med|full + auto.
  Auto senses: PressureObserver (feature-detected), rAF frame-time EMA, audio
  underrun proxy (ctx.outputLatency drift / currentTime stalls), hardwareConcurrency,
  deviceMemory (absent in Firefox and Safari: then the cores alone pick the starting
  tier — v0.0.301; read as 4 GB it started every visit there at Low), battery
  discharging. Governor outputs a budget the engine + visuals
  honour: max simultaneous notes (voice-steal quietest/oldest among notes that began before the new one, fading over STEAL_FADE, 0.75 s; a note not yet heard is never taken back, so the cap gives way when only such notes are left), reverb IR length
  (full 6 s, the Reverb tail dial's whole range; med 4 s; low 2 s; eco 1 s), texture+arp density scale, visual fps cap, scope on/off.
- Engine: engine.setPowerBudget(budget) + per-track live stats API
  engine.getStats() → {perTrack: {activeNotes, nodesEstimate, notesPerMin}, total,
  late: {count, worstSeconds, lastAt}} for the UI's per-track cost meters. `late`
  (v0.0.291) counts the pulses the scheduler reached after their own start time —
  the starvation a listener hears — cumulatively for the engine's life; the
  governor steps the tier down one on any growth since its last tick and holds
  off raising for 30 s after one (power.js, LATE_HOLD_MS).
- UI: "Processor" dial (Eco–Full; a span is the band the governor may move in, the full span is Auto — v0.0.249) on the transport panel; per-track cost
  meter (bar) in the tracks list; the meters and dial are the user-facing story of
  what is eating CPU.
- Factory presets: curated preset gallery (name + one-line character) shipping in
  the page alongside user presets; selecting one = full param snapshot load, fully
  editable afterwards (no lock-in).

---

# v10 addendum (user-editable everything)

Phase 1 — graphical coverage of the remaining non-dial params: chord-progression
editor (degree sequence per section label), structure intensity curve editor
(drawable per-block or preset-curve), phrase/motif shape controls (contour, rest
density, cell length). All params-only, preset-captured.

Phase 2 — "open the hood" code seams: engine + voices expose named seams
(voices.play per voice; phrase generator; chord walk; percussion pattern maker)
whose REAL source ships as strings alongside the compiled functions. UI: per-seam
editor panel (monospace, no external libs) showing that source; Save → compile via
Blob dynamic import in a try/catch harness; any throw at compile OR during playback
auto-reverts to factory and surfaces a one-line error; factory reset per seam;
user code persists via prefs (consent-gated) under 'ambi4:code:<seam>'.

Boundary (hard rule): shared/submitted presets serialise params ONLY. Code never
travels in presets or the submit flow; user code runs only on the device that
wrote it.

---

# v11 addendum (sharing, studio, hook — product roadmap + musicality brief)

- Preset share links: params serialised into a share URL (fragment, no server);
  later, named links ambi4.work/[name] via Workers KV + submit/approve;
  code-bearing presets require sandboxed execution + a review gate before listing.
  Hard rule from v10 stands: code never auto-runs from a link without the sandbox.
- Arrangement studio (roadmap): live-mix recording → MIDI capture from note
  events; offline render via OfflineAudioContext; export WAV + FLAC (wasm encoder),
  binaural (HRTF PannerNode) variant, mastering chain (limiter + LUFS normalise,
  platform presets ~-14 LUFS).
- MUSICALITY brief addition (hook system, addresses "pads monotonous on auto"):
  auto harmony gains a HOOK — a 4-8 chord loop that establishes early, repeats with
  small mutations (voicing, one-chord substitution), BANKS strong variants
  (periodic snapshot + simple salience heuristic), and recalls banked variants on a
  slow cycle (ear-worm return). Structure sections modulate which variant plays.
  Pad anti-monotony: rhythmic breathing (occasional half-bar re-attack or rest),
  dynamic swells tied to section intensity, default voice-wander slightly above
  zero on pad/texture in auto. Property tests: chord-loop recurrence rate within
  bounds; banked-variant recall happens; pad inter-onset variety above a floor.

---

# v12 addendum (iteration 3 — Musicality II + UI round; planner-authored, agents do NOT edit this file)

## Melody motif system (engine)
A motif = 3-5 note cell (contour + rhythm + scale-degree shape), established once per
section, DEVELOPED not re-rolled: exact repeat, diatonic transposition onto the current
hook chord, rhythmic displacement, occasional inversion/retrograde; ornament density
scales with complexity. Motif banking/recall REUSES the hook bank machinery (salience,
slow-cycle recall). Phrases breathe (inter-phrase rests) and land on a chord tone at
section boundaries. Register band ±14 semitones around octave 4 root. Each melody bar
carries a motif-derivation flag in its bar plan (tester asserts the flag).

## Bass (engine, v8 contract tightened)
Root pitch-class on strong beats (≥95% of bars, property-tested); approach notes only
into chord changes; per-section rhythm pattern (no per-bar re-roll); non-root chord
tones limited to fifth/octave, off strong beats only.

## Mono + legato (engine + voices)
Params: tracks[t].mono bool, tracks[t].glide 0-1 (maps ~0.02-0.12 s). Mono = max one
sounding note per track (previous note released at new onset, over MONO_HANDOVER_FADE —
0.5 s since 2026-12-18, a crossfade rather than the 50 ms cut; 0.75 s on the texture voices). Legato: overlapping/
abutting mono notes retarget pitch (setTargetAtTime) without envelope retrigger.
The slurred note holds ITS OWN velocity's level (open question 49, 2026-12-18):
glide() scales the held level by (v_new / v_held)^2, the level() law, and
re-holds each declared parallel layer at its own `at(v)`, reaching it over at
least 20 ms from the level the envelope has (cancelAndHoldAtTime, then
setTargetAtTime) — never a step. Never a ramp either (27.0 beta 4): a ramp
starts at the PREVIOUS event, which for a held note is the end of its own decay,
so the first note swelled or sank towards the second for its whole length, up to
13 dB at velocities 0.4 and 0.9 (`tests/slur-level-render.mjs`). Before, the whole chain kept the level of the note that began it, so a
0.25 approach note slurred over a 0.92 downbeat held every following note
22.6 dB down (New Age seed 1001: 19 dB apart on two runs).
A held note's length is in beats, so a tempo change moves its end (27.0 beta 5,
`retimeHeld`): when the tempo slows, the note's handle is asked to `extend(until)`,
which re-times its release alone, from the moment it was due. Before, a slowdown
inside a bar ended the note early and the next one was struck afresh. The voices
that can slur can hold on; a struck voice, a pad chord and Firefox (no
cancelAndHoldAtTime) answer false and end where they would have.
Defaults: melody mono:true glide:0.3; bass mono:true glide:0.15; all others mono:false.
No UI exposure this iteration. Node counts must not rise materially.

## Hard constraints
DEFAULT_PARAMS.tracks.melody/.bass STAY 'off' (user gate). Turning either to auto/on
mid-playback joins cleanly at the next bar (staging respected, no click).

## UI round (page/knob/css) — priority order, partial land acceptable
1. Double-click resets any knob to its DECLARED DEFAULT (ranges collapse to scalar
   default) — knob.js gains a `defaultValue` opt; page passes voice/param defaults.
2. Detune bipolar -50..+50 cents, centre detent; octave -2..+2. (Voices already clamp;
   engine sanitiser range widens accordingly — U does NOT edit engine: the sanitiser
   already accepts 0-50; NEGATIVE detune requires an engine change, so U implements
   the UI as ±50 but clamps outgoing patch values to the engine's accepted range and
   marks the negative half "pending engine" if the engine rejects it — check first:
   if sanitiser clamps to [0,50], ship octave ±2 only and leave detune unipolar with
   a note. Do not silently break patches.)
3. Track-row lamp: click cycles off→auto→on; black/grey/white lamp + text label;
   keyboard operable (button semantics).
4. Section labels read "Section A" etc. wherever sections surface.
5. Shape dials get sine/triangle/saw/square glyphs (inline SVG/CSS only) positioned at
   the canonical marks, readout reflects fractional morphs.
6. Simple tab = five music-box dials via knob.js (existing params ONLY):
   Speed (log bpm view 40-120), Complexity (0-1), Repetition (0-1),
   Randomness (fan-out write to all six tracks[t].randomness; reads their mean;
   mixed values display the mean — display-only convergence), Volume (master 0-1,
   NOT rangeable). Click = single↔range toggle where the param is rangeable
   (complexity/repetition/randomness), double-click = default. Sliders remain as the
   no-JS/knob-fallback path.

## Terminus
After the gate + push, the loop STOPS at the user's catchy verdict. No iteration 4.

---

# v13 addendum (user round 03:5xZ — sequencer 2.0, UX corrections)

## Editor access levels
Some editors (block editor, code editor) are gated by account level; gated editors
render greyed with a level tag and route to an upgrade page when clicked.
Commercial details live outside this repo.

## Corrections/redesigns from live testing (next UI/engine waves)
- Track state lamp lives on the VISUALISER lane names too (scrolling piano bar),
  clickable in Simple and Advanced: cycle auto(grey)→on(white)→off(black).
- Off is musical: never cut mid-note; stop at the next note/bar boundary (verify +
  property-test; believed already true engine-side).
- Random+Hold buttons REPLACED by the randomness dial semantic: 0 = hold (loop the
  current bars exactly); re-rolls scale in as randomness rises. Single row per track.
- ALL dials min/max capable; interaction redesign: in range mode, drag INSIDE the
  dial circle = min, drag OUTSIDE the circle = max (replaces Shift-modifier).
- Track order everywhere: pad, arp, melody, bass, texture, percussion.
- Sequencer 2.0: (a) velocity-top grab must be easy (fatter hit zones); (b) click-
  drag across cells MERGES beats (tied notes); (c) probability GROUPS: dot row atop
  the grid, colour-coded groups; selecting a dot spawns the next; chain rule -
  within a group, a note's effective probability is multiplied by whether the
  group's prior note sounded (conditional trigs); (d) MULTIPLE sequencers per track:
  add copies current sequence; per-sequencer transition probabilities decide which
  plays next at loop end (Markov chain).
- Visualiser bar labels show the ACTUAL CHORD name per bar (from the hook), not the
  section letter; section label moves elsewhere/secondary.
- Per-tuned-instrument 'dissonance' dial (min/max capable): degree of permitted
  deviation from the group chord.
- Hook↔voice association; call-and-response option (riff stated by one instrument,
  answered by another, returning with the banked hook).
- Front-page oscilloscope: user-selectable instrument set (one, several, all),
  one colour trace per instrument, governor-respecting.
- Live value readouts on dials showing the currently-resolved (drifting) value —
  low-rate (≤4 Hz) poll, cheap.
- Editor follows the SOUNDING voice (wander switches the visible dial set live).
- Footer build-stamp (short SHA + date) so testers know which version they're on.
- Loudness: flute trim vs peers; bass 'breath' level check; bass vary.voice
  default 0 (wind-noise report root cause).

## v13 additions (user round 04:1xZ)
- Tooltips on hover/focus for compact labels (e.g. Auto detents: "follows Randomness");
  long inline explanations (sequencer key legend etc.) move behind small ⓘ info
  buttons opening dismissable info boxes. Native title attrs are NOT sufficient
  (touch/keyboard) — small CSS/JS tooltip pattern, theme-tokened, aria-described.
- Tutorial: collapsible panel docked RIGHT of the main screen (no library);
  stepped walkthrough (Play → Simple dials → tracks/lamps → sequencer → voice
  editors → presets), each step visually highlighting its control; open state
  persisted via prefs; linked from a "?" icon near the transport.
- Accordion fix: explicitly closing an auto-revealed edit panel (Edit toggle)
  suppresses focus-triggered reopen for that track until Edit is toggled on again
  (focus-open re-arms only via the toggle).
- Per-track identity COLOUR everywhere: each of the six tracks gets a stable theme
  colour (AA-checked in both themes) used for its visualiser lane trace, its lamp,
  its row accent, its editor panel accent, and future multi-trace scope colours.

## v12 clarification (post-landing, planner-recorded)
Two API additions the implementation established: melody 'note' events carry a
boolean `motif` field (true iff the bar's notes derive from the current cell);
`note.legatoFrom = {freq, handle, glide}` with glide in SECONDS, and a takeover
handle marks `handle.legato === true`. Bass vary.voice defaults to 0 (wind-report
fix); pad/texture stay 0.15. Patch detune is now -50..50, octave -2..2.

## v13 addition (04:4xZ)
- Click-to-type on ALL numeric readouts (knob values incl. range min/max, BPM,
  structure bars, timer minutes, step values): click swaps readout for an input;
  Enter/blur commits through the same clamp/sanitise path as the control; Esc
  cancels; keyboard reachable (readouts become buttons). Zero idle cost.

---

# v14 addendum (the "deliver everything" run, 2026-07-25 ~04:50Z)

DECISIONS: melody default state becomes 'auto'. Bass needs rework toward rhythmic identity: bass rework = groove-led:
a per-section rhythmic PATTERN with real identity (anchor pulse + syncopation cells,
locked to percussion's low lane where active), root-note discipline unchanged, note
lengths/gates shaping groove (staccato/held mix), pattern develops like the motif
system (variation of a stated groove, not re-rolls). Stays default-off until the user
passes it.

DEFECT (high priority): defaults can fall silent for long stretches. Fix with a
musical floor: at least one track audibly sounding at all times at default params —
pad breathing rests capped (never >1 bar of total silence; texture or pad must cover
gaps), auto-activation never drops below 1 active track, staging never yields an
empty bar after bar 0.

Simple tab: single labelling — dial label once, end-marks say Slow/Fast (etc.) at
the tick extremes; remove the duplicated above-dial end-label text.

Random+Hold merge (ships now, was v13): remove both buttons; tracks get ONE row;
randomness dial 0 = hold (loop current material exactly); Hold param stays engine-
side (UI writes hold=true iff randomness===0 or maps continuously — engine keeps
both, UI drives them from the one dial). Keep engine.randomise() API for power use.

Knob interaction v2: range mode editing = drag INSIDE the dial circle for min,
OUTSIDE (ring/beyond) for max (replaces Shift); all range-capable dials get it.
Click-to-type on every numeric readout (v13 spec).

Track colours: theme defines --track-pad/-arp/-melody/-bass/-texture/-percussion
(AA in both themes); used in visualiser lanes, lamps, row accents, editor accents.
Track ORDER everywhere: pad, arp, melody, bass, texture, percussion.

Visualiser: lane name = clickable lamp (auto grey/on white/off black) in Simple and
Advanced; bar labels show the CHORD NAME (engine emits 'chord' event {name, midis,
bar, time}); section label secondary.

Dissonance: tracks[t].dissonance 0-1 RangeValue (tuned tracks only; default 0) —
permitted deviation from the group chord (passing/neighbour tones at low values,
borrowed tones higher). Call-and-response: hook/motif statements can alternate
between two chosen instruments (engine picks pairs in auto; param later).

Live readouts: dials show the currently-resolved drifting value (≤4 Hz poll via
getParams + resolved-values accessor engine.getResolved?.() — engine may expose it
cheaply). Editor follows the SOUNDING voice (wander switches the visible dial set).

Power governor (v9 ships now): src/scripts/power.js + Processor dial (Eco-Full; rangeable since v0.0.249)
+ per-track cost meters from getStats(); auto-tier from PressureObserver/frame-time.
Factory presets: 6-10 curated snapshots in the page (name + one-liner), fully
editable after load. Footer build stamp (short SHA + build date).

Sequencer 2.0 (engine + page): fat velocity-top hit zones; drag-across-cells merges
into tied notes (step gains `tie`); probability GROUPS (dot row, colour-coded;
in-group conditional multiplication — a note's effective prob scales by whether the
group's previous note sounded); MULTIPLE sequencers per track with end-of-loop
transition probabilities (Markov chain; add copies current; engine param
tracks[t].sequencers[] with weights — sequencer (singular) stays as alias to [0]).

## v14 additions (user round 05:2xZ)
- Percussion auto threshold LOWERED so defaults actually reach it (arrives at
  moderate complexity/intensity; still last in). Bass groove locks to the
  percussion low lane BY DEFAULT when percussion is active.
- SWING: global param swing 0-1 (default ~0, global scope default; per-track
  override param reserved); delays off-beat subdivision onsets musically
  (classic 50-75% range mapping); sequencers, arp and percussion all honour it.
  The eighth pairs are counted from each PULSE's own start, never from the
  whole beat (open question 53): a pulse onset, and the barline, never move, in
  any metre. Up to v0.0.318 they were counted from the beat, so in 6/8, 9/8,
  7/16 and 11/16 the main pulse itself was swung (6/8's second dotted crotchet
  at 1.75 at swing 1). A pair that would run past its pulse's end (the third
  eighth of a dotted crotchet; a 7/16 or 11/16 pulse, an eighth or a dotted
  eighth long) has no partner to swing against and stays straight, so swing
  does nothing in 7/16 and 11/16. In a metre of whole-beat pulses (4/4, 3/4,
  2/2...) the arithmetic is exactly the old one. A note's LENGTH follows the
  swung grid too: the bass spans to the swung next onset, and a trimmed mono
  melody note is measured from its swung onset to its swung end (open question
  55; up to v0.0.318 it was trimmed to the straight gap, so the long half of
  a pair left a hole and the short half ran into the next note). Since 27.0
  beta 4 the same holds for every length a note names for itself, on every
  track (`swungSpan`): a drawn step, a gate, a tie, the arp's gate, a chord
  length in beats. Its end is on the swung grid as its start is, so a drawn
  short step no longer runs into the next one. The pad's half-bar breath and a
  chord that starts on an off-beat eighth (3/4, 7/8; beat 2 of 6/8) move with
  that eighth, and the phase copy's lag is measured from where the lead sounds.
  The step grid is drawn on the same law: `swungSlots(timeSignature, stepBeats,
  count, swing)` gives each slot's swung start, and the page sizes the columns,
  times the playhead and places the app's outlined steps from it (a spread
  swing is drawn at its middle). `tests/swing-grid-drive.mjs`.
  A TRIPLET grid is never swung (27.0 beta 5, `isTripletStep`): the arp at
  1/8T and a lane written on a triplet rung are even at any Swing. The law
  bends a pair of eighths towards a triplet's long-short; bent by it, triplets
  came out in three unequal lengths. `tests/feel-smoke.mjs`.
- Kit editor (percussion per-instrument overrides): selector tabs
  Common | (instruments, HIGH at top ... LOW at bottom everywhere lanes render);
  dials show the common value as a GHOST pointer; editing with an instrument
  selected creates a per-instrument override (dial accent switches to the
  instrument colour); clicking the ghost reverts that dial to follow common.
  Typical split: source/pitch/envelope per instrument, filter/sends common —
  but ANY dial may be overridden per instrument. Param shape:
  patches[track][voice].perKind = {low:{...}, mid:{...}, high:{...}} sparse
  overrides over the common patch.
- Extensible kit: percussion lanes not limited to three — users can ADD lanes
  (toms, cymbals for fills) once multi-sequencers land; lane names editable; engine kind becomes lane-indexed with a voice-kind mapping.
- Shape dial polish: saw glyph = one full cycle (two teeth), truly vertical
  drops; square = one full cycle (two verticals); the bulky readout text is
  replaced by a live MINI-WAVEFORM of the exact morphed shape (tiny canvas/SVG
  of the interpolated Fourier wave, updates on change only); tooltips on the
  four canonical glyph marks explain each shape.
- Sequencer playhead: the currently-sounding step is highlighted (white) —
  driven off note/bar events at step rate, DOM update only, no rAF. A pause
  drops its timers where they are and the resume re-arms the announced bar
  against the audio clock, which stood still (v0.0.285): the lit step never
  runs ahead of a held piece.
- Lamp/state clicks NEVER open the edit accordion (off-toggle expanding the
  editor is a bug); only name-area/Edit affordances open it.
- Out-of-box goal (product principle): defaults must sound excellent with only
  the Simple dials; Advanced exists to show it's all user-buildable from
  scratch (tutorial narrative + "algorithmic, not AI" provenance note).

## v14 addition (05:4xZ)
- Visualiser blur: MAX_DPR=2 cap renders soft under browser zoom / >2 dpr.
  Fix: per-canvas cap raised (visualiser/scope ≤3 or exact dpr — their areas are
  small; fps cap carries the perf load), plus device-pixel snapping for 1px lines
  and label text. Verify sharpness at 100%/125%/150% zoom.

## v15 addendum (transport strip + repeats + record)
- Transport strip layout (left→right): [▶ Play/Finish combined button — triangle
  icon left of "Play"; while running it reads "Finish" with a final-barline 𝄂 icon
  to its right] [■ Stop button] [● Record button, classic red dot; MediaRecorder on
  the engine's existing MediaStream output → local download (webm/opus where the
  browser writes WebM, .m4a in Safari, which writes MP4 — the name follows the
  recorder's mimeType since v0.0.287; wav via offline later); recording indicator + elapsed] [far right: sleep (clock)
  and schedule (alarm) icon buttons stacked, each half the Play button's height].
- Piano-roll REPEAT BRACKETS: click on the roll's bar ruler sets an open-repeat
  mark 𝄆 at that bar; the next click to its right sets the close 𝄇; the enclosed
  bar range then LOOPS (engine replays the captured bar plans + hook state for
  that range, positional-hold semantics; params stay live) until the user clicks
  the close mark again (or the open mark to cancel). Engine API:
  engine.setLoopRegion(startBar, endBar) / engine.clearLoopRegion(); visualiser
  draws the brackets + dims bars outside; 'bar' events carry loop info.
  At the loop's start on every replay the pad still sounding is released over
  PAD_RELEASE. When the open bracket sits MID-chord (the chord over its first
  bar was struck before the loop) each replay strikes that chord again at the
  loop's start, source `restrike`, with the plan it was struck with: the first
  pass captures that plan and draws nothing new. It rings for the bars that
  chord runs inside the loop. This is the one onset a replay has that the first
  pass did not; without it every replay opened with no pad.

---

# v16 addendum (overnight wave 2)

- Factory presets move to src/data/factory-presets.json (page imports it):
  [{slug, name, oneLiner, rationale, params}] — psychology-informed (arousal/
  tempo mapping vs use-case; rationale field documents the reasoning, shown as
  a tooltip). Slugs are URL-safe. 27.0: a submitted preset also has `submission`,
  and `src/data/removed-presets.json` ([{slug, removed}]) lists those taken down:
  never shipped again, their addresses say they were removed.
- Preset URL routes: ambi4.work/[slug] for every factory preset (Astro static
  route per slug from the JSON — src/pages/[preset].astro with getStaticPaths;
  loads the generator with that preset applied, canonical → /). User presets
  stay #p= links.
- Presets gallery moves BELOW the Simple dials (both tabs keep access).
- Knob push-through: in range mode, dragging min above max PUSHES max along
  (and max below min pushes min down) — replaces cross-clamping; allowRange
  becomes the default for every continuous dial (single-value params just
  collapse identically; discrete/stepped dials excluded).
- Piano roll: simultaneous notes in one lane get vertical offset slots
  (alternating high/low, up to 4 positions) so chord blips never overlap.
- Block editor v1 (src/scripts/blocks.js, own module): snap-together block
  surface for PATTERNS (not arbitrary code): palette of step/tie/group/
  probability/velocity-band/lane blocks; drag to arrange; "tie to beat N [of
  lane L]" blocks link beats (compiles to sequencer step.tie + group chains);
  compiles to tracks[t].sequencer(s) params via a pure toParams()/fromParams()
  round-trip; page hosts it behind the code-block icon on sequencer panels
  (v13 entry: block icon → blocks; >_ stays reserved for the future JS editor).
  Fully keyboard operable; no external libs.

---

# v17 addendum (share registry + naming + launch gating)

- PAID_FEATURES_HIDDEN flag (page): all tier-gated UI (JS-editor icon, Record,
  future upgrade buttons) renders NOTHING while true; one-line launch flip.
- Slug grammar: factory two words; assigned free names three words (from the
  vetted wordlist); registered tiers add username prefixes (business rules
  live outside this repo). Slugs kebab-case, dictionary words only.
- Registry architecture: public slug→params registry as repo data → static
  JSON shards at build time (free static reads at any scale); Worker + D1/KV
  write path only (register/claim/submit); accounts/PII in D1, never the repo.
- Wordlist: src/data/wordlist.json — multi-agent vetted (profanity, innuendo,
  brand/artist collisions incl. dictionary-word acts, cross-language offence,
  homophones), adjudicated in-doubt-leave-out; versioned with review notes.

---

# v18 addendum (design polish round, 2026-07-25 morning)

- Layout contract: TRANSPORT and PROCESSOR panel titles vertically aligned (one
  baseline); ALL dial faces in any row share a baseline — text (labels, ends,
  readouts) gets reserved space BELOW the face, never pushing faces up; audit
  every dial row against this.
- Track colour on dials: every knob inside a track's editor (and its row knobs)
  takes that track's --track-* accent (ring/pointer tint), so location is
  glanceable.
- Oscilloscope placement: NO title; sits BETWEEN the transport strip and the
  piano roll, full width (same width as the piano roll); collapsible twisty top
  right — collapsed state shows the word "oscilloscope"; legend right-aligned,
  DOM-functional: single click toggles that instrument's trace, double click
  solos it (all off bar the clicked one); the old chip buttons are removed.
  Scope + piano roll live ABOVE the Simple|Advanced tabs (persistent); only
  control surfaces switch with the tabs.
- Percussion patch: source.pitch replaces octave for percussion voices —
  continuous ±24 semitones (±2 octaves); new source.noise 0-1 (noise-component
  level; to 2 on the acoustic kit, see The band instruments). Engine PATCH_SCHEMA
  + voices honour both; kit perKind inherits.
- Voice selector honesty: when voice wander lands on a preset voice, the
  selector display follows the SOUNDING voice name; when the sounding patch has
  user edits (≠ voice defaults), display "custom [engine]" where engine is the
  voice's synthesis class — voices export engineType per voice
  ('subtractive'|'fm'|'noise'|'physical'|'hybrid') beside label/defaults/controls.

## v18 hardware-panel rule (binding, user-stated)
Like a classic hardware synth faceplate: NO control ever moves or resizes because of a state
or text change. Every button/label zone is sized to its WIDEST state at build
time (Play/Finish/Finishing…, armed countdowns, processor status, record
elapsed); dynamic text changes swap content inside fixed boxes. Any layout
shift caused by state text is a defect.

## v19 — parametric noise-sculpting surface (supersedes the v18 noise list)

NOT a menu of preset nature sounds. Texture becomes a modular noise instrument:
one or two base voices ("coloured noise", "grain cloud") whose DIALS span the
space, so users sculpt real-world impressions themselves:
- Spectral: colour/tilt (white↔brown continuum), band centre + width, band
  sweep rate + depth, resonance.
- Granular: density, grain size, grain pitch scatter, stereo scatter.
- Modulation: gust amount + rate (slow random walks on level/brightness),
  burst probability + sharpness (droplets, crackle), swell/crescendo shaper
  (slow attack curves up to storm-scale, RangeValue-capable everywhere).
- Call-synthesis primitives (second engine, melody/texture-capable): pitch
  glide range + curve, dual formant centres, chirp cadence + irregularity,
  repetition phrasing — sufficient to voice birdsong/whale-song-like calls by
  dial skill alone (tutorial material, not presets).
- All dials RangeValue-capable; sculpted settings are ordinary patches
  (preset-captured, shareable); steady-state node budget stays governor-safe.


## v19 roadmap additions
- Custom tracks (later): engine track REGISTRY refactor (dynamic track
  list replacing the fixed six across mix/staging/colours/lanes/stats) + user
  instrument manifests (JSON dial spec auto-building editor knobs + a code seam
  for the voice body per v10).
- Live input recording: Web MIDI (feature-detected) + QWERTY key mapping →
  capture into sequencer steps (quantise option) or free events on a chosen
  track.
- Offline waveform rule (defect): with the engine stopped OR a track off, every
  voice-editor scope shows the STATIC patch render, re-rendered on every dial
  change; the front oscilloscope shows a composite static preview of active
  tracks' patches when stopped.

## v19 roadmap additions (2)
- Live play-along: the MIDI/QWERTY input path also triggers the selected
  track's voice in real time (monitoring through the normal chain).
- Audio-in track: getUserMedia capture into an AudioBuffer (never leaves the
  device), first-class track playback (level/sends/sequencer trigger), sample
  editing v1 = trim / normalise / loop points.

## v20 — oscillator shape model revision + modifiers
- The shape dial's triangle→saw segment becomes PEAK SKEW: a variable-skew
  triangle whose peak position travels 50%→~99% (closed-form Fourier series →
  PeriodicWave, alias-safe). Full dial: sine→triangle (harmonic fade-in),
  triangle→saw (skew travel), saw→square (existing crossfade). Sources stay
  conceptually simple; glyph readout mini-wave reflects the true skewed shape.
- Shape MODIFIER patch fields (oscillator voices): fold 0-1 — wavefolder
  (WaveShaperNode folding curve, 2x oversampling; 0 = bypass, no extra nodes);
  reserved: drive, pulseWidth. RangeValue-capable; controls tables honest.

---

# v21 addendum (planner-specced ahead of iterations 3-4 and the registry refactor)

## Param shapes (engine, iterations 3-4)
- tracks[t].swing: 0-1|null (null = follow global swing); same warp law.
- tracks[t].density: 0-2|null (null = complexity-derived; scales that track's
  event rate only, post-activation).
- tracks[t].driftRate: 0.02-1 (scales ALL of that track's RangeValue walk step
  sizes; default 1 = current ±0.15/bar). NOT rangeable, and the reason is circular:
  it is the pace every other span walks at, so a span on it would be a walk setting
  its own step. The Drift rate dial says so under the dials on a sideways drag.
- reverbTail: 0.5-6 seconds (global preset-capturable; engine rebuilds the IR
  async on change, crossfading sends — governor tier caps still apply on top).
  The swap (v0.0.294, `scheduleReverbSwap`) is EQUAL-POWER: the new return
  rises along a sine quarter over 0.5 s, the old one falls along a cosine
  quarter over min(its own tail, 2 s), never shorter than 0.5 s — the new
  convolver starts empty and builds over its tail, and the two tails are
  uncorrelated, so their powers add. The outgoing curve starts from the value
  the return HAS (its own rise, computed exactly) one render quantum after a
  cancelAndHold, so nothing steps. tests/reverb-swap-render.mjs renders it
  through real convolvers against the v0.0.293 schedule (two linear 0.5 s ramps).
  Without cancelAndHoldAtTime (Firefox) the RISE is the same sine drawn as
  linear ramps through the same 64 points: Firefox cannot cancel a value curve
  once it has started (from any time), every event inside one throws, and a
  second swap inside the half-second fade-in used to throw after the new tail
  was wired, leaving it on for the visit (v0.0.297). tests/reverb-swap-timeline.mjs
  models both browsers' timeline rules; tests/firefox-drive.mjs counts the
  convolvers still wired in a real Firefox.
- harmony.rhythm: 'auto' | 'section' | 1..16 bars-per-chord (hook pass length
  adapts). v0.0.77 widened this from the Auto/1/2/4/8 whitelist: 3, 5, 6 and 12
  bars are ordinary chord lengths that the whitelist had no room for, and a
  whitelist was the wrong shape for a bar count. `'section'` holds one chord for
  a whole structure block, reading the length from the block itself as it starts
  — so a six-bar verse and an eight-bar chorus each get one chord of their own
  length. On the shapeless presets (drone, waves) it degrades to one bar, which
  is more honest than pretending a boundary exists. Beats are not on THIS list:
  a sub-bar chord is a change to the harmony frame, so it is its own field,
  `harmony.beats`, below.
- harmony.beats (chord length in BEATS; sparse, opt-in): an integer 1..8
  (`HARMONY_BEATS_MAX`) of quarter-note beats per chord.
  - **Sanitiser.** A number or numeric string is rounded and clamped into
    1..8; an explicit `null` clears it; junk (a non-numeric string, a boolean,
    an object, an array, NaN) keeps the stored value; absent keeps the stored
    value. Never in `DEFAULT_PARAMS`: absent is today's bar-level harmony, to
    the byte (`tests/chord-beats-smoke.mjs` holds a digest of the pre-field
    note stream; `audio-reference` is unmoved).
  - **When set it governs the harmonic rhythm; `harmony.rhythm` is ignored.**
    Every barline starts a chord, and inside the bar the hook advances again at
    beats 0, b, 2b, … while that is still inside the bar. **The barline
    restarts the grid**, so a length that does not divide the bar leaves a
    shorter last chord (3 in 4/4: three beats then one; 2 in 3/4: two then
    one; 2 in 7/8's 3.5 beats: 2 then 1.5), and a length of the bar or more is
    one chord per bar — note for note what `rhythm: 1` plays.
  - **Switching on is quantised to a chord boundary**: a bar-level chord that
    still has bars to run finishes first, so nothing sounding is cut or
    doubled. Switching off, the next bar starts a fresh bar-level chord.
  - **The frame.** The bar's `once('harmony')` frame carries `chords: [{ beat,
    degree, inversion, extension }]`, so a repeat bracket replays every chord
    of the bar. Every pitched reader asks `chordAtBeat(beat)` (the last chord
    starting at or before the note's PLANNED beat, before swing and nudge) or
    runs under `withChordAt(beat, fn)` for the chordMidis() readers: melody
    pitch and its bar octave, bass root/fifth/octave and its empty-pattern
    root (one per chord), the arp's figure per step (and its phase copy), user
    tracks, the cover notes (bounded to the first chord's length). Texture
    reads absolute scale degrees, not the chord, so it is unchanged. Without
    the field both helpers answer the bar's one chord at every beat.
    `chordAtBeat` is the seam note-role telemetry should read.
  - **The pad** voices each chord at its own onset for that chord's length —
    the first in beginBar, each later one from the pulse it starts in — so the
    old chord's notes end exactly as the new ones strike, the same hand-over
    a bar-level change makes at a barline. One rest/breath plan per bar; the
    half-bar breath only where the chord is long enough to hold it.
  - **The 'chord' event fires per chord** and, only under this field, carries
    `beat` (its onset in the bar); a bar-level chord's event is unchanged.
  - **The bass approach** leans into every chord change, not only the
    barline's: for each boundary inside the bar where the degree moves, the
    last pattern event before it, if it lies inside the chord being left and
    is not a strong beat, is re-pitched to whichever of THAT chord's root,
    fifth and octave is nearest the coming chord's root — the bar-end law,
    applied per boundary. It draws nothing (the frame already holds every
    chord of the bar), and with no field there are no boundaries, so the
    byte digest is unmoved.
  - **`sampling: 'chord'` is bar resolution under this field, by
    construction.** A walk is ONE position per (track, param), stepped once
    in scheduleBar before anything is planned and read by every note of the
    bar (`resolveRange`, the patch cache cleared per bar, `getResolved`);
    there is no sub-bar step to gate. Every bar under the field starts a
    chord (`samplingChordFresh` true each bar, span 1), so a chord-sampled
    walk steps exactly when a bar-sampled one does, value for value
    (`tests/chord-beats-smoke.mjs` pins it). Following mid-bar chords would
    need a new sub-bar walk mechanism, which would change what every ranged
    dial does inside a bar — deliberately not done.
  - **Limits.** The Chord length select lists 1-3 beats; a stored length of
    4-8 (a preset, a link) gets an option of its own, labelled as from a
    preset or link, so the select always shows the value in force.
  - **Bass approach.** The last off-beat note before each mid-bar change
    leans to the coming chord; the end-of-bar lean (to the next bar's chord)
    takes the bar's last note only when no change lies between it and the
    barline — otherwise it would aim two chords ahead
    (`tests/chord-beats-smoke.mjs` pins both).
  - Recipe: `harmony.beats`, "Chord length in beats", a number, named only
    when set.
- **Jam — `engine.setJam(on)` / `getJam()`** (runtime, NOT a param: never in
  `getParams`, a recipe, a preset or a share link, because it is the hands'
  state, not the piece's). The band follows the player, as bandmates would.
  - `setJam(true)` turns it on; anything else turns it off. Each change empties
    the onset window. `getJam()` is `{ on, following, degree, name, lift }`;
    `getResolved().jam` carries the same. Event `'jam'`
    `{ following, degree, name, words, listen, bar, time }` fires when the band
    starts following, changes chord, or goes back to its own loop, `time` being
    the beat it lands on (`listen` is `'chords'` or `'melody'`: how it heard
    you), and on `stop()` when it was following or lifted. `words` is the name
    for a person to read ("F minor 7").
  - Event `'jamHeard'` `{ name, words, stays, time }` fires as soon as a chord
    is recognised, before the band moves; `name` null when what was struck is
    no chord; `stays` when the band cannot move (a repeat's replay, the
    ending).
  - **Reset**: `stop()`, `start()` and `rebuildContext()` forget everything
    Jam has heard (onsets, the followed chord and name, the lift, breath,
    bend and the 'auto' texture; `on` and `listen` stay), so a rebuilt
    context's clock, which restarts near zero, never inherits old onsets and
    a new play never starts lifted.
  - **What it hears**: every `noteOn` while on (any track, so all three
    keyboards), stored as `{ midi, at, vel, off }` (`off` is stamped at the
    release, null while held); a kit pad is stored with no pitch and counts
    for dynamics only. The same pitch struck again within `JAM.DUP_SEC`
    (15 ms) is the same note (an instrument on two MIDI ports sends every
    note twice) and counts once, for harmony and density.
  - **What a chord is**: `recogniseChord` (`src/scripts/chord-follow.js`, pure)
    reads the notes held plus the cluster struck last as `{ root, quality,
    extension, name }` over `CHORD_QUALITIES`, in the key or not; `extension`
    -1 is a bare diminished or augmented triad. The cheapest reading wins
    (`READING`): the lowest note as root counts most, then the piece's key,
    then the chord already sounding, so C E G A is C6 and A C E G is Am7. A
    fifth may be missing under a third and a seventh; a ninth or thirteenth may
    stand without its root on its third or seventh; one added note does not
    make a plain chord another chord. Two notes name a triad of the key when
    one fits. Neighbouring keys are no chord, and change nothing.
  - **When it is read**: `JAM.SETTLE` (50 ms) after the last note of a chord
    struck as one, `ROLL_SETTLE` (150 ms) when the notes came one by one,
    `DYAD_SETTLE` (250 ms) on two. So a roll is one chord. With `'auto'`, two
    notes must be struck together (a legato line overlaps its own), and while
    it is hearing a line, three; those are followed as a chord at once.
  - **The whole band moves on the next beat** (`jamLate`, run by `tick()`
    before it schedules; `jamMove`): the first pulse at least
    `JAM.LATE_MARGIN` (0.1 s) ahead, decided when it is `JAM.DECIDE_AHEAD`
    (0.2 s) away. The player's chord is a WRITTEN chord (see Written chords),
    so its own seven notes hold for as long as it sounds, in any mode.
    - Pad: the chord sounding is released over PAD_RELEASE (3 s) and the new
      one struck on that beat, as many notes and as loud, ringing as long as
      the old would have. A resting pad joins in.
    - Bass: the note sounding is released over `JAM.BASS_RELEASE` (0.12 s);
      every note the groove still had plays at the same time, length and level,
      moved by the interval between the roots (the fifth to the new chord's
      own), and one replaces the note released.
    - Melody, arp, texture and added tracks read the new chord as they are
      scheduled; a note already queued moves to the same step of the new
      chord's scale (the arp to a chord tone). One sounding rings on, unless it
      is outside that scale: then it is released over `JAM.LINE_RELEASE`.
    - A step with a stated pitch keeps it.
    - A queued note that has not begun is silenced before it starts. Notes Jam
      sends carry `source: 'jam'`. In a hidden tab, where bars are planned
      2.5 s ahead, every bar already planned moves the same way.
    - The chord the band is on, played again, moves nothing; neither does one
      the loop's own chord already sounds in full. A single finger over a chord
      still held plays over it, unless it adds the seventh.
    - Under `harmony.beats` the chord takes the bar from its beat, and later
      bars are that one chord.
    - A mid-bar change emits `'chord'` with `beat`.
  - **How long it stays**: until nothing has been played and nothing held for
    `JAM.RETURN_BARS` (2) bars, counted from the last note-off, read at each
    barline. Then the loop's own chord is struck for the bars it has left
    (`jamTurnBar`), the player's released over PAD_RELEASE. Turning Jam off
    does the same at the next barline.
  - **The loop keeps its own clock underneath**: `advanceHarmony` advances the
    hook and draws exactly what it would have, and only the chord is replaced,
    so going back carries on from where the loop is NOW. `nextChordAhead()`
    answers null meanwhile: a leading tone into an unknown chord is a guess.
  - A change of key leaves the player's chord at its own pitch.
  - Not in a repeat's replay nor in the closing bar.
  - **Lone notes** (and a line under `'melody'`) are read once a bar, at the
    barline (`jamBar`, `jamDecide`), over the notes held and those struck in
    the last `JAM.WINDOW_BARS` (1). Three or more that make a chord are that
    chord; otherwise `followDegree` picks the chord of the mode they fit: triad
    tone +1, seventh +0.6, another note of the mode -0.5, a note off it -1,
    +0.75 when the lowest is the root; a lone note is the degree it is the root
    of; ties go to the chord sounding. A lone note that belongs to the player's
    chord leaves it.
    - Notes a barline did not hear (struck after it decided, before it sounded
      or up to `JAM.LATE_GRACE_BEATS` after it): the decision is run again from
      the state it started from, and pad and bass move from the barline itself
      while it is far enough ahead, else the next beat. Heard as a melody, a
      bar under way keeps its pad and only its queued bass notes move. Not
      under `harmony.beats`.
  - `tests/jam-any-chord-smoke.mjs` holds the chords and every track,
    `tests/jam-timing-smoke.mjs` both lookaheads and the releases.
  - **`name`** is the recognised chord's, spelled for the key (`spellRoot`), or
    `nameChord` over the degree's triad plus its seventh when that was heard;
    for these a different quality replaces the name only after two bars running.
  - **The window after a tempo change** is the bar that has just elapsed
    (its own length), not the new tempo's bar.
  - **Dynamics**: over the last `JAM.DYN_BARS` (2), mean velocity and onsets
    per beat give a target lift `(vel - 0.6) * 0.5 + clamp(perBeat - 1, -1, 2)
    * 0.08`, bounded to ±0.25; `jamLift` moves at most 0.08 toward it each
    bar, and `sectionIntensity()` returns the section's intensity plus the
    lift, clamped. Silence aims at zero; so do Jam off and
    `setJamDynamics(false)` (Match how busily I play, on by default, reported
    by `getResolved().jamDynamics`), and the lift eases
    out rather than dropping. Intensity moves track activity, densities and
    the arp/percussion draws per bar, and track gains already ramp (0.4 s), so
    no level steps. The page shows it as the Energy dial's live mark (energy
    plus lift).
  - **Listening for a melody instrument** — `setJamListen(mode)` /
    `getJamListen()`: `'chords'` (the law above), `'melody'`, or `'auto'` (the
    default). Anything else is refused and the mode kept. Runtime like `jam`;
    `getResolved().jamListen` reports it for the page to persist beside jam.
    - `'melody'` harmonises a single line (`harmoniseMelody` in
      chord-follow.js) at each barline, over the window: each pitch class is
      weighted by how long it SOUNDED inside it (note-on to note-off, or to
      the barline if held), x1.5 for a note starting on beat 1 or 3, x1.5 for
      the note held at the barline. Notes shorter than 0.3 beat (about a
      semiquaver) are passing notes and ignored unless nothing else was
      played; notes off the mode are colour, not evidence. Each degree of
      the mode scores the weighted share its triad contains (root x1.15, the
      seventh x0.4), +0.2 HYSTERESIS for the chord sounding now and +0.05 for
      the chord the loop would play next; the best wins. So a run over a long
      tonic stays on I, and a line outlining ii then V moves the band to ii
      then V at the barlines. `name` is the harmonised chord (its seventh
      named when the seventh was in the evidence).
    - `'auto'` decides from what sounded over the window (`lineTexture`):
      melody when the time two or more notes sound together is at most a
      quarter of the time anything sounds (a 60 ms legato overlap is one
      line; a pedal, one note sounding through 75% of the window under at
      least two others, is left out, so a line over a drone is a melody and
      the drone strong evidence for its chord), else chords. It changes its
      mind only after `JAM.FLIP_BARS` (2) bars in a row of the other texture,
      so it never flaps bar by bar.
    - `jamBend(semitones)`: stored, clamped to ±24, no audio effect. In
      melody listening a held note bent at least half a semitone for at
      least `JAM.BEND_HOLD_BEATS` (1) beat is heard at the nearest semitone;
      a quicker bend changes nothing.
  - **Breath** — `jamBreath(value01, time?)`: breath/expression 0..1 from the
    page (CC2, CC11, CC7 or channel pressure), clamped. While breath has
    arrived within `JAM.BREATH_BARS` (2), the dynamics target is
    `(breath - 0.5) * 0.5` plus the density term, where `breath` is the
    time-weighted level over the dynamics window, and velocity is NOT read (a
    wind controller's velocity may be fixed). Same ±0.25 bound and 0.08 a
    bar easing. With no breath a fixed velocity still lets density move the
    lift.
  - **Follow my tempo** — `setJamTempo(on)` / `getJamTempo()`: boolean, off
    by default, runtime like `jam`; `getResolved().jamTempo` reports it for
    the page to persist beside jam. With Jam on and this on, every player
    onset (kit hits too; a twin from a second MIDI port is one onset) feeds
    the tempo follower (`src/scripts/jam-tempo.js`, see
    `docs/jam-follow-notes.md`), which is read once at each barline. A
    proposal it makes with confidence (>= 0.5) is queued, capped at 3 % of
    the engine's own bpm, and landed at the NEXT barline through
    `setParams({ bpm })`, the Tempo dial's own path, so it lands on the grid:
    the bar count and the barline spacing run on unbroken and the scheduler
    carries the new tempo from there. The barline it lands on emits `'jam'`
    with `bpm` and `tempoConfidence` added. A silent player moves nothing.
    The follower is forgotten and re-seeded at the engine's bpm by `stop()`,
    `start()`, `rebuildContext()`, `setJam()` either way and any toggle of
    `setJamTempo`, and a hand on the Tempo dial (any `setParams` carrying
    `bpm`) re-seeds it at the new value, so the player's own setting is kept
    until their playing says otherwise. Off, the follower is not fed and the
    bpm never moves.
    The beat's PHASE follows too (2026-12-18): at each barline the follower's
    `phaseOffsetSec` (where the player sits against the band's quaver grid,
    positive behind), read with confidence >= 0.5 and at least
    `JAM.PHASE_DEADBAND` (4 ms), makes the bar starting there end up to
    `JAM.PHASE_STEP` (20 ms) later or earlier (`tick()` adds it to the bar's
    last pulse), so the band leans toward the player a little each bar, a
    beat stretched by milliseconds, never a jump. The reading lags a shift
    (its window holds bars played before it), so it under-corrects rather
    than overshooting. Off, or without a clear beat, the grid never moves.
  - **Follow my key** — `setJamKey(on)` / `getJamKey()`: boolean, off by
    default, runtime; `getResolved().jamKey` reports it. With Jam on and this
    on, each finished pitched note (kit hits are not fed; a two-port twin is
    one note) feeds the key follower (`src/scripts/jam-key.js`) at its
    release with its length in beats and whether it was struck within a
    semiquaver of beat 1 or the bar's middle pulse; a note still held at a
    barline is fed there with its length so far, and not again. The follower
    is read once per barline; its hysteresis lives in the module (four
    sounding bars at least 6 % outside the key, held two barlines, a
    candidate that fits 95 %). The tonic is heard from the tonic TRIAD's
    held weight (tonic fully, third and fifth half each), so an F major line
    resting on C reads as F major, not C mixolydian; two equal readings go to
    the plainer key, fewer accidentals against major or minor on its tonic
    (C D Eb F G Bb is C aeolian, not C dorian). A change it proposes is queued and applied at
    the next SECTION boundary (the start of a block in a block structure, the
    A/B turn in build; the next barline in drone and waves, which have no
    sections) through `setParams({ root, mode })`, the user's own key change,
    landed at the start of that bar before it snapshots its key, so the old
    pad is released there (v0.0.306; over PAD_RELEASE, 3 s, since v0.0.316) and nothing
    re-pitches mid-note. That barline emits `'jam'` with `key` (a note name)
    and `mode` added. Jam or the toggle turned off while a change is queued
    drops it and re-seeds the follower at the band's key. Reset like the
    tempo follower (stop, start, rebuildContext, setJam, the toggle), and a
    hand on the key or scale (`setParams` carrying `root` or `mode`)
    re-seeds it there. Off, it is not fed and the key never moves.
  - Off (the default), and on with nothing played, the engine is unchanged
    to the byte (the note log is only kept while Jam is on): `jamLift` is exactly 0 so the sum is never taken, and no
    randomness is drawn differently. `audio-reference` is unmoved.
  - **The page**: Create → Musical typing → Jam, off by default, disabled while
    Keys is off (Keys off turns it off). Its status line (`#jam-status`,
    role=status) goes "Play a chord", "You: F minor 7", "The band is on F
    minor 7", "Back to the band's own chords". A "more" under it holds Listens
    for, Follow my tempo, Follow my key and Match how busily I play, each kept
    between visits.
- Pad breathing: swell phase locks to bar phase (existing sin contour keyed to
  bar clock — already bar-phased; expose padBreath 0-1 depth param). padBreath
  is NOT rangeable: it is the depth of a swell the pad already makes every
  bar, so the swell is the movement, and a depth that wandered would blur the
  bar it marks. The pad editor's Breath dial says so under the dials on a
  sideways drag (until 2026-10-23 it drew a span and handed the engine its
  middle — page-boot's range sweep found it).
- Modes add: ionian, mixolydian, phrygian (scale tables + chord naming).
- Percussion lanes become DYNAMIC: sequencer.steps keyed by lane id (built-ins
  'high','mid','low' preserved; user lanes append, each with a voice-kind map
  and display name; cap 8 lanes). perKind keys follow lane ids.

## Track-registry API (window 2 refactor target)
engine.getTracks() → ordered [{id, label, builtin, colourToken}]; addTrack(
{id, label, family: 'melodic'|'percussive', voiceSet}) / removeTrack(id) for
user tracks (cap 12 total); ALL fixed six-key structures (TRACK_MIX, staging
order, auto-activation ladder, stats, params.tracks) become registry-driven;
events carry track ids as now; UI/visualiser/blocks build lanes from
getTracks(). Built-ins undeletable; user tracks persist in params.

---

# v22 — track registry (shipped half) vs pending half

SHIPPED (v0.0.24): internal TRACK_REGISTRY as single source of truth; all six
fixed tables derived with pinned identity proofs; getTracks() public view in
DISPLAY order (pad, arp, melody, bass, texture, percussion — user rule) with
displayOrder distinct from engine/staging order (byte-identity preserved);
page/visualiser/scope consume getTracks() with hardcoded fallbacks.
PENDING (window 3): addTrack/removeTrack for user tracks (cap 12), user
instrument manifests (JSON dial spec), persistence of user tracks in params.

---

# v23 — user tracks (window-3 build spec; supersedes v22's PENDING note)

## v0.0.262 — the texture's OPT-IN step grid

`OPT_GRID_TRACKS = ['texture']`. Texture is NOT in `SEQUENCED_TRACKS` and never
joins it: that list's order is the Markov pass's draw order, and moving it would
move the rng stream of every piece ever written. Instead the grid is SPARSE:

- Absent (every default, every stored piece): `tracks.texture` has no
  `sequencers` key and the texture drifts exactly as before — the same draws in
  the same order (tests/texture-grid-smoke.mjs pins the note stream of fixed
  seeds to digests frozen from v0.0.259; audio-reference unmoved).
- Present: the sanitiser builds it like any melodic track's list (`sequencers`,
  the `sequencer` alias, `stepBeats`, `sequencerAdvance`). Sending either field
  creates it; `sequencers: null` (or `sequencer: null`) takes it away; a key
  left out keeps what is stored. The page states null on every full push, as it
  does the motif rule, so a preset without one never inherits the last piece's.
- Under `auto` a stored grid is inert, as melody's is. Under `manual` the grid
  IS the texture: each step that fires plays its pinned `midi` verbatim, or the
  chord tone under it (root/third/fifth in turn) folded into the texture's
  67-108 band; `source: 'step'`; no drift note in between. A hand-written grid
  enters at once (`hand`), like any other.
- It advances (chain or weights) AFTER the sequenced set, only while present,
  so a gridless piece walks the same list it always walked.

## The frozen floor (THE decision — read this before anything below)

Every derived table (TRACK_ORDER, SEQUENCED_TRACKS, TUNED_TRACKS, TRACK_MIX,
AUTO_THRESHOLDS, MAX_STAGE_INDEX, TRACK_VIEWS) is a module-level constant,
frozen at import, built from the six built-ins. Runtime mutation cannot reach
them and MUST NOT try. So the registry splits in two:

- FLOOR (module scope, unchanged forever): the six built-ins and every table
  above. Frozen, six entries, byte-identity-pinned by the v22 proofs. Nothing
  in this window edits a line of it.
- LAYER (instance scope, inside `createEngine`): `userTracks[]` plus derived
  ACCESSORS over floor+user — `trackOrder()`, `sequencedTracks()`,
  `tunedTracks()`, `tunedSet()`, `trackMix(id)`, `autoThreshold(id)`,
  `stageIndexOf(id)`, `stageBars()`, `trackViews()`. Every engine-internal
  loop `for (const name of TRACK_ORDER)` becomes `for (const name of
  trackOrder())`; `const STAGE_BARS = MAX_STAGE_INDEX` becomes `stageBars()`
  (it is captured at closure build today and would freeze a stale value).
- IDENTITY SHORTCUT (load-bearing, not an optimisation): with zero user
  tracks every accessor returns THE SAME FROZEN OBJECT the module built —
  `trackOrder() === TRACK_ORDER`, `trackViews() === TRACK_VIEWS`. No copy, no
  allocation, no re-sort. `engine.getTracks() === getTracks()` therefore still
  holds, and the existing handle test keeps passing unchanged.
- Consumers: the MODULE export `getTracks()` stays built-ins-only forever —
  it is what `index.astro` imports at BUILD time for the SSR track rows, and a
  server render cannot know a user's tracks. `engine.getTracks()` (instance)
  is floor+user, in display order: built-ins in their fixed display order
  first, user tracks after, in creation order. The page, visualiser and scope
  all already read the instance handle; they need no new API, only the
  understanding that the list length is no longer 6.
- Module-level exported helpers that read a floor table gain an optional
  trailing argument and default it to the floor: `autoActiveTracks(intensity,
  complexity, tracks = TRACK_ORDER)`, `stageIndexOf(name, tracks =
  TRACK_REGISTRY)`. Existing call sites and tests are untouched.
- ORDER RULE: user tracks append after every built-in in engine order, in
  sequenced order, in staging and in the auto ladder. The first six draws of
  every per-track rng pass are therefore the built-ins' own draws, in the
  order they have always been.
- BYTE-IDENTITY IS CONDITIONAL, and stated plainly: zero user tracks ⇒ the
  note stream is bit-identical to v0.0.24 under the same seeded `options.rng`.
  One user track legitimately changes the stream (it draws). That is not a
  regression and no test may assert otherwise.

## addTrack

`engine.addTrack({ id, label, family, voiceSet, colourToken? })` → the frozen
public view of the new track (`{id, label, builtin: false, colourToken,
family}` — the same five fields, no sixth; the v22 key-set pin stands).

- `id`: `/^[a-z][a-z0-9-]{1,23}$/` — 2-24 chars, lowercase ASCII, digits and
  hyphen, must start with a letter. `#` is banned explicitly because frozen
  plan keys are `${track}#${lane}`; whitespace, dots and uppercase are banned
  because the id is a params key, a CSS-var suffix and a share-link token.
- Reserved ids (rejected as `reserved-id`): the six built-ins, plus `master`,
  `global`, `all`, `none`, `off`, `auto`, `on` — the last three collide with
  TRACK_STATES in every select the UI builds.
- Collision with an existing user track: `duplicate-id`. Case is not folded —
  the grammar forbids uppercase, so there is nothing to fold.
- `label`: non-empty string after trim, ≤ 24 chars; trimmed before storage.
- `family`: `'melodic' | 'percussive'` exactly.
- `voiceSet`: a key of the voice library — `'pad'|'bass'|'melody'|'texture'|
  'arp'|'percussion'`. A `'percussive'` family REQUIRES `voiceSet:
  'percussion'`; any other pairing is `bad-voice-set`. The track's voice bank
  is `VOICES[voiceSet]`, its default voice `DEFAULT_TRACK_VOICES[voiceSet]`,
  and `voiceFor()` falls back through `FALLBACK_VOICES[voiceSet]` exactly as a
  built-in does. No new voice code ships for a user track (v10 boundary).
- `colourToken`: optional; must match `/^--[a-z][a-z0-9-]{1,31}$/`. Absent ⇒
  the engine assigns `--track-user-N`, N = 1-6 by creation ordinal.
- Cap: 12 tracks total, so 6 user tracks. Exceeding ⇒ `cap`.
- THROWS, never returns false. `TypeError` for a malformed shape or grammar,
  `RangeError` for the cap; every thrown error carries `err.code` from
  `'bad-id'|'reserved-id'|'duplicate-id'|'bad-label'|'bad-family'|
  'bad-voice-set'|'bad-colour-token'|'cap'`. Rationale: a false is
  indistinguishable between "your id is bad" and "you are full", and the
  sanitiser-tolerance convention exists for `setParams` (untrusted stored
  data), not for a UI-driven API call.
- `engine.canAddTrack(spec)` → `null` when addTrack would succeed, else the
  same code string. Non-throwing, allocates nothing, is the probe the Add
  Track button enables/disables from. Same idiom as every other engineCaps
  probe.
- Effects, in order: validate → append to `params.userTracks` → rebuild the
  instance accessors → `ensureTrackChain(id)` (build the input/tone/dry/sends/
  analyser chain if `graph` exists) → seed `params.tracks[id]` from the
  defaults below. `ensureTrackChain` DRAWS NO RANDOMNESS — the reverb IR is
  the only rng in `buildGraph` and it is not rebuilt.
- Adding mid-playback is legal. The new track sounds from the NEXT bar (it has
  no plan for the bar already realised) and is subject to `stageIndexOf`.

## removeTrack

`engine.removeTrack(id)` → `true` removed, `false` unknown id (idempotent —
calling twice is not an error). Throws `Error` with `code: 'builtin'` for any
of the six: deleting a built-in is a programming fault, not a user outcome.

- Params: `params.userTracks` entry and `params.tracks[id]` are both deleted
  synchronously. `getParams()` stops reporting the track on the same tick.
- Scheduling: no new note is scheduled for the track from the moment of the
  call. Plans already realised for the current bar are discarded, frozen plans
  under `${id}` and `${id}#*` are cleared.
- Voice teardown: in-flight notes RING OUT. The track's chain is disconnected
  only after `max(entry.until)` over its live notes has passed (the existing
  `pruneLiveNotes` bookkeeping already knows this), then input/tone/dry/sends/
  analyser are disconnected and dropped. Stopped engine ⇒ teardown is
  immediate. No fade is applied: cutting a ringing note is the click the
  50 ms-fade rule exists to prevent.
- `getAnalysers()` drops the key at once (the analyser node may outlive it by
  a tail; nothing may hold it).
- Staging reindex: user stage indices are `MAX_STAGE_INDEX + 1 + ordinal`,
  compacted on removal so the remaining user tracks stay contiguous.
  `stageBars()` shrinks with them. A RUN IN PROGRESS is not re-staged
  retroactively — a track already sounding keeps sounding; the reindex only
  decides who may enter on a future bar.
- Auto ladder thresholds recompute the same way (see § getStats + ladder).

## params.userTracks (persistence)

Identity lives in its OWN ordered array, NOT inside `params.tracks`:

```
params.userTracks = [{ id, label, family, voiceSet, colourToken, manifest? }]
```

- Order = creation order = append order everywhere (engine order, sequenced
  order, staging, ladder). Cap 6; entries past the cap are dropped from the
  TAIL.
- `params.tracks[id]` is an ordinary track entry, built by the same
  `defaultTracks()`/`sanitiseTracks()` code paths as a built-in: state, voice,
  level, randomness, driftRate, swing, density, hold, mono, glide, pan, timing,
  dynamics, octaveWander, voiceWander, macroPatch (v0.0.275, D8); plus
  `dissonance` when melodic (melodic ⇒ tuned), plus `lanes` when percussive,
  plus `sequencers`/`sequencer` — EVERY user track is sequenced (see below).
- Defaults for a freshly added track: `state: 'on'` (the user just made it —
  it should sound), `voice: DEFAULT_TRACK_VOICES[voiceSet]`, level 0.8,
  randomness {0.35, 0.65}, driftRate 1, swing null, density null, hold false,
  mono false, glide 0, the five randomness dials at 0 and every one patched
  to the Randomness macro (`macroPatch` lists all five — no explicit voice
  wander: the pad/texture 0.15 is a built-in-specific ruling), dissonance the
  standard default.
- SANITISER ORDER: `sanitiseUserTracks(value, base)` runs FIRST and its result
  defines the id set `sanitiseTracks` then iterates (built-ins first, user
  tracks in stored order). `params.userTracks` is AUTHORITATIVE on setParams —
  addTrack/removeTrack are sugar that write it. That is what lets loading a
  preset recreate tracks with no extra API call.
- Unknown ids: a `params.tracks` key that is neither a built-in nor a
  surviving `userTracks` id is DROPPED SILENTLY, exactly as today. A
  `userTracks` entry that fails validation is dropped whole (its `tracks`
  entry then orphans and drops with it) — never coerced, never renamed.
- Compat: absent `userTracks` ⇒ zero user tracks ⇒ params byte-identical to
  v0.0.24. Every stored preset, share link and `ambi4:`-namespaced settings
  blob written before this window loads unchanged. A user track added and
  later removed leaves nothing behind.
- `getParams()` returns `userTracks` in its copy; `copyParams` deep-copies it.

## Share semantics (v10 code-never-travels)

- A manifest is JSON DATA — dial ranges, labels, a voiceSet name. It is not a
  function body, carries no source string and no URL. It therefore TRAVELS in
  a saved preset and in a `#p=` share link, like every other param. The v10
  boundary is unmoved: user CODE (`ambi4:code:<seam>` voice bodies) never
  travels and is never referenced by id from a manifest.
- The sanitiser strips any key not in the schema below on the way in. A
  manifest field that looks like code (a string containing `function`, `=>`,
  `import`, or any `javascript:`/`data:` URL) is grounds to reject the whole
  manifest, not to clean it.
- Receiving device, track it has never seen: RECOMMENDED DEFAULT is GENERIC
  SYNTHESIS WITH A NOTICE — create the track, sound it through the built-in
  `voiceSet` the manifest names (always present), apply every dial the local
  PATCH_SCHEMA knows, drop dials it doesn't, and surface one line under the
  share note: "Added N custom tracks — their custom voice code isn't included
  in shared links." Rationale: dropping the track silently orphans its mix
  levels and sequencer grids and the arrangement arrives wrong; refusing loses
  the whole preset over one track.
  THIS IS A USER DECISION — recorded here as a recommendation, not a ruling.
  The alternatives, if the owner picks differently: drop-with-notice (safest
  sonically, loses arrangement) or refuse (never silently wrong, worst UX).
- Size: a manifest is ~200-600 bytes per track; six of them stay well inside
  the few-KB share-link budget the fragment already carries losslessly.

## User instrument manifest (JSON schema)

```
{
  schema: 'ambi4.instrument/1',
  id, label,
  kind: 'melodic' | 'percussive',
  voiceSet: 'pad'|'bass'|'melody'|'texture'|'arp'|'percussion',
  voice: <a voice id within that set>,
  colourToken?: '--track-…',
  dials: [{
    section: 'source'|'filter'|'adsr'|'sends',
    field:   <a PATCH_SCHEMA field name in that section>,
    label:   <≤ 20 chars>,
    min, max, default,                       // finite; min < max; min ≤ default ≤ max
    curve?: 'linear'|'log',                  // default 'linear'
    unit?:  ''|'%'|'Hz'|'s'|'st'|'ct'|'oct'|'dB'|'x',
    rangeable?: boolean                      // default true; false pins it single-valued
  }]
}
```

- `id`/`label`/`kind`/`voiceSet` mirror addTrack's rules and must agree with
  the track they belong to; disagreement rejects the manifest.
- `dials` cap 24. A dial naming a field PATCH_SCHEMA does not know is DROPPED
  (never rendered): a control the engine will silently drop is worse than no
  control — the standing v21 gate rule. A dial whose min/max fall outside the
  schema's own range for that field is clamped to the schema range, not
  rejected.
- Duplicate `field` within a section: last wins, earlier dropped.
- MAPPING onto the page dial-builder: the manifest compiles to exactly what
  `VOICES[track][voiceId]` already publishes, so the builder needs no new
  branch —
  - `controls` ← `{ source: [fields…], filter: [fields…], adsr: true|[…],
    sends: true|[…] }`, each section's array being the manifest's fields for
    it; a section with no dials becomes `false` and vanishes from the editor.
  - `defaults` ← a patch object of each dial's `default`, merged over the
    named voice's own defaults.
  - the per-field min/max/unit/curve table feeds the same spec shape the v19
    sculpting groups already use (`{field, min, max, fallback, unit}`), so
    read-outs carry units and double-click-to-default works untouched.
  - `engineType` ← the named voice's own `engineType`; the "custom [engine]"
    selector-honesty rule (v17) applies unchanged.
- On the Recipe sheet each manifest dial is a line that leads to the same dial
  in the track's voice editor (27.0 beta 5).
- A manifest is OPTIONAL. A user track without one is a perfectly good track:
  it gets its voiceSet's stock editor.

## Percussion lanes

- A user percussive track gets its OWN lane set: `params.tracks[id].lanes`,
  defaulting to a copy of the three built-in lanes (low/mid/high, kinds to
  match). Lanes are already per-track in the params shape; nothing is shared
  with the built-in kit.
- The three built-in lane IDS are undeletable inside EVERY percussive track —
  they are the kinds the drum voices actually synthesise, and every legacy
  `steps: {low, mid, high}` grid and stored `perKind` patch is keyed by them.
  User lanes append per track, cap 8 lanes PER TRACK.
- Caps compose multiplicatively and that is accepted: 12 tracks × 8 lanes is
  the paper worst case (7 percussive tracks = 56 lanes). Lanes cost nothing
  until they fire; the v9 power governor's polyphony cap is global and
  unchanged, and it is the only backstop needed.
- A user MELODIC track has no lanes: one step grid, like melody/bass/arp.
- EVERY user track is sequenced (appended to `sequencedTracks()` after
  `percussion`). A user track has no bespoke generative pass — there is no
  motif engine, bass groove or chord wash written for it — so its material
  comes from its step grid (manual, or the Markov auto mode every sequenced
  track already has) with pitch from the current chord when melodic.

## getStats, ladder, mix defaults

- `getStats().perTrack` is keyed by `trackOrder()`: six keys in the same order
  with zero user tracks, +1 key per user track after them. `nodesEstimate`
  counts `NODES_PER_TRACK` for each. `getResolved().tracks`,
  `getResolved().patches` and `getAnalysers()` gain their keys the same way.
- Auto ladder: user thresholds are `0.6 + 0.05 × (ordinal + 1)` → 0.65, 0.70,
  0.75, 0.80, 0.85, 0.90. Rising and above percussion's 0.6, so the active set
  stays a PREFIX of `trackOrder()` — the property the v22 ladder proof asserts,
  now asserted over the instance list too.
- Default mix (the decorative tier, deliberately not the pad/bass tier):
  - melodic: `{ level: 0.2, dry: 0.7, reverb: 0.45, delay: 0.25, tone: 6500 }`
  - percussive: `{ level: 0.24, dry: 0.85, reverb: 0.3, delay: 0.12, tone: 9000 }`
- No auto-scaling of built-in levels when user tracks arrive: a built-in's
  gain must not depend on how many tracks the user made. Twelve tracks at full
  tilt lean on the master's 0.7 headroom and the glue compressor, which is
  what they are for.

## Consumer contract beyond the fixed six

- Colour: a user track publishes `colourToken: '--track-user-N'` (N = 1-6).
  The theme MUST define those six vars — hues spaced away from the built-in
  six. Where a var is missing, the existing fallbacks already cover it:
  `scope.js` hashes list position to a hue, `visualiser.js` `laneAccentFor`
  parses with a computed fallback. Nothing throws on an undefined var today
  and nothing may start to.
- The public view keeps EXACTLY its five keys (id, label, builtin,
  colourToken, family). No sixth field, no literal colour — the v22 key-set
  pin is a contract, and a literal colour would bypass theming.
- Hardcoded fallback tables stay SIX FOREVER: `FALLBACK_TRACKS`
  (index.astro), `MULTISCOPE_ALL_TRACKS` (scope.js), the visualiser's own
  fallback. They are the branch an engine bundle WITHOUT `getTracks()` boots
  on; an engine with `addTrack` necessarily has `getTracks()`, so that branch
  can never meet a seventh track. Corollary for the boot gate: the 1:1
  fallback-vs-registry assertion must compare against the MODULE `getTracks()`
  (built-ins), not the live instance list, or adding a track in the harness
  fails a test about something else.
- SSR: `index.astro` renders six rows at build time from the module export;
  user rows are appended CLIENT-side after the engine boots, into a container
  BELOW the built-in six, so no existing control moves (v18 hardware-panel
  rule — an insertion below is not a layout shift of anything above).
- `scope.attachMultiScope` reads the registry once at attach. A track added
  after attach is not traced until re-attach; the legend must not grow
  silently. Re-attach on registry change is the page's call to make.

## Test plan

Engine (`tests/engine-smoke.mjs`), named:

- `identity: zero user tracks returns the module's own frozen lists` —
  `trackOrder() === TRACK_ORDER`, `trackViews() === TRACK_VIEWS`, object
  identity not deep equality.
- `identity: the v22 proofs still pass with the accessors in place` — the six
  existing proofs run unedited. A failure here is a behaviour change.
- `byte-identity: the same seed produces the same note stream with no user
  tracks` — two runs under a fixed `options.rng`, note streams deepEqual, one
  of them on an engine that has had a track added AND removed.
- `addTrack: the id grammar accepts and rejects exactly what it says` — table
  test over good/bad ids, asserting `err.code`.
- `addTrack: built-in and reserved ids are refused` / `addTrack: duplicate id
  is refused` / `addTrack: family and voiceSet must agree`.
- `addTrack: the twelfth track is the last one` — cap, `RangeError`, code
  `'cap'`.
- `addTrack: canAddTrack returns the code addTrack would throw` — same spec
  through both paths, no throw from the probe.
- `addTrack: the new track appears in getTracks(), getParams().tracks,
  getStats().perTrack, getResolved() and getAnalysers()` — one test, five
  surfaces, order asserted.
- `addTrack: a track added mid-playback sounds from the next bar and draws no
  rng at chain build`.
- `removeTrack: built-ins throw, unknown ids return false twice`.
- `removeTrack: in-flight notes ring out and the chain is dropped after them`.
- `removeTrack: staging and the ladder compact` — indices contiguous,
  `stageBars()` shrinks, active set stays a prefix.
- `params: userTracks round-trips through setParams/getParams` including an
  over-cap array (tail dropped) and a malformed entry (dropped whole).
- `params: an orphan tracks entry is dropped and a pre-v23 blob is unchanged`.
- `manifest: dials naming unknown fields are dropped, out-of-range min/max are
  clamped, a code-shaped string rejects the manifest`.
- `manifest: compiles to a controls/defaults pair the voice-editor shape
  accepts`.
- `lanes: a user percussive track gets its own three lanes; built-in lane ids
  are undeletable in it; the eighth lane is the last`.
- `ladder: user thresholds rise above percussion and keep the set a prefix`.

Page (`tests/page-boot.mjs`), named:

- `v23 user tracks — probe-gated` — the Add Track control renders ONLY where
  `engine.canAddTrack` is a function; absent engine support ⇒ absent control
  (present-but-does-nothing is the bug).
- `v23 fallback table is still the built-in six` — `FALLBACK_TRACKS` matched
  1:1 against the MODULE registry, user tracks excluded from the comparison.
- `v23 a user track row appends below the built-in six` — nothing above it
  moves (v18).

Standing discipline: with zero user tracks EVERY built-in behaviour is
byte-identical. Any test that has to be "updated" to accommodate this window
is a defect report, not a test edit.

## Staged delivery (4 commits, each safe as the last landed)

1. `floor/layer split` — accessors replace the direct table reads inside
   `createEngine`, `STAGE_BARS` becomes `stageBars()`, module helpers gain
   their defaulted trailing argument. Zero user tracks exist, zero public API
   changes, the identity + byte-identity tests are the whole gate. Landing
   alone changes nothing observable.
2. `params.userTracks` — schema, sanitiser ordering, defaults, persistence,
   share round-trip, `ensureTrackChain`/teardown, staging + ladder + mix +
   stats over N tracks. A hand-written params blob can now create a track, so
   the entire runtime is exercised head-lessly with no UI at all.
3. `addTrack / removeTrack / canAddTrack` — the API over commit 2's machinery,
   plus mid-playback add and ring-out removal. Still no UI: the console and
   the smoke tests are the users.
4. `manifests + UI` — manifest schema and sanitiser, the controls/defaults
   compile, the Add Track surface, `--track-user-N` theme vars, the
   shared-preset notice. The only commit that can move a pixel.

Out of window: live MIDI/QWERTY capture, audio-in tracks, per-user-track
generative passes, and any code seam for a user voice body (v10 stands).

## v23 cross-reference (chair)
The window-3 build MUST clear the seven hard blockers in
the window-3 add-track pre-mortem (frozen tables vs instance layer;
one-shot graph build; voiceFor unknown-id throw; unguarded page listeners on
build-time rows; sanitiser dropping unknown track/patch keys; no generator for
user tracks — resolved by v23's every-user-track-is-sequenced rule; getStats
deref). New tests over repaired tests: the suite has 7-track fixtures but zero
runtime-add coverage.

---

# v24 — bass craft pass (the second failed verdict)

> *History, not the current contract: a dated record; where it names `vary.timing` or the Randomise row, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" says what a track stores now (`tracks[t].timing`, the Timing dial).*

The v14 groove rework (anchor pulse + syncopation cells + per-section
development) answered the FIRST verdict, "it's a rhythm instrument, not a
low-pitch random". It failed the second: "still definitely the weakest link".
This pass is diagnosis-led and touches feel only — the v8 harmonic contract
(root on every felt pulse, fifth/octave off the pulse only, approach notes only
into a change) is unchanged and still property-tested.

## What was actually wrong (evidence, not theory)

1. **The groove was re-rolled every bar under three of the five structure
   presets.** `ensureBassGroove` keyed its cache on `round3(sectionIntensity())`,
   and `waves` (a cosine) and `build` (a ramp) hand out a fresh intensity for
   EVERY bar. The v14 groove therefore never engaged at all under either — the
   line really was a per-bar random walk, exactly as the first verdict said.
2. **Timing was generic per-note humanisation.** `timingNudge('bass')` drew an
   independent ±25 ms either side of the grid for every note. Scatter either
   side of the beat reads as unsteady; a bassist picks one relationship to the
   beat and keeps it.
3. **Note length was per ROLE, not per STEP.** The gate table had three entries
   (anchor/pulse/offbeat), so every pulse in a bar was one length. On the shipped
   mono bass a note that reaches the next onset is SLURRED into it and anything
   shorter is re-struck and cancelled at that onset (`releaseMono` →
   `cancel(at)`, a 50 ms fade from the new note's onset; since 2026-12-18 a 0.5 s
   crossfade, MONO_HANDOVER_FADE) — so a bar whose steps
   share one gate has exactly one articulation, whatever that gate is.
4. **The 0.1 s duration floor swamped the gate.** `Math.max(0.1, span * gate)`
   is longer than a clipped sixteenth at anything above a slow tempo, so every
   short note in the line rendered at exactly 100 ms regardless of its gate.
5. **Ghosts were not quiet.** 0.42 against a 0.74 pulse is ~5 dB — a slightly
   soft note. The anchor accent was 0.85 against 0.74, about 1 dB: inaudible.
6. **No fills.** `bassGrooveOp` had ghost/push/simplify/double, all micro. A line
   that never turns around is a loop.
7. **The octave pop could leave the bass register.** `root + 12` off a high chord
   root lands in the tune's octave (MIDI 64 was observed).
8. **With no kit playing, every non-anchor pulse was an independent coin flip.**
   The kick-lock path gave the line a spine; the drummerless path gave it a
   density.

## The contract as it now stands

- **Groove identity** = feel (staccato/held/mixed) + articulation cycle +
  anchor grid + pocket + syncopation cells. Stated once per section-energy BAND
  and developed, never re-rolled per bar. The cache key bands section intensity
  to the nearest quarter; the four-/eight-bar development count belongs to the
  SECTION label, so a swell that restates the groove does not restart it.
- **Pocket**: ONE lay-back constant, in seconds, shared by every bass note of
  the section (`bassPocketSeconds`, exported). Never early. Scaled by the
  track's `vary.timing`, so `vary.timing 0` still means machine-tight and the
  shipped default sits a few ms behind. The bass takes NO per-note timing
  humanisation — that is the whole point. (v0.0.292) A Timing spread set by
  hand and changed mid-section RESCALES the line's pocket from its next note,
  keeping the section's own draw (a pocket from nothing is drawn fresh); before
  that the new width waited for the next section or Play. On Auto (patched to
  Randomness) the pocket still re-draws only with the groove, since Randomness
  may walk every bar and a pocket that followed it would be jitter.
- **Articulation**: `BASS_ARTICULATIONS` multiplier cycles (even / longShort /
  shortLong / holdOne) applied across the pulse spine at build time, clamped to
  0.12–1. Which notes ring into the next and which stop short is part of the
  line's identity and is identical every bar the groove is stated. The bar's
  last note commits: a `held` groove rings across the barline (gate 1, handed
  over by the mono glide), anything else lifts (gate ≤ 0.45).
- **Duration floor**: `min(0.06 s, span * 0.6)`, so the gate renders and a short
  slot is never stretched past itself.
- **Velocities**: accent 0.92, pulse 0.68, off-pulse 0.58, ghost 0.25, fill 0.74.
  `BASS_GHOST_CEILING` (0.34) is the exported bound a ghost must still be under
  after velocity jitter and the engine's clamp.
- **Fills**: op `fill`, only on the last bar of an eight-bar count (so never in
  the opening bars of a section), probability scaled by section intensity, never
  said twice running, and off at randomness 0. A fill CLEARS the bar's tail and
  lays a 2–3 note run off the pulse into the next bar; every felt pulse survives
  it, still voicing the root, and the run's last note is what the approach logic
  re-pitches towards the chord ahead.
- **Register**: `BASS_RANGE` = MIDI 28–55 (E1–G3), and every generated bass
  note is inside it (open question 54). The chord root (octave 2) is FOLDED into
  the range by octaves — until this change it was placed unfolded, so a high
  degree in a high key (B's V, F#3, plus its fifth) reached past G3: 501 of
  7,819 bass notes across the stock genres × 12 roots. The fifth (the mode's,
  else the chord's own, else the octave) is taken an octave down — the same
  pitch class, below the root — when it would pass G3. The octave tone pops up
  if it fits, drops an octave if not, and stays on the root if neither does.
  The approach note, the silence-floor cover, the owed root and the closing
  root read the same folded root. A grid note with a pinned pitch is never
  moved. Gated by `tests/bass-range-smoke.mjs` (every genre × 12 roots).
- **Internal pulse**: with no kit to lock to, the groove draws a stride through
  the bar's felt pulses and treats it exactly as it treats a kick — chance 1 on
  the grid, a (thinner) density draw off it. One code path, drums or not.

## Known ceiling, NOT fixed here (owner: engine-voices.js)

True staccato is not reachable from the engine. The bass voices' envelopes are
`sub` attack 0.12 s / release 0.75 s, `round` 0.05/0.55, `breath` 0.18/0.9, and
`bassSub` computes `hold = max(0.1, dur - attack)`, so the shortest note any of
them can sound is roughly one second of envelope. Note length therefore reads as
slur-vs-re-strike and as where a phrase's tail decay begins, not as silence
between notes. Shortening the patch ADSR per note would work but changes the
filter path (`mainFilter` switches from note-tracking to the patch cutoff and
adds a trim node), which is a timbre and node-count change outside this pass.

---

# v25 addendum — genre system (data schema; engine/UI consumption follows)

src/data/genres/[slug].json, one file per genre:
{ slug, name, cluster, oneLiner,
  essence: {  // generative RULES, the preferred path
    bpm: [lo, hi], swing: [lo, hi], timeSignatures: [...weights],
    modes: [...weights], chordLanguage: { progressionGrammar: [...seed
    progressions: a degree string (weight 1) or { value, weight }],
    substitutionRules: [...], extensionBias,
    harmonicRhythm: [...], modeNumerals?: { mode: { numeral: numeral } },
    chordsAs?: 'scale' | 'written' ("Chords as written", below),
    changes?: a song form ("Chords from a song form", below), hookRule? },
    grooveGrammar: { anchorPatterns: [...], syncopationCells: [...],
    articulation: [...], pocketMs: [lo, hi] },
    instrumentation: { perTrack: { state, voice, level, randomness,
    densityScale? } },
    energyArc: structure preset bias, dissonanceRange, densityBias,
    process?: { arpPhase?, arpAdditive?: { every, mode } } },
  fallbackLists: { grooves: [...], motifs: [...] } | null
    // only when essence alone cannot stay recognisable
}
Rules: every value must survive the engine sanitiser when compiled to params;
bass state per genre (Ambient ships bass off — user ruling); recognisable-to-
experts is the bar. A music-director review precedes merge.

Rebuild gaps (v0.0.317): every field above that changes the sound has a Rules
panel control (src/scripts/genre-fields.js PANEL_FIELDS; the gate is
tests/genre-rebuild-coverage.mjs, over EVERY genre): a Line-up row's Share
dial is `perTrack.*.densityScale` (arp, melody, texture — the tracks the
compiler reads one for), its Voices are `perTrack.*.voice` and, where a track
may play more than one, `perTrack.*.voiceRule` (each voice's weight, and whether
it is drawn each piece, section or bar), the Line-up's "more" holds `fallbackLists.motifs`
(the melody's opening cells, each typed as its shape, steps, beats and
lengths) and `essence.process` (the arp editor's Phase, Additive and Shape),
and Mood beside Save genre is `cluster` (the picker's grouping; never
compiled). Two fields were RETIRED there, both with a byte-identical compile
(every genre, 300 seeds, three kit settings): `defiance` — the "defy me"
dials, `[ { param, label, range } ]`, which `compileGenre` overlaid only when
handed positions and nothing in the app ever handed any — and
`fallbackLists.progressions`, the legacy loop list. A stored genre of a
person's own that still holds either is put in this shape when it is loaded
(`foldLegacyGenre`): the list becomes grammar rows when, and only when, the
grammar had no row above weight 0 (exactly when the old compiler read it), so
the draw is the one it always was, and defiance is dropped.

---

# v26 addendum (visuals + layout round)

- Fullscreen: oscilloscope AND piano roll each get a fullscreen toggle; in
  fullscreen, either can add the other stacked below it. Fullscreen API with
  esc/exit affordance.
- Oscilloscope chrome: NO border/panel — bare black display like the piano
  roll, with track-name legend and the minimise (twisty) OVERLAID on the
  display's top edge.
- Oscilloscope options: per-track vertical SPREAD mode (each trace gets its
  own flatline altitude row); a white "total" trace of the post-effects master
  output (tap the master/compressor output analyser) — OFF by default.
- Advanced layout rule: dials pack HORIZONTALLY wherever they fit — main
  dials + repetition/swing/reverb-tail on shared rows; per-track feel dials
  (drift rate, swing, density...) in one aligned row per track, never
  scattered columns; two short dial sets share one row when they fit.
- OSC 2 linkage: the Osc 2 toggle adds/removes the second oscillator; when
  OFF, the Mix dial (osc1↔osc2 balance) hides with it (a mix with one source
  is meaningless — the current UI leaves it visible, which reads as broken).
- Track identity colours become a rainbow (user ruling): pad yellow, arp
  orange, melody red, bass purple, texture blue, percussion green — theme
  re-derives the --track-* tokens in both themes, AA-checked, CVD-checked as
  before. (User-built instruments pick their own colour later.)

---

# v26 addendum — genre compiler (how the v25 genre data reaches the engine)

`src/scripts/genre-compiler.js` — a pure, import-safe module that runs
PAGE-side. `compileGenre(genreJson, { rng, kitComplexity })` turns one
`src/data/genres/[slug].json` into a full, sanitiser-clean params object; the
engine then takes it through the ordinary `setParams`. Deterministic under
`rng` (the same seed replays a genre exactly), with a FIXED draw order — time
signature, mode, bpm, swing, harmonic rhythm, structure, progression seed +
one roll per substituted token — where every draw consumes exactly one `rng()`
call whether or not the genre declares anything usable for it.

## Engine contract: `genre` is an inert tag, and that is all

- `params.genre` is a slug string or `null`, and the engine NEVER reads it
  while it plays: everything a genre asks for is already written into the
  params it arrived with. The tag exists so a UI, a share link or a preset can
  say which genre a piece came from.
- `setGenreTable(list)` (slugs, or the genre files themselves) hands the engine
  the registry the PAGE knows about. With a table set, an unknown slug is
  refused like any other unknown enum value; with no table set the engine stays
  data-agnostic and keeps any slug-shaped string as an opaque tag. SHAPE is the
  boundary that matters — a tag can arrive from a share link — so it is
  lowercased, `^[a-z0-9]+(-[a-z0-9]+)*$`-checked and capped at 32 characters
  either way.
- Sanitiser law, as for every other param: an explicit `null` clears the tag,
  an unusable value keeps the stored one, and an inherited tag is re-filtered so
  a stale genre cannot ride in through the base.
- Rejected alternative: teaching the engine to load genre JSON. It would put
  twelve data files (and a grammar expander) inside the audio engine to produce
  params the engine already accepts, and would break the rule that the engine
  ships no content.

## Sixteen-step masks in odd metres — the v25 open question, decided

TRUNCATE TO THE METRE PREFIX, exactly as the sequencer already treats its own
20-slot lanes ("shorter metres use a prefix"). Mask character *i* maps to slot
*i* for as many slots as the metre has: 3/4 and 6/8 play the mask's first
twelve, 7/8 its first fourteen, 4/4 all sixteen, and 5/4 plays all sixteen and
RESTS its last four slots. Rests, not defaults — the engine's default step is
`on`, so a bar longer than the mask has to be written silent or it sprouts hits
the music director never wrote. Not chosen: rescaling the mask onto the metre
(invents onsets between the written ones and destroys the clave/backbeat
placements that ARE the genre) or wrapping it round (a downbeat kick landing on
beat 4½ of a 7/8 bar).

## What maps onto what

- Weighted enums → `timeSignature`, `mode`, `structure` (energyArc),
  `harmony.rhythm`; ranges → `bpm`, `swing`, uniformly drawn.
- Chord grammar: a seed is drawn from `progressionGrammar` by each row's own
  weight — a row is a string (weight 1) or `{ value, weight }`, the shape of a
  weighted mode. Until v0.0.317 a seed ALSO named in `fallbackLists.progressions`
  silently weighed twice; that double-count is now written on the rows
  (Synthwave 2/2/1/1/1, Techno Tools' `i` at 2, Deep House's `i IV` and
  `i VII VI VII` at 2 — compiled draws byte-identical), and the fallback list is
  no longer read at all (rebuild gaps; a stored genre's list is folded into
  rows on load), so every weight that decides a draw is one a person can see
  and type. Each token takes at most one substitution at
  its rule's own probability, and the result parses under the v25 vocabulary
  rule (ordinal-1 = scale-degree index; suffixes are colour). The expansion
  sets `repetition` — `buildHook`'s loop-length law inverted, so the hook is as
  long as the genre's phrase — and `complexity`, the chord COLOUR, blended from
  `extensionBias` and the colour the expanded tokens actually ask for (a ninth
  grammar compiles above `buildChord`'s 0.7 ninth threshold, a triad grammar
  below its 0.35 seventh threshold).
- The expanded loop reaches the engine as `harmony.seed`: each token folded
  into the drawn mode (`foldChordToken`), a plain numeral a step narrower than
  Complexity plays it, a 7 as played, a 9 a step wider. (Until the seed param
  existed this was a KNOWN LOSS — only the loop's shape survived; corrected
  2026-11-06 by the docs audit.)
- The seed law (sanitiseHarmony): an explicit null releases the loop; a SENT
  seed with a chord the current mode has no degree for is refused whole and
  the stored one kept. A STORED seed is kept through every mode change, and
  where the mode cannot play it the loop is PARKED: the hook plays
  `playableHookSeed(seed, mode)`, null while parked, so the engine walks a
  loop of its own and the stored one returns, at the end of a pass, the
  moment a scale can play it. Until this the stored seed was re-filtered
  against each new mode, so i iv VII v through a pentatonic came back as no
  loop at all while the page still showed it. The page puts a parked loop's
  chord cards away and says it is parked
  (`tests/scale-loop-roundtrip-smoke.mjs`, `tests/scale-loop-page.mjs`).
- Groove grammar, two paths. With `fallbackLists.grooves` (nine of twelve
  genres): every groove becomes a MANUAL percussion sequencer — low/mid/high
  masks on the sixteenth grid, one sequencer per groove, evenly weighted, so
  the kit shuffles between the genre's own patterns; the bass needs no anchor
  instruction because the engine already locks the line to percussion's low
  lane, which is what `anchorPatterns` describe. Without one (ambient, new age,
  minimalism; cinematic moved to the kit path in its voicing pass, below):
  percussion stays `auto` and the grammar is GUIDANCE
  — `anchorPatterns` set the auto kit's density against four-on-the-floor
  (bounded 0.5–1.5, so a sixteenth-grid anchor cannot compile to a machine-gun),
  and no grid is faked from masks the director wrote for a kit.
- Both paths (v0.0.275: the bass Timing spread's half-width, `tracks.bass.timing`): `pocketMs` → `tracks.bass.timing` (a `{min: -t, max: t}` spread) against the engine's own
  22 ms lay-back ceiling (0 ms = machine-tight); `syncopationCells` → a small
  bass-density uplift (`buildBassGroove` only reaches for a second cell above
  density 0.6); the declared `articulation` set → a bass-density nudge into the
  band whose articulation menu matches it.
- `instrumentation.perTrack` → `tracks[*].state/voice/level/randomness`
  (numbers and `{min,max}` both pass straight through); `reverbTail` and
  `patches` pass through; `dissonanceRange` becomes a DRIFTING band on the
  tuned tracks; `densityBias` reaches the five tracks that read a density (the
  pad has no event rate).
- v0.0.222 — the genre's own melody. `perTrack[t].densityScale` (0–2, absent
  1) is a non-groove track's share of the bias: melody, texture and arp
  compile `density = densityBias × densityScale`; bass and percussion keep the
  groove grammar's drive and ignore it. `perTrack.melody.motifRule` passes
  through (see "The melody's motif as a rule"). `fallbackLists.motifs` is a
  list of cells in `tracks.melody.motif`'s own shape; when present the compiler
  makes ONE extra draw, after every other (draw 8), and the drawn cell becomes
  the piece's Now — the genre's own opening ideas, the way `grooves` is its own
  kit. No list, no draw, so every genre without one compiles to the byte. A
  `perTrack.melody.motif` (a person's Now) wins; the draw is still made, so the
  rest of the stream does not move. Deep House and Lofi Beats ship six cells
  each with Chance 0 and a repeat/transpose/displace pool — gated by
  `tests/house-lofi-melody-smoke.mjs`, which measures both melodies over twelve
  seeds (notes a bar, rest bars, sounding share, note length, off-beat share,
  strong-beat chord tones, lay-back) and proves nothing but the melody moved.
- (Retired in v0.0.317, rebuild gaps: the `defiance` overlay, which no caller
  ever fed a position. `compileGenre` ignores a stale `defiance` field and
  option alike.)

## Consequence worth knowing

Every shipped grammar seed is one to four chords, so all twelve genres
currently compile `repetition: 1` — the tightest four-chord hook. That is the
law working, not a bug: it only starts to differentiate when a genre ships a
five-chord-or-longer seed.

---

# v27 addendum — signature voices (the "every genre sounds the same" verdict)

The owner's blind-test complaint: twelve genres, one palette. Every genre's
`instrumentation.perTrack` reached for the same four voices (warm pad, round
bass, keys melody, soft kit), so what changed between genres was tempo, chord
grammar and groove — never the instruments. This wave adds the missing
instruments and gives each genre a front line an ear can name in one bar.

## Eleven voices added to `VOICES`

| track | id | label | what it is |
| --- | --- | --- | --- |
| pad | `polysaw` | Poly saw | six detuned saws, chorus taps, ~1 s attack |
| bass | `fingered` | Fingered | saw/triangle, resonant cutoff shut in 90 ms, finger click, 0.14 s release |
| bass | `sawbass` | Saw bass | two detuned saws over a sine sub-octave |
| bass | `acid` | Squelch | one saw through a Q 9 lowpass whose envelope IS the voice; slides on mono legato |
| bass | `upright` | Upright | sine + triangle, struck (sustain 0), thumb thump |
| melody | `tines` | Tines | keys' FM pair at 4× the index and a third of the decay — the bark — plus tremolo |
| melody | `nylon` | Nylon guitar | triangle-led pluck, fast cutoff fall, 192 Hz body resonance |
| melody | `tape` | Worn keys | two detuned layers, fixed muffle, independent slow wow per layer |
| melody | `stab` | Organ stab | six drawbar partials (1,2,3,4,6,8) with a key click; sustained, peak-trimmed |
| arp | `muted` | Muted comp | saw + square at Q 5, shut in 60 ms — the damped sixteenth chop |
| percussion | `dust` | Worn kit | short thumpy kick, snare as a noise puff over a small body, dark quiet hats |
| percussion | `machine` | Drum machine | long low kick that drops in pitch, a clap of four bursts, noise-and-metal hats that ring when the step is tied (opt-in, 27.0 beta 35) |

House rules are unchanged and each new voice obeys them: dry into
`destination`, exponential ramps only, peak per note under ~0.25, published
`defaults` / `controls` / `engineType`, and `fold` declared by exactly the
voices whose oscillator layers sum where a folder can sit (every `source: true`
stack, plus the single-tone `bass.breath` and `bass.acid`).

`bass.fingered` and `bass.acid` close half of v24's "known ceiling": a 0.14 s
and a 0.12 s release respectively, so a staccato line stops between notes
rather than slurring. `bass.upright` is the first struck bass — sustain 0, no
legato pathway, which is what a plucked string actually does.

## Genre fidelity (v0.0.316)

The owner, by ear on v0.0.314: Lofi Beats' chords were "horrible ...
unlistenable", the organ stab "jarring, garish and awful", and Far Rain's rain
"close and intermittent, not far" with "a bright bass" taking over at high
Energy. "When they see Lofi Beats they expect something that sounds like what
most people associate with Lofi Beats."

- **Lofi Beats harmony.** Chord numerals are mode-relative (the mode decides
  each degree's quality), so a grammar written as major-key loops played
  half-diminished chords whenever the draw landed on dorian (vi = Am7b5) or
  aeolian (ii = Dm7b5), and the diatonic ninth stack added minor ninths. The
  genre now draws ionian only and writes the loops the genre actually uses —
  I-vi-ii-V, ii-V-I, IV-V-I-vi, vi-ii-V-I, IV-V-vi, Imaj7-IVmaj7 — with ninth
  colour only on I, ii and IV (all major ninths in ionian). Minor-feel loops are
  the vi-centred ones (vi7 ii7 V7 Imaj7). iii and vii are not written: vii is
  half-diminished and iii's ninth is minor, and an inverted voicing can sound
  it. `chordLanguage.hookRule` (new, passed through by the compiler with no
  draw) holds the loop's DEGREES: its pool only re-voices (root or first
  inversion, a wider colour), with Chance null so Repetition (the Change dial)
  still decides how often; without it the hook's own mutation walked a slot
  onto vii about once in four hundred bars. The texture is the unpitched
  `colour` bed patched as vinyl hiss and crackle (`grains` pitched each event
  on a random scale degree — most of the remaining clashes), the pad is Warm
  patched as soft keys (fast attack, decaying to 45%, lowpass 900 Hz), and the
  dissonance range is 0-0.08. `tests/lofi-consonance-smoke.mjs` holds it: only
  maj/min triads, maj7, m7 and dom7 are ever sounded; no semitone or tritone
  between two pad notes below C4; b9 clashes per bar, tritones against the
  bass and melody chord-tone share bounded — over twelve seeds, twelve keys and
  Energy 0, as compiled and 100.
- **No diminished chords, in any genre (v0.0.317, genre half-dim).** The
  Lofi Beats fault was in eight more genres: a loop written for one mode met
  the diminished degree of another (Ambient's I IV in lydian, Synthwave's i VI
  in dorian, Soul Groove's iii7 in mixolydian and VII9 in ionian, and so on),
  and two engine paths reached it in every genre. Three layers now hold it:
  - *The loop as written* — `chordLanguage.modeNumerals`, a genre's own map
    `{ mode: { numeral: numeral } }`, rewrites a numeral in the drawn mode only,
    after the substitutions, suffix kept, no draw (a mode it does not name
    compiles to the same bytes). Ambient: lydian IV→II, aeolian ii→VII.
    Cinematic: lydian iv→II, aeolian II→iv, dorian VI→VII. Deep House: dorian
    VI→IV, aeolian ii→iv. Downtempo: dorian VI→IV, aeolian ii→iv, phrygian
    v→vii. Minimalism: mixolydian iii→v, lydian IV→II, aeolian ii→iv, dorian
    vi→IV. New Age: lydian IV→II. Soul Groove: mixolydian iii→vi, ionian
    VII→V, dorian vi→IV. Techno Tools: aeolian II→iv, phrygian v→vii.
    Synthwave instead draws aeolian only (dorian was a quarter of its draws,
    and its VI is in every loop). `genreChordFaults(genre)` in the compiler
    lists what a genre can still write diminished; it is a test gate, not a
    compile-time throw, because a person's Rules-panel mode is theirs to pick
    and the page reads a throwing compile as "this genre will not play".
  - *A mode a person adds (v0.0.319, added-mode dim)* — the map only names
    the modes a genre's author thought of, so a mode added in the Rules panel
    (dorian on Lofi Beats: vi7 is Am7b5) compiled straight onto the
    diminished chord. Now a numeral the drawn mode's map does NOT name, landing
    on a diminished chord, is steered as the walk is (`consonantDegree`, the
    chord a third below, then the neighbours), numeral only, suffix kept, no
    draw (`steerNumeral`). A numeral the map names is the person's answer and
    plays as the map says, a diminished chord included. Degree 0 is never
    moved, nor a chord in a mode with no consonant degree (the octatonic
    `diminished` scale). `genreChordFaults` reports what each fault plays as
    (`playsAs`, `standIn`), and `diminishedChordWords(genre)` says it in a
    line per mode and numeral, which the Rules panel shows under the modes
    ("In dorian, vi falls on a diminished chord, so it plays as IV. A stand-in
    can choose another."). Every stock genre's `genreChordFaults` stays empty,
    so no stock genre compiles differently. `tests/added-mode-dim-smoke.mjs`
    (every genre x every mode it could be given) and
    `tests/added-mode-dim-page.mjs` (the panel's words, the engine's seed).
    The Main page's Scale picker meets the same steer (`loopInMode`): a loop
    the genre or preset wrote is worked out again from the origin's own loop,
    so its own scale brings its own chords back; a loop the person wrote is
    played as written.
  - *The mutation and the walk* — `mutateHook` and `buildHook`'s walk take the
    `scale` and steer a diminished TARGET, with no draw, to the chord a third
    below it (the one it is the upper three notes of: vii°→V, aeolian ii°→VII,
    dorian vi°→IV), then the neighbours (`consonantDegree`). Degree 0 is never
    steered away from (a person who picks locrian picked its tonic). A seed a
    person writes is played as written.
  - *The ninth* — `voiceHookChord`, given the `scale`, leaves out a ninth a
    MINOR ninth above the root (phrygian's tonic, aeolian's v, ionian's iii):
    an inversion rotates it into the pad's four notes over a bass playing the
    root. The chord keeps its seventh.
  `tests/genre-half-dim-smoke.mjs` holds all three for every genre x mode x
  loop x substitution, every mutation, every voicing and colour, and plays
  each genre at Energy 100 with Change at its most restless.
- **The organ stab is opt-in** (`optIn: true` on `VOICES.melody.stab`): the
  melody's voice wander never draws it (that is how it reached Synthwave,
  which never names it), Deep House's lead moved to `keys`, and no genre or
  preset names it. Since 27.0 beta 35 it is retired (see Retired voices); stored
  pieces name it. `tests/genre-fidelity-smoke.mjs`.
- **Far Rain** is distant and continuous: the rain bed's band sits at 850 Hz
  (was 2.6 kHz) under a 1.7 kHz lowpass (was 5.2 kHz), tilted brown, with few
  soft droplets, shallow gusts and swell, a 6 s attack (stretched by a little swell) and a 12 s release, the dial's top, so one
  wash runs into the next, 0.95 reverb send, level 0.34-0.42, density 2, and
  `autoThreshold` 0 so it plays at every Energy even after an Energy commit
  switches the tracks to auto. Its bass and melody carry `voiceWander` 0 (the
  melody wandered onto stab, call and bell once Energy brought it in), and the
  bass's Sub is patched to a 160 Hz lowpass. `tests/genre-fidelity-smoke.mjs`
  measures the rain's coverage and depth at every Energy. The drift's event
  rate is still the engine's own law, so at Energy 0 the rain sounds about
  half the time rather than all of it. 2026-12-18: no longer — the texture is
  marked `continuous` (below), so it sounds all of the time at every Energy
  (100 % coverage at 0, 4 and 22 % in tests/engine-leftovers-smoke.mjs, against
  36-57 % before) and is quieter, not patchier, at low Energy.
- **Genres keep their instruments** (27.0 beta 4). A track with no `voiceRule`
  swaps its voice for any other in the bank as its Randomness allows, so a
  genre drifted off the instruments it names. Every sounding track but the bass
  in the ten hidden genres carries a rule whose Pool is its one voice, with
  `chance` null. Never write 0 there: Chance 0 is how the page marks a voice as
  the listener's, and Next would carry it into the following genre.
  Far Rain and Breathe carry a one-chord `harmony.seed`.
  `tests/listening-fixes-smoke.mjs`; how it was found: docs/listening-by-numbers.md.
- **`tracks.texture.continuous`** (boolean, sparse: stored only when true; a sent
  false clears it, absence inherits; texture only). The texture editor's
  Drifts | Continuous pair, beside Poly | Mono. A generated texture strikes each
  pulse with a chance Energy scales, so a drifting one comes and goes; a
  continuous one also plays every pulse that would start with none of its notes
  left sounding (that note starts on the pulse), and below TEXTURE_CALM_BELOW
  (complexity 0.3, Energy 22 %) every note's velocity is scaled down to 0.55x at
  complexity 0 (textureCalmScale). Every draw is made exactly as for a drifting
  texture, so a piece without the flag is byte-identical. A written texture grid
  ignores it. Carried in the recipe (Texture continuous).

## Genre voicing (all twelve), and bass restraint

pad / arp / melody / bass / texture / percussion, then bass level:

- acid-jazz — warm, muted, tines, fingered, wash, soft — 0.66
- ambient — warm, softPluck, bell, breath (off), wash, soft — 0.55
- bossa — warm, softPluck, nylon, upright, sparkle, tick — 0.60
- cinematic — strings, softPluck, flute, sub, wash, hand — 0.55
- deep-house — warm, softPluck, keys, round, colour, soft — 0.68
- downtempo — warm, softPluck, tines, round, grains, soft — 0.60
- lofi-beats — warm, softPluck, tape, sub, colour, dust — 0.62
- minimalism — glass, marimba, keys, sub, sparkle, tick — 0.58
- new-age — choir, crystal, flute, round, chimes, hand — 0.55
- soul-groove — strings, muted, tines, fingered, wash, soft — 0.64
- synthwave — polysaw, crystal, keys, round, cloud, soft — 0.36 (as loud as its Saw bass was at 0.68)
- techno-tools — glass, crystal, pluck (off), acid, colour, tick — 0.66

Binding rules, and `tests/genre-smoke.mjs` holds all three:

- no two genres may share the same (pad, bass, melody) triple;
- every voice a genre names must exist in `VOICES`, patch-bank keys included;
- bass `level` sits in 0.55–0.68 and bass `randomness` in 0.1–0.3 everywhere —
  the owner's "distracting at best" verdict, turned into a bound. The four
  genres whose bass IS the hook (acid-jazz, deep-house, synthwave,
  techno-tools) sit at the top of the level band.

Re-keyed with the voices they follow: synthwave's pad patch (`warm` →
`polysaw`), techno-tools' bass patch
(`sub` → `acid`), and the two `source.fold` defiance dials that point at them.

## UI follow-up (owner: `src/pages/index.astro`)

The page hardcodes the voice `<select>` options and a label map from this
contract's table rather than importing `engine-voices.js`. Both need the eleven
ids/labels above, or a listener who picks one of the new genres sees a selector
that cannot show the voice they are hearing.

# v28 addendum — live play-along and the record button over it

Two halves of one seam, each shipping on its own: the listener's hands can
sound any track directly (`noteOn` / `noteOff`), and a record button can
quantise what they played into that track's step grid. Free tier, no gate.

## Engine API

```js
engine.noteOn(track, midi, velocity?)   // → boolean: did it sound
engine.noteOff(track, midi)             // → boolean: was that key down
engine.allNotesOff()                    // → number released (panic / toggle-off)

engine.armCapture(track)                // → boolean: a sequenced track only
engine.stopCapture()                    // → { track, captured, written, sequencer } | null
engine.undoCapture()                    // → boolean: one click, once
engine.getCapture()                     // → { armed, track, notes, held, undoable }
```

- `track` is any id in THIS engine's registry, user tracks included. An id it
  does not have, a pitch outside 0–127, or anything unusable is a quiet
  `false` — never a throw. A UI that lets a track be removed mid-performance
  must be able to keep pressing keys through the change.
- `velocity` is 0–1, clamped; absent (or ≤ 0) plays at 0.8.
- **Stopped is fine, but a graph is not optional.** A live note is played
  through the audio graph, so `arm()` (or `start()`) has to have built one:
  before that, `noteOn` returns false and sounds nothing. `arm()` is the
  intended door — it builds the graph, loads the voices and starts no
  transport, so the keys work over silence. A live note never starts the
  transport itself.
- **A key wakes a sleeping context; Pause refuses it** (2026-11-06). After
  `stop()` (or an ending) the engine suspends its context, to save power, once
  the fade is done AND the reverb tail and echoes have rung out behind the shut
  output: a suspended context is a frozen one, and asleep any sooner it played
  the last piece's tail into the next Play (tests/stop-tail-smoke.mjs). Stop on
  a paused piece wakes it, output shut, for the same reason. A key press is a user gesture, so `noteOn` on a stopped engine
  cancels that pending suspend and resumes a context it already suspended;
  once the last key is up, the suspend is re-armed (4 s for the release to
  ring, then the output — which the key opened — fades over the 0.5 s a
  `stop()` takes, and only then does the context sleep: a release or a reverb
  tail longer than the wait is faded, never cut) — but only if the keys are
  what woke it, so a context `arm()` left
  awake for a gestureless `start()` stays awake. On a PAUSED engine `noteOn`
  returns false and records nothing: a pause holds the piece by freezing the
  clock, and waking it would spend the notes the pause is holding into a
  master the pause has faded to silence. `arm()` on a paused engine leaves
  the context suspended for the same reason (the page arms whenever Keys is
  turned on).
- **A held key is the player's.** The engine releases the piece's own pad at
  a key or scale change, at a repeat's start and at the closing bar; a key the
  player is holding on the pad track is not one of those notes and rings until
  they let go (or the 8 s live hold ends).
- With the piece stopped, `noteOn` opens the master gain the transport keeps
  shut and the target track's own chain; while it plays, the note simply uses
  the chain that is already open. A track the scheduler is NOT currently
  playing (staged out, `state: 'off'`) still sounds under the hands — the
  key press is the instruction — and `applyTracks` closes the chain again on
  its own terms once nothing of that track's is ringing. The master gain the
  keys opened STAYS open under `setParams` (which otherwise ramps a stopped
  engine's output shut): a dial moved while a key is held on a stopped piece
  must not fade the key away, and the Volume dial still reaches it. A stop, a
  finish and the idle suspend close it again.
- Voice, patch (per-lane overrides included), sends and level are the target
  track's own. Polyphony is unlimited by the keys themselves; a re-press of a
  held key re-strikes it rather than stacking a second note. `mono`/glide do
  NOT apply: the mono books belong to the generated line, and two hands are
  not one line.
- A held key releases itself after 8 seconds if no `noteOff` arrives.
- A percussive track has no register: the twelve pitch classes of ANY octave
  spread evenly across the kit's lanes, so shifting octave never moves the
  drum under a key. Kit hits carry `midi: null` and the lane they struck.
- Live notes emit on the ordinary `note` stream with `live: true`, so a
  visualiser draws them without a second subscription. They are booked on the
  polyphony ledger (`getStats().totalActiveNotes`, the power governor's
  budget) because they are real voices — but never on `notesPerMin`, which
  measures the piece the ENGINE is generating.
- `stop()` and a context rebuild release every held key. A rebuild first
  closes each held key's capture row at the OLD context's time (its start was
  read from that clock; the new one starts again near zero); the page then
  ends the take and lets go of its own held keys on `rebuilt`.

## The bypass rule (the one that must not rot)

A live note **must not touch a decision of the piece**. Concretely, `noteOn`:

- draws no `rng()` — including indirectly. Reading a ranged level or a ranged
  patch field the ordinary way would SEED a drift walk (`walk()` fills an
  unseen phase from `rng()`), so the live path resolves every RangeValue to
  its midpoint (`liveValue`) and resolves its patch through `livePatch`,
  which also writes nothing to the resolved-patch cache the scheduler reads;
- never runs inside `playNote` — the scheduler's note path, which sits inside
  the loop-record capture and calls `recordNote`;
- never enters `loopRecord`, `frozenPlans`, `monoNotes`, `lastNoteEnd` or the
  bar planner.

Therefore: **the same seed produces the same note stream whether or not
anyone played over the top.** `tests/engine-smoke.mjs` holds this directly
(v28 byte-identity: a seeded 20 s run with two hands over it, compared
note-for-note against the same run in silence), and the scratchpad
head-vs-work harness proves it against the previous commit over three seeds.

The one thing live notes CAN change is what a *capped* power budget steals:
they are polyphony, so under `setPowerBudget({ maxNotes })` a live note can
be the reason a quiet scheduled note is cancelled. That is audio, not the
note stream — the events are emitted either way.

## Capture semantics (quantise)

Pure, exported, unit-testable without an AudioContext:

```js
captureSlot(seconds, { origin, stepSeconds, stepCount, barSeconds?, stepBeats?, swing?, timeSignature? })   // → slot | null
quantiseCapture(notes, { ...the same, lanes? })
  // notes: [{ start, end, velocity, lane? }] → { steps, written }
```

- The grid is the metre's: `stepCount = sequencerStepsPerBar(timeSignature)`,
  `stepSeconds = (60 / (bpm × speed)) × SEQUENCER_STEP_BEATS`.
- `origin` is any downbeat of that grid — while the piece plays, the engine
  uses `currentBarTime`, which is the bar being SCHEDULED and therefore ahead
  of what is sounding. That is deliberate and exact: origins a whole number
  of bars apart are the same origin to a cycle. Stopped, the origin is the
  moment Capture was armed.
- Onsets round to the nearest slot and WRAP (positive modulo): a take longer
  than a bar folds onto the grid, and a note played before the origin is as
  playable as one after it. An unreadable grid answers `null` and the note is
  dropped rather than written to slot 0.
- Under swing the slots are where the steps SOUND (27.0 beta 5): the engine
  passes the track's `swing` and the metre, an onset goes to the nearest of
  `swungSlots`, and the gate is read back through the swing law, so a take
  played with the swing plays back as it was played. On a straight ruler the
  off-beat eighth at Swing 1 was written a step late. `tests/feel-smoke.mjs`.
- The fold is the BAR (`barSeconds`, which the engine always passes), not
  `stepCount × stepSeconds` (2026-11-06). A lane need not fill its bar — 3/4
  on the 2/3-beat triplet grid is 4 slots for 3 beats, the arp in 7/8 at 1/4
  is 4 slots for 3½ — and folding by the lane walked every later bar's
  downbeat off slot 0. The onset's phase within its own bar is rounded to a
  slot; one that rounds to `stepCount` or past it is the next downbeat, slot
  0, and so is one nearer the barline than the slot it rounds to (a bar that
  ends mid-slot: a downbeat played a touch early is still the downbeat). A
  row still open at `stopCapture` (`end: null`) carries no gate and a
  raw-take `end` of null — never `Number(null)`, which is context time zero.
- Each played slot becomes `{ on: true, prob: 1, vmin: v, vmax: v }` at the
  velocity it was struck, plus a v21 `gate` of (held seconds ÷ step seconds),
  clamped to 0.1–2, when the key was released. A key never let go keeps the
  lane's own gap-derived length. Every other slot is `on: false` — a capture
  REPLACES the lane, it does not merge into it.
- Two presses inside one slot: the last wins. A re-strike inside a
  sixteenth is a correction, not a chord.
- A kit take is keyed by lane id; a lane the kit lost mid-take falls to the
  first lane rather than vanishing.
- **A step grid holds no pitch — it never has.** A captured take is rhythm,
  velocity and note length; the pitches come from the piece's harmony, as
  they do for any other sequenced lane. The UI has to say so out loud (it
  does, in the always-present note under the row).

`stopCapture()` writes through the ordinary `setParams` path, into the
track's ACTIVE sequencer, with `mode: 'manual'` — a take is played back as it
was played, not as a suggestion. Both the write and `undoCapture()` spell out
every optional step field (`tie`, `gate`, `group`) explicitly, including
`null` where the step has none: those fields are sticky in the sanitiser by
design, and a lane that is being replaced (or restored) must not inherit the
one it replaced. An empty take writes nothing and leaves any previous undo
alone.

## Page contract (`src/pages/index.astro`)

- One row under the genre picker in the transport panel, probe-gated on
  `noteOn`/`noteOff` exactly as Add Track is gated on `addTrack`: a keyboard
  with nothing behind it must not render. Capture is separately gated on
  `armCapture`/`stopCapture`/`undoCapture`/`getCapture`.
- Controls: the **Play along** toggle, a track picker (every registry track),
  a fixed-width note readout, **Capture** and **Undo**. Nothing changes size
  or position with state — only `aria-pressed` and `disabled` — and the note
  line under the row is constant text with reserved height.
- QWERTY map (the two-row layout every DAW ships), semitones above the bottom
  row's C:
  `z0 s1 x2 d3 c4 v5 g6 b7 h8 n9 j10 m11 ,12 l13 .14 ;15 /16` and
  `q12 2·13 w14 3·15 e16 r17 5·18 t19 6·20 y21 7·22 u23 i24 9·25 o26 0·27 p28`.
  `-`/`_` and `=`/`+` shift octave (1–7, opening at 4 — `z` is C4). Not z/x
  for the octave: both are notes here.
- The keys are live ONLY while the toggle is on, and NEVER while an `input`,
  `textarea`, `select`, `contenteditable` or an open dialog has the event —
  the instrument must not eat a preset name. Modifier chords (ctrl/meta/alt)
  pass straight through.
- Web MIDI is feature-detected (`navigator.requestMIDIAccess`) and requested
  when the toggle goes on; note-on/note-off messages drive the same
  `noteOn`/`noteOff` seam at velocity/127. Absence is silent — no message, no
  disabled control, nothing to explain. Held MIDI notes are tracked per input
  port, and a port that reports `disconnected` has its notes let go; a
  note-off goes to the track its note-on sounded on.
- Blur and tab-hide release every held key: a keyup that never arrives must
  not leave a note sounding.
- Held computer keys are filed by `event.code`, the physical key, so a
  modifier pressed mid-note (Shift turns `,`'s keyup into `<`) cannot strand
  it. Keys that share a pitch (`, q`, `l 2`, `. w`, `; 3`, `/ e`) — and MIDI
  ports that share one — are counted per track and pitch: the note stops
  when the LAST of them lets go.

---

# v29 addendum — share-link names (tier 1, free, display only)

Module ownership: **Share names**: `src/scripts/share-name.js`
(+ `tests/share-name-smoke.mjs`). Pure, import-safe in Node, no DOM.

- Every `#p=` share link has a three-word name — `misty-harbour-lantern` —
  computed from the fragment payload, not from anything the page stores. The
  sender sees it when the link is copied; the receiver sees the SAME name on
  arrival, because both ends hash the same base64url payload.
- `shareNameFor(fragment, pool)` takes any fragment shape (`abc`, `p=abc`,
  `#p=abc`, `#x=1&p=abc`) and returns the payload's name; `wordPoolFrom(
  wordlist)` builds the pool from `src/data/wordlist.json` (adjectives, then
  nouns, then verbs — 938 words, file order, verbatim, all eligible for all
  three positions). The wordlist is not imported by the module: the page hands
  it in (bundled at build time), the test reads it off disk.
- Hash: FNV-1a/32 over the payload, once per position from three frozen seeds,
  each result through a murmur3 finaliser before `% pool.length`. No Web
  Crypto (async, and absent in an insecure context), no dependency, no clock,
  no randomness. Positions are made distinct by stepping to the next index on
  a collision. THE SEEDS AND THE POOL ORDER ARE FROZEN — changing either
  renames every link ever shared; `tests/share-name-smoke.mjs` holds
  hard-coded names that fail if they move.
- The payload opens with `h`, a checksum of the rest of its text (27.0 beta 6),
  so one changed character is found out rather than played. A link that does not
  add up, or does not decode, loads nothing and the note says so; one without
  `h` (every earlier link) is taken as it always was. A payload without `c` was
  made on v0.0.318 or before, and its base is laid back to that build's values
  from `src/data/link-bases-0318.json` (`tests/links-0318-page.mjs`).
- DISPLAY ONLY. It is a handle for a wall of base64, not a claim: nothing is
  registered, reserved or resolvable. `ambi4.work/[name]` stays the v17 named-link
  ladder (registry + Worker), and the page's hint says so.
- Page contract (`src/pages/index.astro`): a reserved line under the Share row
  (`#share-name-value`, em dash before there is a name, never hidden — no
  jiggle when a name lands); the share note names the copied link; the name is
  offered as the preset name only while that box is EMPTY, never overwriting
  what the user typed; an arriving `#p=` link announces its name in the same
  note and line. A `/[slug]` factory route keeps its own name and gets none.

## Editing resolution — `stepBeats` (v0.0.131, triplets v0.0.137)

Module ownership: **the engine** (`src/scripts/ambient-engine.js`), exported as
`STEP_RESOLUTIONS`, `STEP_RESOLUTIONS_TRIPLET`, `ALL_STEP_RESOLUTIONS`,
`laneSlotsFor`, `stepsPerBarAt`, `isTripletResolution`, `nearestResolution`.

Owner item 89: "the ability to choose the editing resolution, so you can input
whole notes, semi-brieves, quavers, semi-quavers, demi-semi-quavers, triplets,
etc. I was thinking a x2 /2 controller could easily control all eventualities
other than triplets."

- **Two ladders, not one sorted set.** Straight rungs are
  `[1, 0.5, 0.25, 0.125, 0.0625]` beats; triplet rungs are
  `[2/3, 1/3, 1/6, 1/12]` — three in the space of two, at each note value. The
  ×2/÷2 pair walks WITHIN a ladder, because halving a quaver triplet gives a
  semiquaver triplet and a musician switching feel is making a different
  decision from choosing a note value. `nearestResolution(beats, {triplet})`
  crosses between them BY POSITION, so quavers become quaver triplets rather
  than whichever number is numerically closest (⅔ is nearer 0.5 than ⅓ is).
- **`params.tracks[t].stepBeats` is per-track**, and the sanitiser only writes
  it when it is NOT the default sixteenth. So a params object that never
  mentions a resolution is byte-identical to one from before the feature — no
  stored setup, share link or frozen audio reference moved.
- **Lanes size to the rung**, `laneSlotsFor(stepBeats)`: storage is a
  five-beat window (the widest metre is 5/4), so 5 / 10 / 20 / 40 / 80 slots
  straight and 8 / 15 / 30 / 60 triplet. A triplet rung need not divide five
  beats exactly, so the lane count rounds; what a bar PLAYS is
  `stepsPerBarAt(timeSignature, stepBeats)`, which FLOORS — a rounded-up count
  would draw a step that sounds past the barline, and a spare stored slot is
  the same harmless tail a shorter metre has always left.
- **A grown lane's new slots are silent.** When a WRITTEN lane grows (÷2, or
  a stored lane shorter than its rung), every slot past it pads with the
  default step switched OFF: nobody wrote it, so it plays nothing. A lane
  counts as written once any step in it is off; an untouched all-on lane (and
  a track with no lane at all) keeps growing all-on, so a track nobody has
  written still gates nothing out. Before this, ÷2 on a written grid switched
  every new slot on. The page's own lane repair follows the same rule.
- **A PERSON changing the step size keeps every step's place in time** (open
  question 58). `regridSequencers(sequencers, from, to, timeSignature)` is
  pure and only the page's ×2 / ÷2 / Triplets call it, sending the moved lanes
  with the new `stepBeats` in one payload. Nearest slot wins, half-way goes to
  the earlier one, steps that land together merge (the one nearest the slot
  speaks), a tied run keeps its length up to the next step that sounds, a step
  inside the bar stays inside it, and an Auto pattern's untouched all-on lane
  stays all-on. The sanitiser itself moves nothing: a link or stored setup
  that carries a `stepBeats` was written on that grid. The arp's grid is
  counted in its Rate instead, so choosing another Rate moves it by the same law
  (`regridArpSequencers`). The grid is always counted in the stored
  `arp.rate`: while Auto plays another Rate the engine moves a copy of the lane
  by that law for the bar it plans, and the stored grid stays as written (27.0
  beta 5; before, slot 4 of an eighths grid played on beat 1 at sixteenths).
  Taking over from Auto on the page moves the stored grid to Auto's Rate.
  `tests/regrid-smoke.mjs`, `tests/feel-smoke.mjs`.
- **Off-ladder asks keep the stored rung.** A value on neither ladder (junk, a
  string, 0.3) is not a resolution, and silently rounding it would resize
  lanes the caller did not ask to resize. Ladder membership is matched with a
  tolerance, never `===`: a rung that has been through JSON can differ from
  1/3 in its last bit.
- **The page never guesses a lane length.** It asks the engine to resize and
  adopts the answer (`applyResolution` in `index.astro`), because the engine
  owns how many slots a resolution stores. Every page path that rebuilds a
  lane — load, undo, preset, link, the + tab, the block editor, the Create
  writers — sizes it from `laneSlotsFor` at the track's own rung, never a
  fixed twenty. Both controls are capability-probed
  (`engineCaps.stepResolution`, `engineCaps.stepTriplets`) so a build whose
  engine knows only halving ships the ×2/÷2 pair and hides Triplets rather
  than offering a feel it cannot store. The arp is excluded from both: its
  lane is already indexed by its rate.
- **A beat that lands between two slots gets no mark.** At a crotchet-triplet
  rung a 3/4 beat starts one and a half slots in; a beat number rounded onto
  the next cell would point at the wrong step. Every straight rung divides a
  beat exactly, so this only ever removes marks that were never true.

## Nothing changes instantaneously while it is sounding (v0.0.140/141)

Module ownership: **every voice** (`src/scripts/engine-voices.js`), gated by
`tests/onset-render.mjs`.

Both clicks the owner reported had the same shape of cause, found by rendering
and measuring rather than by listening, and the rule is worth stating once for
every voice written from here on:

- **A source's `stop()` is instantaneous, and it is quantised to the render
  block.** Stopping a buffer source that is still contributing signal removes
  that signal in one sample. It is also why two voices with different burst
  lengths clicked at exactly the same sample: both stops rounded up to the same
  128-sample boundary while their envelopes did not. Let a source stop with the
  note's own teardown unless there is a measured reason not to.
- **`cancelScheduledValues` does not hold the value.** It drops the param back
  to the last COMPLETED event, so cancelling mid-ramp and then setting a level
  steps twice. `cancelAndHoldAtTime` keeps the value the envelope actually has;
  where it is missing, do not cancel at all.
- **A level reached instantly is a click even when the number is right.** The
  legato takeover set the amp to the held level at the handover instant; on a
  slow-attack voice the envelope is nowhere near that level yet. A slur's
  loudness should arrive the way its pitch does — over the same glide.
- **An envelope's floor is absolute; a voice's peak is not.** `SILENCE` is
  1e-4 of full scale, and a bandpass makeup gain multiplies what comes after
  it. "The envelope has finished" is not the same as "this is inaudible".

The gate that holds this: `tests/onset-render.mjs` renders every voice in the
library and calls a step a click when it clears 0.02 of full scale, is more
than 1.6× as steep for its own loudness as the note is a few cycles later, is a
LONE step rather than a dense cluster (a mallet, a fingertip and a hand on a
skin are deliberate noise transients), and does NOT recur one waveform period
later (a saw's wrap heard through an open attack filter is the instrument). Its
recorded-click list is empty and must stay that way; a fixed one has to be
removed from it, which the harness enforces.

- **Every param's events are scheduled in time order (v0.0.236).** Web Audio
  keeps one sorted timeline per AudioParam and draws a ramp from the event before
  it, so a ramp ending at 3.17 s followed by a target starting at 2.75 s is not
  "rise, then fall" to any engine — Warm's opening sweep did exactly that on any
  note shorter than 1.3 × its attack, and a second engine rendered the pad as
  silence and then a step. A voice ends a ramp no later than the next event on
  the same param begins. `tests/automation-order-smoke.mjs` holds it for every
  voice at seven note lengths.

## `patches`: null clears (v0.0.143)

Module ownership: **the engine** (`sanitisePatches` in `ambient-engine.js`).

Patches MERGE — that is what lets one dial move without disturbing the rest of
the instrument — so until v0.0.143 they could only ever accumulate and there was
no way to take one back:

- `patches: { pad: { warm: null } }` drops that voice's entry.
- `patches: { pad: null }` drops the whole track's bank.
- An absent key still inherits, exactly as every other section does, and junk
  that is not null (a string, a number) still leaves the stored patch alone.

What it fixed: a genre's kit patch survived a **Blank slate**, and the **Zero
voices** button — whose own message says "patches cleared" — deleted them in the
page's settings while the engine went on playing the patch it already had. Both
now clear at the engine, behind the `patchClear` capability probe, so an older
engine bundle simply does less rather than lying.

Found by measuring the kit's patch either side of a Blank slate in
`tests/create-drive.mjs` instead of assuming it was empty — the assumption
passed for one genre draw and failed for the next, which is what exposed it.

## A drawn note is as long as it looks (v0.0.144)

Module ownership: **the engine** (`drawnSpan` in `ambient-engine.js`), gated by
`tests/engine-smoke.mjs` and `tests/tie-merge-drive.mjs`.

His 119: "trying this with a bass line having 4 1/16ths as a merged note sounds
no different to a single 1/16th." Measured, both came to 1.8 s at 120 bpm, for
two different reasons:

- a manual BASS step rang until the next onset, so a lone sixteenth already
  sustained to the end of the bar and merging four of them changed nothing;
- a manual MELODY or user-track step was a flat one beat, which a four-slot tie
  at sixteenths exactly equalled.

So a note a grid draws now lasts the slots it spans, times its gate if it names
one (`drawnSpan`). A one-slot box plays one slot. Sustaining a sparse grid is
still available and is now something you ASK for — tie the steps, or set the
gate — rather than the only thing on offer. A grid that draws a one-slot box and
plays eight is the same class of fault as a readout that lies about its dial.

Two factory presets (deep-focus, push) moved deliberately with this and the
frozen reference was re-taken at 0.0.144 in the same commit; the audible change
is exactly the one asked for — a drawn bass note of 0.362 beats became the 0.134
beats it was drawn as.

## Every dial says what you will hear; the editor names its engine (v0.0.172)

Module ownership: **the registry** (`param-registry.js`: a
master or track row's own `hint`; a patch dial's words in `patch-hints.js`), read by
both editors in `src/scripts/page/track-editor.js`; gated by `tests/registry-contract.mjs` (every row
carries one; the page holds no hint literal of its own) and `tests/page-boot.mjs`
(every dial in every built-in editor carries its row's hint as its accessible
description; the header chip's class is the one the voice table declares).

The decisions this serves are in `docs/synthesis-programme.md`. Two rules of it
are now contract:

- **A registry row carries `hint`**: one or two plain sentences, present tense,
  saying what changes when the dial is turned. A row without one fails the
  contract, so a dial with no words cannot ship. The sculpt and call hints the
  v19 spec tables carried on the page moved into their rows word for word.
- **`engineType` has six classes**: `subtractive`, `fm`, `additive`, `noise`,
  `physical`, `hybrid`. `additive` is new — Organ stab moved there from
  `physical`, because drawbars are the one engine a listener reads at a glance
  and the chip would otherwise teach the wrong word. The page's `ENGINE_WORDS`
  gives each class its chip label (physical shows as **Modal**) and one
  sentence, rendered under every editor's header. The picker's "<voice> · edited"
  tooltip uses the same word (v0.0.205; it read "Custom (…)" before).

The engine sections the programme adds (FM, Additive, Modal) will each land as
registry rows with hints and as a section a voice shows only when its defaults
carry the group — the disclosure rule the Spectral, Motion and Burst rows
already follow.

## What makes this sound (v0.0.173)

Module ownership: **`src/scripts/patch-words.js`** (pure; `describePatch`,
`printableNumbers`, `fmt`), wired by `src/scripts/page/track-editor.js` as the
`.ve-words` line under `.patch-controls`, rewritten from the live patch on
every store; gated by `tests/patch-words-smoke.mjs` and `tests/page-boot.mjs`.

Contract: `describePatch({ engineType, patch, controls, detuneMode })` returns
one to four short sentences or `''`. Every number it prints is a value of the
patch, formatted by the unit's editor formatter (`fmt.hz`, `fmt.sec`, `fmt.pct`,
`fmt.cents`, `fmt.semitones`, `fmt.octaves`, `fmt.plain`, `fmt.perBar`); a
spread prints as `lo–hi` with the unit once. Fields the voice's `controls` hide
are not described. The engine class opens the sentence. A unit that adds an
engine section (FM, Additive, Modal) extends the describer in the same commit.

## The FM engine section (v0.0.175)

Module ownership: **the registry** (`patch.fm.ratio`, `patch.fm.depth`,
`patch.fm.bite`), **the voice library** (`modulated()`, `patchFor`'s `fm`
block, the five FM voices' `fm` defaults and `controls.fm`), both editors in
`index.astro`; gated by `tests/voices-smoke.mjs` (the defaults rebuild the
shipped modulator graph exactly; ratio moves the modulator, depth scales the
index, bite sets its decay), `tests/registry-contract.mjs`, `tests/page-boot.mjs`
(the section appears on Bell and not on Pluck), and, parked until the bridge
key returns, `tests/pending/fm-render-drive.mjs` (the sound, measured).

Contract: a voice publishes the section by carrying `fm` in its defaults —
the disclosure rule (`docs/synthesis-programme.md` § 3): no other voice grows
the fields, the sanitiser drops them for a voice that lacks the section only
in the sense that the voice never reads them. `ratio` (0.25–16, log) and
`bite` (0.02–4 s, log; the index decay) default to the literal each voice
authored. `depth` (0–4) is a MULTIPLIER over the voice's own velocity-scaled
index law, default exactly 1, so the shipped sound is unchanged at the
defaults and a stored link from before the section sounds as it did. All three
are rangeable, walk on `bar`, and are described by the words line.

## The Additive engine section (v0.0.176)

Module ownership: **the registry** (`patch.additive.p1`..`p8`, `.stretch`),
**the voice library** (`summed()`, `additiveOf`, `partialOf`; glass, stab and the
melody's additive publish `additive` and read it), both editors; gated by `tests/voices-smoke.mjs`
(the defaults rebuild the shipped partial stack exactly; a drawbar scales its
own partial, stretch moves the upper ratios by `1 + stretch × i`, the
fundamental never moves, a bar at zero sits at SILENCE), `tests/page-boot.mjs`
(Glass shows P1–P5 and Stretch, never a P6; Warm shows none), and, parked,
`tests/pending/additive-render-drive.mjs`.

Contract: a voice publishes the section by carrying `additive` in its
defaults, whose keys are exactly the partials it has plus `stretch`, and its
`controls.additive` lists those same keys — the editor never draws a bar that
moves nothing. Levels are MULTIPLIERS (0–2, default 1) over the voice's own
partial table; `stretch` (−0.1..0.1, default 0) offsets the i-th partial's
ratio by `1 + stretch × i` (zero-based, so the fundamental is fixed). At the
defaults every partial is the literal the voice shipped.

## The Modal engine section (v0.0.177)

Module ownership: **the registry** (`patch.modal.material` enum metal | wood |
glass | bell, `.hardness`, `.damping`), **the voice library** (`struck()`,
`MATERIAL_TABLES`, `modalOf`, `modalTable`, `modalPartial`, `strikeOf`; chimes
and marimba publish `modal` and read it), both editors; gated by
`tests/voices-smoke.mjs` (the defaults rebuild the shipped overtone stack
exactly; material swaps the table; hardness lifts the upper partials by
`1 + (h − 1) × 0.5 × i` with the fundamental fixed and scales the mallet
click; damping divides every partial's ring), `tests/page-boot.mjs` (Marimba
shows the three dials, Soft pluck none), and, parked,
`tests/pending/modal-render-drive.mjs`.

Contract: a voice publishes the section by carrying `modal` in its defaults.
`metal` IS chimes' own table and `wood` IS marimba's, verbatim, so each
voice's default material is the literal it always rang with; `glass` and
`bell` are the two struck objects those did not cover. Hardness (0–2) and
damping (0.25–4, log) default to 1. The membrane kits do not publish the
section (docs/synthesis-programme.md § 5, unit 6, says why).

## The Plucked-string section and its AudioWorklet

Module ownership: **`src/scripts/pluck-kernel.js`** (pure: `createPluckString`,
`definePluckProcessor`, `pluckWorkletSource`, `pluckT60`, `PLUCK_PROCESSOR`),
**the registry** (`patch.pluck.damping` 0–1, `.brightness` 0–1, `.position`
0.05–0.5), **the voice library** (`plucked()`, `pluckOf`, `stringVoice`,
`workletString`, `fallbackString`, `preparePluckString`; `melody.string` and
`arp.string` publish `pluck` and read it), both editors (the Plucked string
section, and the editor chip, which says String rather than Modal for a voice
whose defaults carry `pluck`), `patch-words.js` (the string's own sentence),
and the engine's voice wander (it skips any voice whose VOICES entry carries
`optIn: true`); gated by `tests/pluck-smoke.mjs`, `tests/voices-smoke.mjs`,
`tests/engine-smoke.mjs` and `tests/patch-words-smoke.mjs`.

Contract:

- A voice publishes the section by carrying `pluck` in its defaults; only the
  two Plucked string voices do. Both are `engineType: 'physical'`, category
  `plucked`, and `optIn: true` — an optional VOICES key meaning "only when
  chosen": no genre, preset or starting patch names them, and the wander's
  candidate list filters them out, so the list (and every shipped stream) is
  exactly what it was before they existed. v0.0.316 adds the Organ stab
  (`melody.stab`) to the opt-in voices — see "Genre fidelity (v0.0.316)" —
  and the page's derived voice-rule pool leaves every opt-in voice out too,
  unless the track is on one.
- **The kernel** is a Karplus–Strong loop, `y[n] = x[n] + loss · LP(AP(y[n − M]))`,
  sample by sample, no Web Audio. Damping is the fundamental's T60,
  `8 · (0.2/8)^damping` seconds (`pluckT60`); brightness puts the one-pole
  loop filter's corner between the 8th and the 200th harmonic of the note and
  opens the excitation's own lowpass (with velocity); position combs the
  excitation at that fraction of the period. Tuning is exact at the
  fundamental: the loop filter's phase delay at the note is subtracted and the
  allpass coefficient is solved by bisection for the rest. Every pluck is
  normalised by pre-roll to leave at a peak of 0.62 and never passes ±0.95.
  The same seed is the same pluck.
- **Serving the worklet.** The module is the kernel's and the processor's own
  source text (`pluckWorkletSource()`), joined so the processor receives the
  factory as an argument, wrapped in a Blob URL and handed to
  `ctx.audioWorklet.addModule` once per AudioContext (a WeakMap caches the
  promise). Not `public/`, and not a Vite `?url` import: the same bytes then
  run in dev, in the production build (verified by loading the built chunk
  under node-web-audio-api's AudioWorklet) and in Node, and engine-voices.js
  stays importable by the Node suites with no bundler. Both functions must
  stay self-contained — a helper hoisted out of either is undefined inside the
  worklet. A Content-Security-Policy, if one is ever added, must allow
  `blob:` for worklets or the voice silently takes the fallback.
- **One note.** play() stays synchronous. If the context's module is ready,
  the string is an AudioWorkletNode (processor `ambi4-pluck-string`, mono,
  `processorOptions` `{ freq, damping, brightness, position, velocity, seed,
  start, stop }`) that is silent before `start` (the pluck lands on its exact
  sample), silent from `stop`, and kept for the next note after it ("The phone's
  audio thread"); a
  zero-offset ConstantSource with the same start and stop is the rig's
  source, so teardown and cancel work exactly as for any other voice; a
  makeup of 1.55 into the envelope keeps the worst case at 0.95 × 1.55 ×
  0.166 = 0.244. Otherwise — no `audioWorklet`, no `AudioWorkletNode`, no
  Blob URL, addModule rejected, the node constructor throwing, or simply the
  first note on a context while the module loads — the FALLBACK plays: the
  nylon voice's subtractive pluck (triangle and saw through a falling
  lowpass, a nail click), with damping as an exponential ring of the same
  T60, brightness as the lowpass's opening and the click's level, and
  position as the triangle/saw balance. It never throws. A one-note
  OfflineAudioContext the page makes for a single render (the scope trace,
  the speak-latency probe, Match a sample) therefore always measures the
  fallback; `preparePluckString(ctx)` returns the load's promise for a caller
  that wants to await the string first.
- **The envelope**, both branches: a 3 ms exponential rise from the floor (the
  excitation starts on a noise sample, and nothing may start on a step), held
  while the note is held — the string decays inside the loop — and released
  over `release` when the note ends, or when the string has fallen 60 dB if
  that is sooner. ADSR is honoured in full under a patch. The patch filter
  sits after the envelope (type, cutoff, Q; published open at 12 kHz); the
  string's tone is Brightness, inside the loop, where a filter cannot reach.

## The Squelch section

`patch.squelch` on `bass.acid`. Its defaults are the voice as it was before 27.0 beta 35.

- **`decay`** (0.03..2.5 s, 0.22): how long the filter takes to close. Rangeable.
- **`accent`** (0..1, 0): what a hard note (velocity above 0.78, all of it at 0.92) does to the
  filter: up to an octave further open on each of cutoff and sweep, closed within 0.2 s, and more
  after accents a quarter of a second or less apart. On a slid note it opens the filter and
  strikes nothing. Rangeable.
- **`steep`** (0..1, 0): a second low-pass behind the first: 12 dB an octave at 0, 24 at 1.

Measured by `tests/squelch-render.mjs`. A link that carries the section away from its defaults is
stamped schema 15.

## The Pulse & sync section and its worklet oscillator

Module ownership: **`src/scripts/pulse-kernel.js`** (pure:
`createPulseOscillator`, `definePulseProcessor`, `pulseWorkletSource`,
`PULSE_PROCESSOR`), **the registry** (`patch.pulse.width` 0.05–0.95,
`.ratio` 1–8 log, `.slave` enum `saw` | `pulse`), **the voice library**
(`pulsed()`, `pulseOf`, `pulseSource`, `workletPulse`, `fallbackPulse`,
`bassPulse`, `melodySync`, `preparePulseOscillator`, the rig's `retune`),
both editors (the Pulse & sync section), and `patch-words.js`; gated by
`tests/pwm-sync-smoke.mjs`, `tests/voices-smoke.mjs` and
`tests/patch-words-smoke.mjs`.

Contract:

- A voice publishes the section by carrying `pulse` in its defaults, and
  publishes only the fields it reads: **Pulse bass** (`bass.pulse`) carries
  `{ width: 0.3 }`; **Sync lead** (`melody.sync`) carries
  `{ ratio: 2.5, slave: 'saw', width: 0.5 }`. `pulseOf` carries no field the
  voice did not publish, so a stray ratio on a Pulse bass patch is dropped.
  Both are `engineType: 'subtractive'` (a new oscillator shape, then the
  subtractive filter and envelope), category `synth`, and `optIn: true`
  exactly as the plucked string is: no genre, preset or starting patch names
  them and the voice wander never draws them.
- **The kernel.** One master phase `m` at the note; the sounding slave's
  phase is `s = frac(m · ratio)`, so it runs `ratio` times faster and returns
  to zero exactly when the master wraps — hard sync with the reset on the
  master's period by construction. Mode `pulse` is ratio 1 (a free pulse,
  always a pulse); mode `sync` reads the ratio and plays a saw (`2s − 1`) or a
  pulse (`+1` while `s < width`). Every jump — the saw's wrap, the pulse's two
  edges, the sync reset at whatever height the slave had reached — is an
  event with a height and a sub-sample time, smoothed by a two-sample
  PolyBLEP (`+h/2·τ²` on the sample before, `−h/2·(1−τ)²` on the one after),
  so the output runs ONE SAMPLE late. The mean over one master period is known
  in closed form from the width and ratio (pulse: `(⌊r⌋(2w−1) + 2·min(fr,w) −
  fr)/r`; saw: `(fr² − fr)/r`, `fr = frac(r)`) and subtracted every sample.
  Output is half the centred wave: a 50 % pulse is ±0.5, a saw slave within
  ±0.625, a 5 % pulse peaks at 0.95, nothing passes 1. The master and the
  slave (note × ratio) are each capped at a quarter of the sample rate — a
  large ratio on a high note is capped, never aliased — and the width is kept
  at least one slave step from either end. No randomness: the same dials are
  the same samples.
- **The processor** `ambi4-pulse-osc` declares three a-rate params —
  `frequency` (Hz), `width`, `ratio` — read per sample, so modulation can
  reach Width and Sync ratio without a contract change. processorOptions
  `{ mode, slave, start, stop }`; it counts in FRAMES (rounding
  `currentTime · sampleRate`), so the onset lands on its exact sample; a
  `{ stop }` message on its port moves the stop.
- **Serving it** is the plucked string's mechanism, now one loader for both:
  `workletEntry(ctx, name)` keeps a per-context Map (a WeakMap of Maps) of
  module loads, each from its own Blob URL of its kernel's source text; a
  piece that never plays one never loads it. `preparePluckString` and
  `preparePulseOscillator` return the load's promise.
- **One note.** play() stays synchronous. If the module is ready, the source
  is an AudioWorkletNode with `parameterData { frequency, width, ratio }`
  from the patch; a zero-offset ConstantSource is the rig's source for the
  note's lifetime, WRAPPED so every stop the rig schedules (the note's end, a
  legato glide that holds it longer, a cancel that ends it sooner) is also
  posted to the processor; the `frequency` param is registered with
  `rig.retune`, so a legato glide slides it like an oscillator's. Makeup into
  the envelope 1.25 for the pulse (1 × 1.25 × the bass's 0.204 envelope peak
  = 0.255) and 1.6 for sync (1 × 1.6 × the melody's 0.153 = 0.245), both under
  the per-source ceiling of 0.26. Otherwise — no worklet, a failed addModule, the
  node constructor throwing, or the first note on a context — the FALLBACK:
  for a pulse, the morph dial's shape nearest that width (`3 − |2w − 1|`:
  the square at 50 %, saw-leaning toward either end, a shapeWave
  PeriodicWave); for sync, the slave's shape at the note through a +6 dB
  peaking filter at note × ratio, the nearest a plain oscillator gets to
  sync's peak. It cannot sweep the way a real sync does and does not pretend
  to; it never throws. Width on a saw slave does nothing on either branch,
  and its registry hint says so.
- **The envelopes.** Pulse bass: the saw bass's falling lowpass (f × 6
  nominal, published 390 Hz) and `sustainEnv`. Sync lead: a lowpass sitting
  open at 6 kHz (its filter controls omit `envAmount`, which would do
  nothing) and its published ADSR applied in full even unpatched (decay 0.3,
  sustain 0.7). Both legato.

## A genre of the person's own (v0.0.180)

Module ownership: **the page** (`USER_GENRES`, `genreBySlug`, `saveAsMyGenre`,
`forgetMyGenre`, the Rules panel's save row), storage under prefs `'genres'`
(consent-gated, capped at 50); gated by `tests/page-boot.mjs` (save, the My
genres group, the engine's tag, a fresh draw keeping the ruled pad Off and the
ruled tempo, forget) and, parked, `tests/pending/user-genre-drive.mjs` (the
reload).

Contract: a user genre is a genre JSON of exactly the stock files' shape — the
compiler cannot tell them apart — with `slug` starting `u-` (a prefix no stock
file may use), `name`, `madeFrom` (the stock slug it grew from), `cluster`
copied so it has a mood, and the current patches captured into
`essence.instrumentation.patches`. Saving bakes the panel's overrides in and
clears `settings.genreRules`; the setup playing is a draw of the new genre and
does not change. Forgetting the genre that is playing re-tags the setup with
`madeFrom` and clears `settings.genreRules` too: the overrides were written
against the forgotten genre and would otherwise be read against another
(v0.0.312 kept them; `tests/forget-genre-rules-page.mjs`). A slug is minted
fresh on every Save and never edited, so a link carrying a genre under a slug
this device already holds carries the same genre unless the link was forged;
Rules and Next then follow the device's own copy, which is left as it is. A share link whose origin names a user genre carries the genre itself under
the compact payload's `g` key (v0.0.181, unit 13): the genre JSON, never code,
accepted on arrival only if it is a user genre whose slug the origin names, of
the compiler's shape, and not a slug the stock set holds. The base rebuilds
from it exactly as from a stock file; the genre joins that visit's My genres
(not persisted by arriving — Save as my genre keeps it); the link is stamped
at least 2 (`SHARE_SCHEMA_ROUTED`; higher if anything else in it needs a newer
stamp), and a pre-181 build plays the diff on the defaults, as it does for any
genre it lacks. A link carrying a genre is ALWAYS the compact form (v0.0.190):
the whole-setup form has nowhere to hold the genre, so the size race never
trades it away. (Corrected 2026-11-06; this paragraph said "the latest stamp"
and "the size race still picks the whole setup".)

**Pinned draws (v0.0.319; owner's rule: the same inputs must give the same
music).** The receiver rebuilds a compact link's base with ITS OWN compiler,
so a v0.0.226 link opened on v0.0.317 (whose genre files had moved on) drew
different chords from the same seed. Every compact link now also carries `c`,
the package version that minted it (which compiler drew the base), and `k`,
the base's value at each of `SHARE_PIN_PATHS` in index.astro (root, mode,
timeSignature, bpm, swing, structure, harmony.rhythm, harmony.seed,
repetition, complexity, tracks.melody.motif, then every track's autoThreshold,
state and entersAt) as a POSITIONAL list, null where
the base had none. The receiver lays `k` over its rebuilt base before the
diff, so the diff lands on the base the sender had. The list is every
compiled field that moves with the seed (share-roundtrip measures it over 300
seeds of every stock genre) plus the key's root; the kit also moves, but only
through the metre, so a pinned metre the receiver did not draw recompiles the
base with the metre held (one rng call either way, so no other draw moves)
rather than carrying 3-8 KB of kit. `SHARE_PIN_PATHS` is APPEND-ONLY. No
schema stamp: an older build reads past `c` and `k` and plays the link as it
always did, and a link without `k` (every one minted before) rebuilds
exactly as before. What the pins do not cover is a later build changing a
genre's non-drawn data (its patches, its kit patterns): that is a different
genre under the same slug, and `c` is there for a build that needs to tell.

## A voice of the person's own (v0.0.182)

Module ownership: **the page** (`USER_VOICES`, `syncMyVoicesGroup`,
`applyUserVoice`, `saveAsMyVoice`, `forgetMyVoice`, the editor's save row),
storage under prefs `'voices'` (consent-gated, capped at 50); gated by
`tests/page-boot.mjs` (save, the My voices group, pick away and back with the
ENGINE's voice and patch checked, forget, and a second boot reading the stored
format) and, parked, `tests/pending/user-voice-drive.mjs`.

Contract: a user voice is `{ id: 'v-…', name, voiceSet, voice, patch }` — a
stock base voice and a full patch, nothing the engine has not always played.
Picking one sets the track's voice and stores the patch under that voice;
`tracks[t].userVoice = { id, name }` tags the track for the picker, is a page
field the engine's sanitiser ignores, and rides a share link so the name
arrives with the sound: on arrival (v0.0.183, unit 9) a tag naming a voice the
device has not seen becomes a voice of that visit's own, built from the
arriving voice and patch, listed under My voices and not persisted by arriving;
a tag naming one the device has keeps the device's copy. No schema stamp: the
tag is a page field a pre-183 build carries untouched and ignores, and the
sound is identical either way. The picker reads the tag as the voice's name
while the stored patch equals the saved one, and as "<name> · edited" once a
dial has moved.

## The engine lessons (v0.0.184)

Module ownership: **the page** (`LESSON_CHAPTERS` in
`src/scripts/page/tour-text.js`, `lessonFor` and `openLesson` in `track-editor.js`,
the tour panel in lesson mode, the editor chip as a button); gated by
`tests/tutorial-smoke.mjs` (`readLessonChapters`, `validateLessons`: five
chapters, one per engine, each on a voice of that engine, three or four moves
under the tour's own copy rules, every move naming what to drag, step or
press; a mutation check refuses a chapter on the wrong voice) and
`tests/page-boot.mjs` (every target resolves to exactly one dial in its home
editor on its home voice; pressing the chip opens the chapter with the first
dial highlighted, Next advances, closing ends it and the tour returns).

Contract: a chapter is `{ engine, track, voice, label, steps: [{ target,
text }] }`; targets are selectors inside `.patch-controls` naming one dial by
its `data-field`, prefixed with the editor at run time. A hybrid voice opens
the chapter of the section it publishes (additive before fm). A voice lacking
a chapter's dials refuses the lesson with a line under the dials rather than
a highlight of nothing. The tour's own fourteen steps are untouched.

## The sound-in-mind finder (v0.0.185)

Module ownership: **`src/scripts/sound-finder.js`** (pure; `SOUND_WORDS`,
`wordPairs`, `findSound`, `moveValue`), wired by `src/scripts/page/track-editor.js` as the
`.ve-finder` row under every editor's save row; gated by
`tests/sound-finder-smoke.mjs` (the table's referential integrity: every
voice named exists and exposes every dial named, every word has its opposite,
every tuned set is spoken for and the kit by none; the lookup's laws; a
mutation check) and `tests/page-boot.mjs` (bright + glassy on the melody
puts Bell (FM) with a raised FM depth at the engine; the kit refuses honestly).
Pressing a word applies its answer at once, as Match a sample does (open
question 15); every further word is worked from the sound the first press
found, so moves never pile up, and Undo takes it back. The CLAIMS — that bright is brighter, plucky
shorter to peak, sustained louder at one second, moving more modulated — are
measured in `tests/pending/sound-finder-render-drive.mjs`, parked until the
bridge key returns.

Contract: `findSound(words, voiceSet, { exposes })` answers `{ voice, moves,
why, words }`; the voice is the one most words agree on (ties to the first
word), the moves every chosen word's moves on it that the voice exposes, one
per dial. `moveValue(value, direction, domain)` goes a third of the way to the
end named and never past it, both ends of a span. A word with nothing honest
to say for a set answers no voice and a plain sentence.

## The slider fallback editor is gated (v0.0.188)

Module ownership: **the page** (`window.__ambi4SliderEditor`, a deliberate test
seam on the terms of `window.__ambi4Engine`; `veRange`/`veSelect` carry
`data-field`); gated by `tests/page-boot.mjs` (every stock voice rendered
through the fallback with the seam set, its control layout pinned in
`tests/fixtures/editor-controls-fallback.json`, every control's input or
select carrying its registry hint as its accessible description). The
fallback is the path the page takes when knob.js is missing or throws; until
now nothing could boot it on purpose.

## A hand-written line enters at once (v0.0.194)

Module ownership: **the engine** (`sanitiseSequencer` accepts a boolean `hand`
on any sequencer, emitted only when true so every stored piece reads back
byte-equal; `isActive` lets a track whose state is `on` and whose current
sequencer is manual and hand-written sound from bar 0; `entryBar(track)` on
the engine object says the first bar a track may sound in, null when off) and
**the page** (the typed writers and a grid tapped on a silent track set
`hand`; a compiled genre never does). Gated by `tests/blank-slate-sounds.mjs`
(the built page in jsdom, real DOM events, every `setParams` payload and every
scheduled note recorded: the grid path and the typed path each schedule a bass
and a melody note within one bar of the transport starting, with the pitches
entered). Ruling 7 (bar 0 is pad alone, a forced-on track waits its turn)
still governs every generated track and every stored piece; whether it should
also hold for a hand-written line inside a genre is an open question for the owner. The Blank slate bass
opens on one oscillator with the filter open (his 117), a triangle rather than a
sine so a laptop speaker can carry it; open question 21 asks him to bless the shape.

## The voice rule — the first Now / Chance / Pool (v0.0.195)

> *History, not the current contract: a dated record of what shipped in that version; where it names the Randomise row or `vary.*`, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" is current.*

Module ownership: **the engine** (`sanitiseVoiceRule`; `tracks[t].voiceRule =
{ chance, when, pool, order }`, sparse — present only when set, so every stored
piece reads back byte-equal; `chance` 0..1 or null = follow Randomness at the
old wander factor; `when` bar | section | piece; `pool` an ordered list of
`{ id, weight }`; `order` weight | turn | other. With a rule, `wanderVoices` and
`drawSectionVoices` follow it and nothing else: at each `when` a draw fires
with probability `chance` and picks from the whole pool by weight (the
current voice included, the law the blend always had), by weight among the others (`other`, 27.0 beta 35:
the wander's own draw, so a genre can name what its track drifts between, a
retired voice included: Synthdrive's melody keeps Tines this way), or the next in turn; the draw is ephemeral like the wander, so
`getParams` reports the pick — Now — and `getResolved` the sounding voice.
Touching the rule or the pick drops that track's draw at once, and only that track's. A track with no rule
keeps the pre-v0.0.195 wander and blend to the byte) and **the page** (the
Randomise row's Voice knob is the rule's Chance, with a When selector and a
Pool… button beside it; the Pool editor edits order, weights, membership and
the order law; a legacy `voiceWeights` becomes a pool with Chance 1 per
section the first time it is touched; an explicit pick in the voice picker
holds the rule; Next keeps every rule at Chance 0 and the pick under it;
Blank slate writes Chance 0 and an empty pool on every track; Save as my
genre carries each track's rule in `instrumentation.perTrack`). Gated by
`tests/voice-rule-smoke.mjs` at the engine (Synthwave's melody held on Keys
for 64 bars at Randomness 1 with Organ stab out of the pool, across three
fresh compiles; Chance 1 draws only from the pool; In turn walks the pool;
the legacy blend and the legacy wander unchanged), red on the old engine
for every rule test.

## The rule primitive (v0.0.196)

> *History, not the current contract: a dated record of what shipped in that version; where it names the Randomise row or `vary.*`, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" is current.*

Module ownership: **the page** (`src/scripts/rule-control.js`, pure DOM,
imported beside knob.js and optional like it: `createRule(host, spec)` mounts
one rule as three layers — Now, Chance with its When, Pool — with
`layerShown(level, layer)` deciding which open at the global level (`simple`
= Now, `advanced` = + Chance, `expert` = + Pool, stored as the preference
`settings.ui.level` and set by `#rule-level` on the Advanced tab) and a
"more" button opening the next layer in place whatever the level; a mark on
Now says something is set beneath; `poolSummary` and `chanceSummary` say a
pool and a chance in words). The voice rule is mounted on it: Now is the pick
(a press goes to the row's picker), Chance is the Randomise loop's Voice knob
mounted into the primitive's slot, When and the pool summary with its Edit…
are the primitive's, and the ids `voice-rule-when-<track>` /
`voice-rule-pool-<track>` are kept. Gated by `tests/rule-control-smoke.mjs`
(the module in jsdom: levels, expand, summaries, the wired callbacks) and
`page-boot` (the melody editor's rule has three layers, the level select
opens and hides them, "more" opens Pool in place, the Chance layer holds the
dial). Every later rule (chords, motif, groove, arp, kit, walks, ladder,
blocks) mounts on this module and nothing else.

## A spread dial prints its live value (v0.0.198)

> *History, not the current contract: a dated record of what shipped in that version; where it names the Randomise row or `vary.*`, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" is current.*

Module ownership: **knob.js** (`setLive(v)` in range mode also writes "now
X" into a `.knob-live` span nested in the label — nested so the readout stays
`children[2]` and the click-to-type input `children[3]` — and puts "now X"
into aria-valuetext; null hides it and the span reads as drifting again).
Gated by `tests/knob-gesture.mjs`. The page already feeds every spread dial
(globals, track rows, patch dials) from `getResolved()` at 4 Hz; nothing
changed there.

## The recipe (v0.0.199)

> *History, not the current contract: a dated record of what shipped in that version; where it names the Randomise row or `vary.*`, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" is current.*

Module ownership: **recipe.js** (pure; `RECIPE_FIELDS` in canonical order,
`recipeFromParams`, `recipeToText` / `recipeFromText` round-trip) and **the
engine** (`getRecipe()` = the recipe of `getParams()`, `applyRecipe(recipe)`
= `setParams` of its fields; no rng, no behaviour). Gated by
`tests/recipe-roundtrip.mjs`: the text round-trip, the schema's own field
discipline, a same-seed rebuild of every stock genre (byte-identical), and the
secret-layers table — per layer, does the recipe carry the realised choice —
pinned in `tests/fixtures/recipe-secret-layers.json`, which a layer may enter
and never leave. Every later rule flips its row there in the same commit.

## The auto ladder per track (v0.0.200)

> *History, not the current contract: a dated record of what shipped in that version; where it names the Randomise row or `vary.*`, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" is current.*

Module ownership: **the engine** (`tracks[t].autoThreshold`, 0..1, sparse —
unset means the registry's constant, so nothing stored moves;
`autoThresholdFor` reads the param first; `getResolved` reports the
effective value; `AUTO_THRESHOLDS` exported), **the compiler** (perTrack
pass-through, like voiceRule), **the page** (the Line-up's "Joins at" dial
through buildRulesModel → readGenreRulesForm → diffRuleOverrides → Apply;
"joins at N %" in a track's live row while on Auto) and **the recipe**
(`tracks.<t>.autoThreshold`, so the secret-layers table names the ladder).
Gated by `tests/auto-ladder-smoke.mjs` and page-boot.

**A genre's Auto track gets in (open question 50, 2026-12-18).** The ladder's
energy (`ladderEnergy`: 0.55 x section intensity + 0.45 x complexity) reads a
genre's complexity, which is its chord colour, so a genre of plain triads sat
low whatever it asked for: Minimalism's Auto percussion never entered in 96
bars, and under a Drone (one flat section) Bossa's and Deep House's Auto arp
never played. `compileGenre` now checks every track the genre puts on Auto
WITHOUT a rung of its own: where the drawn arc never climbs to the registry
rung, it writes `tracks[t].autoThreshold` at the top quarter of that piece's
own energy swing (a drone: its one level, so the track joins at its staged
entry), never at or below what the arc reaches with Energy at zero, so the
calm end stays calm. A rung the genre writes (perTrack.autoThreshold, the
"Joins at" dial) is its word and is left alone: Machine Tools pins its texture
at the floor 0.36, which keeps its sound exactly as it was (its texture waits
for a build a drone never makes) until the owner rules. No draw, so the rng
stream every genre compiles from is untouched.

**Enters (27.0 beta 5).** `tracks[t].entersAt`, whole bars 0..16, sparse,
built-in tracks only: how many bars into the piece the track may first sound,
over its staged turn (`STAGE_BARS`: pad 0, bass 1, melody 2, texture 3, arp 4,
kit 5). It binds On and Auto alike; an Auto track also waits for its rung, and
steps written by hand on a track that is On still start at once. The genre's
word is `perTrack.*.entersAt`, the Line-up's "Enters" dial, on the Recipe sheet
and in the recipe. Lofi Beats, Downtempo, Deep House, Soul Groove and Acid Jazz
set it on the kit, which used to come in last. A share link carrying one is
stamped schema 6: an older build drops it in silence. `tests/feel-smoke.mjs`,
`tests/share-roundtrip.mjs`.

## The bass groove as a rule (v0.0.203)

> *History, not the current contract: a dated record of what shipped in that version; where it names the Randomise row or `vary.*`, the current contract is the section "v0.0.275 — the Randomise row dissolves into the dials themselves (D8)" is current.*

Module ownership: **the engine** (`sanitiseGrooveRule`; `tracks.bass.grooveRule
= { now, chance, when, pool, order }`, bass only and sparse — absent, every
draw `buildBassGroove` makes is the one it always made, so no stored piece and
no frozen reference moves). `now` is `{ feel, articulation, anchor, cells }`:
feel `held | mixed | staccato` (the gate table), articulation `even |
longShort | shortLong | holdOne` (the length cycle over the pulse spine),
anchor `kick | own` (lock to the kit's low lane, the old law, or keep the
bass's own stride with a kit playing) and cells, up to two of `and | push |
pickup | straddle` (the figure each hung offbeat cell takes, cycling; `[]` is
no offbeat; how MANY cells hang still follows Energy). `buildBassGroove({
choice })` makes every draw it always made and lets a named field replace
the draw, returning the realised four as `groove.choice`. `chance` null is
Auto, the engine's own law whole (every restatement — a new section, a moved
energy band — draws afresh; When and Pool are not consulted); 0 holds the
choice for good; above 0 is the odds of a pool redraw at each `when` (bar,
section — the default — or the piece's first statement), the choice held
across restatements in between. `pool` is an ordered list of grooves (any
subset of the four fields, plus `weight`), drawn by weight or in turn;
empty holds. `now` rules the first statement of a performance and the next
bar after any edit that sends a different one; writing down the groove
already playing restates nothing. Every change lands at a bar's plan, never
mid-note. `getResolved().tracks.bass.groove` is the live Now; `getRecipe()`
names the rule always — no rule is reported as Auto with the realised
OPENING groove as Now, which a Blank-slate rebuild opens on at any seed and
replays to the byte at the same one), **the compiler** (perTrack
pass-through on the bass, like voiceRule), **the recipe** (`Bass groove
rule: now mixed/longShort/kick/and chance auto when section order weight pool
empty`, round-tripped) and **the page** (the bass editor's Groove rule under
its Randomise row: Now is four pickers — Feel, Lengths, Anchor, Offbeat —
following the live groove, and a pick holds (Auto becomes Chance 0); Chance
is a dial from Auto through Hold to 100 %, with When; Pool is an inline list
with Add what plays, ▲▼, ×, weights and By weight / In turn; Next keeps a
held groove; Blank slate writes Chance 0 and an empty pool; Save as my genre
carries it). Chance is NOT rangeable, for Loop chance's reason: it is already
a probability rolled afresh at every When, and its left end is two named
positions (Auto, Hold); the dial says so under the dials on a sideways drag
(until 2026-10-23 it drew a span and handed the engine NaN, read as Auto).
Gated by `tests/groove-rule-smoke.mjs` (12 checks, 11 red on the
old engine — the twelfth, a held rule never consulting its pool, is a guard)
and page-boot's groove block (red on the old page); the secret-layers row
`bassGroove` is named.

## The walking bass

Three sparse numbers, bass only, 0..1, absent for 0: `tracks.bass.walking` (the
chance each chord is walked rather than grooved), `walkingSlide` (how often a
walked chord's last beat is a semitone from the next root) and `walkingSkips`
(how often a beat gains a short note before it). A genre writes them in
`perTrack.bass`; in Rules they are the bass row's Walk dial, and Slide in and
Skips under the Line-up's "more". They are on the Recipe sheet and in the
recipe, and a share link carrying one is stamped schema 7.

Three more, the same way, are a player's turns (`walkTurns`): `walkingHolds` (a
pair of beats is one long note), `walkingGhosts` (a beat is followed by a damped
pluck of its own note) and `walkingTriplets` (two quick notes run into the next
beat). Each has its own draws; a link carrying one is stamped schema 9. A walked
note's length and timing vary with the bass's Randomness, and not at 0.

`src/scripts/walking-bass.js` is the line, pure and seeded (fetched with
`listening.js` through `players.js`, apart from the page's first scripts); `walkedEvents` in
the engine says where it goes and `nextChordFrom` what it is heading for.

- **The line.** A chord opens on its root. Its last beat comes to the next
  chord's root from a scale step away, a semitone (always, at Slide in 100), or
  that root's fifth. Between them, notes of that chord's own scale (`scaleOf`,
  so a written chord walks its own), mostly by step and one way at a time,
  inside `BASS_RANGE`. No note repeats except a root across a change. On a chord
  longer than a bar, every second downbeat may be the root, third or fifth.
- **The figure.** `walkingFigure` (sparse, 0..1) is how often a walked bar keeps
  to the piece's figure. `makeFigure` draws it once a piece, from the bass's seed:
  a climb through the rungs root, third, fifth, sixth, seventh of whatever chord
  is sounding, never a rung twice running; its way down, played in every second
  bar of a chord; and the beats its own short notes follow, each at the odds
  Skips gives (note source `walk-figure`). A figure bar takes no other skips.
  A bar shared by two chords plays the start of it on each. Where the next root
  is new, the last beat leads into it by a semitone as often as Slide in says.
  The bars that leave the figure walk freely, and are three times likelier to be
  the last of a four. No lick is stored: the rungs are the chord's.
- **The beats** are the metre's pulses: two in 6/8, three in 7/8.
- **The next chord** may be later in the bar, next in the loop, the loop's first
  chord again (no variation changes it), or the opening of the bar a repeat goes
  back to. Under Jam it is not known, so the line returns to its own root.
- **Sound.** Notes stop short of the next (gate 0.85), at one level, with 2 and 4
  of 4/4 a little up. Swing, Timing and Dynamics apply as they do to the groove.
  So do the feel and lengths a groove rule names; the ones the engine only drew
  do not. Density does not: a walked chord has every beat.
- **No draw.** The groove is still planned under a walked chord, and the line's
  choices are hashed from the bass's own seed, so turning Walk up or down moves
  no other note. At Variation 0 a chord is walked the same way each time.
- **Precedence.** Steps written in the bass grid play as written.
- **Jam.** When the chord moves mid-bar the walked notes still to come walk the
  new one from its root, on the beats they had.

Gated by `tests/walking-bass-smoke.mjs`, `tests/figure-smoke.mjs` and
`tests/walking-bass-page.mjs`.

## The bass pattern

One bar written by the piece, played over and over (`bass-pattern.js`, gated by
`tests/acid-house-smoke.mjs`). Fields on `tracks.bass`, all sparse; absent, nothing moves:

- **`pattern`** (0..1): how often a bar plays it. A bar that does not is the bass's usual one.
- **`patternNotes`**, **`patternOctaves`**, **`patternColour`**, **`patternAccents`**,
  **`patternSlides`** (0..1): the share of the sixteenths that sound; of those notes, the
  share an octave up, the share on another note of the scale (the second and seventh most
  often, and no more than two such notes in a pattern), the share struck hard, and the share
  that slide. The first step is always the root.
- **`patternChanges`** (0..1): every fourth bar, the chance that one thing in it moves, such as
  a note, an accent or a rest. No more than two steps differ from the bar before.

A slide ties its step into the next note, so the voice glides with no new strike, whatever the
track's Glide. An accent is velocity 0.95 against 0.7. Notes last 0.55 of a step. The pattern is
set against the chord's root, in the piece's scale, and comes from the bass's own seed, so a
rebuilt piece has the same one. Note source `pattern`. Rules: Line-up "more", Bass pattern.
A link that carries one is stamped schema 15.

## Loosening up

`params.loosens` (`{ from: 0..1, bars: 0..32 }`, sparse, `null` clears;
`cleanLoosens` in `src/scripts/ending.js`; genre field `essence.loosens`, in Rules
Opens at and Loose after, beside Intro and ending) is the share of its randomness
a piece opens with, and the bars after its last playing track comes in at which it
has it all. The share rises with the square of the bars gone, so the start holds.
A track switched off is not waited for, and one switched on moves the end. The
share multiplies:

- every track's Randomness;
- the odds that a walked bar leaves the figure, slides in, skips (off the figure),
  holds, ghosts or runs triplets, and that the bass answers a gap;
- the odds that a track moves to another sequencer tab (so fills too, except that
  a fill always hands back, and a chain runs as written);
- the odds that the melody develops its cell or takes a new one.

At 1, or absent, nothing is drawn or scaled. A link carrying `loosens`,
`walkingFigure` or `fromBass` is stamped schema 13. Gated by
`tests/figure-smoke.mjs`.

## Taking turns

`tracks.X.plays` (0..1, sparse, built-in tracks; in Rules each Line-up row's
Plays) is the share of the bars a track on Auto plays. It replaces the energy ladder
for that track: `autoThreshold` is not read. Off, On and a section that names
the track still win. `params.turns` (`{ min, max }` bars, whole fours from 4 to 32,
sparse, `null` clears; `cleanTurns` in `ending.js`; genre field `essence.turns`,
in Rules Turns) is how long a turn lasts, 4 to 12 where unsaid.

`src/scripts/turns.js` chooses. Every track with a `plays` is in until the last of
them has had its `entersAt` and the chord loop has come round. Then the players are
chosen again at the end of each turn, which always falls on a phrase of the loop
(four bars) and never runs across the loop's start; longer turns are likelier. Each turn
owes each track its share of the bars. The ones owed most play, with a little
luck, as many as the shares add up to, so one comes in as another leaves. No
track rests for more than two of the longest turns unless its share is under a
quarter, and at least two tracks play, counting those On.

The draws are hashed from the bass's seed, so a setup without `plays` is the piece
as it was. On the page a track on Auto that is not playing has "rests" beside
its name (`data-rests`, from `getResolved().tracks[t].active`), and its tooltip
says how much it plays. A link carrying `plays`, `turns`, `phraseForm` or
`leansIn` is stamped schema 14. Gated by `tests/turns-lead-smoke.mjs` and
`tests/walking-bass-page.mjs`.

## A tune in phrases

`tracks.melody.phraseForm` (one to eight letters A to D, sparse, `null` clears)
is the order of the melody's phrases, four bars each, laid along the piece from
the end of its intro. `src/scripts/lead-line.js` writes each bar from the melody's
cell, by rule; no tune is stored:

- **A letter** is a way of saying the cell: A as it is, B its notes backwards, C
  upside down, D both. The same letter again is the same line over the chords there
  now. The cell moves on once the form has been sung through, as the motif rule says.
- **Bars go in pairs**: the cell, each of its notes on the chord under it, then a
  shorter bar that goes on from its last note to a held one. An asking phrase stops
  on a chord note that is not the root. The form's last phrase ends on the root, on
  the first beat of the next bar where Leaves free gives one.
- **`tracks.melody.leansIn`** (0..1, sparse): how often a note is led into, half a
  beat early, by the scale's next note, a tone or less away. It always resolves, which is where
  a blues scale's third and flat fifth come in. Density scales it.
- A phrase keeps one octave. Listens moves these notes in time, not in pitch.
  A manual melody grid, a held melody and Dissonance work as they do elsewhere.

Gated by `tests/turns-lead-smoke.mjs`.

## A melody scale, bars left free and a chord rhythm

Three sparse settings, absent for off (`null` or 0 clears one). A genre writes
them in its `perTrack` row; in Rules they are Melody scale and Chord rhythm under
the Line-up's "more", and the melody row's Leaves free. They are on the Recipe
sheet and in the recipe, and a share link carrying one is stamped schema 9.

- **`tracks.melody.scaleCents`**: 2 to 24 ascending numbers in 0..1200, cents
  above the KEY note. The melody moves by steps of that scale whatever chord is
  under it, and ends each phrase on a note within a quarter tone of the chord
  where there is one. Its notes carry a fractional `midi`; a MIDI file rounds
  them to the nearest key. Named scales are `MELODY_SCALES` in `melody-scales.js`; the name is
  never stored. `blueNotes`, which this replaced in 27.0 beta 17, still opens:
  above 0 it is `[0, 300, 500, 600, 700, 1000]`.
- **`tracks.melody.restBars`** (0..3): bars with no melody at the end of every
  four. The phrase's closing note moves to the last bar that is sung.
  A melody whose own entry falls inside a phrase sings what is left of that one.
- **`tracks.melody.fromBass`** (0..1, sparse): how often a new cell is made from
  the bass's figure (`cellFromFigure`): its beats and climb, or its way down
  against the bass's climb, one note held over two beats and one note early or led
  into. In its own scale the melody sings each rung on the nearest step. Above 0,
  every bar's cell also moves whole to where it starts on a note of its chord.
  With the bass off the figure is still there. A cell the genre names plays as
  written.
- **Intros.** `harmony.intro` (a string of written chords, bars divided by `|`,
  8 bars at most, sparse) plays from bar 0 before the loop or song form starts; who
  is playing is each track's `entersAt`. In Jam the player's chords go first.
  Genre field `chordLanguage.intro`.
- **Endings.** `harmony.ending` (`{ chords, slows }`, sparse; `src/scripts/ending.js`)
  is what `finish()` plays: from the next barline the written bars, the whole band
  going on over them, then the last bar's chord struck once by every track playing
  (note source `closing`). The chord is on the pad, or the arp or the melody where
  the pad is off. `slows` (0..0.5) lengthens the beats of the bar before it. The
  fade starts 1.5 s after the last chord, and never later than half the fade.
  Absent, the closing bar is the tonic on pad and bass, as it was. Genre field
  `chordLanguage.ending`. Gated by `tests/ending-smoke.mjs`.
- **`perTrack.*.spreadSteps`** (0..16 bars, genre only): the track's spreads hold a
  value for that many bars, then jump to another from anywhere in the span. It compiles
  to `driftShape: 'step'` and `driftBars`; 0 or unset leaves them drifting. In Rules it
  is under the line-up's more, Spreads.
- **`perTrack.*.spreadShape`** (`rise`, `fall`, `swell`, `cycle`; genre only): with `spreadSteps`
  (up to 32 bars), the track's spreads sweep together over that many bars in place of jumping.
  It compiles to `driftShape`. A pass begins at its own start, so a 16-bar rise is at its lowest
  in bar 1 and its highest in bar 16; before 27.0 beta 35 it came round a bar early.
- **`o` in a kit mask** is a hit tied on to the next step: an open hat, on a kit that has one.
  In Rules a step on the High row goes from rest to hit to open.
- **Live marks.** `getResolved().tracks[t].now` holds pan and timing (the latest note
  drawn), glide, passingNotes and, on the arp, gate and phase, each null until a note
  has used it; `getResolved().kinds` holds the kit sounds struck this bar. Reading them
  opens no walk, so watching a piece never changes it.
- **`perTrack.*.sitsOut`** (0..1, genre only): the chance a compiled piece has the
  track off. One draw a track that asks, after every other draw. Three tracks play
  at least: short of that the ones with the lowest chance stay in, except at 1.
  The tracks left take the earliest of the genre's `entersAt` bars, in their order,
  and one that sits out has `entersAt` 0, so it plays as soon as it is switched on.
  No stock genre uses it: a track that comes and goes inside the piece is `plays`.
- **Players who listen.** `tracks.melody.listens` and `tracks.bass.walkingListens`
  (0..1, sparse) are how often each takes notice of the other. Both write their bar
  first, then `listening.js` revises it before a note is sent. The bass revises
  nothing while the melody is off or has yet to come in. A heard melody note
  takes the bass's timing when struck with it, is a chord note when it is the first
  of a chord, and steps off a pitch a semitone (in any octave) from the bass. On a
  heard beat the bass drops its short notes and plays softer under the melody, and
  plays louder with a pickup (`walk-answer`, at most two a bar) where there is none.
  Hand-sequenced grids are never changed. The draws are the bar's own: 0 is the
  piece as it was. Gated by `tests/listening-smoke.mjs`.
- **`tracks.pad.stabs`**: one to four step masks (`x-----x---------`, a
  character a sixteenth, up to 20), a bar each, in turn. The pad strikes the
  chord sounding at that step, short, in place of holding it. Swing applies.
- **`tracks.pad.strum`** (0..120): milliseconds between one note of a chord and
  the next, low to high; a `stabs` strike off the beat runs high to low. The chord
  stops as one.

The stock genre **12-Bar Blues** (slug `blues`) is a melody in AAB phrases, in the major
and minor blues scales mixed, and a chord rhythm, with written chords (the slow-change
and quick-change twelve bars, equally likely), a walking double bass that
always plays and a swung acoustic kit. Kit, melody, arp and pad take turns.
**Slow Blues** (`slow-blues`), the same band at 48 to 60 bpm, is not offered in the picker; links to it play. No melody is
stored in either: the notes are drawn like any genre's.

Gated by `tests/blues-smoke.mjs` and `tests/blues-page.mjs`.

### Acid House

The stock genre **Acid House** (slug `acid-house`). What makes it that, and where each rule
comes from. All of it is a field in Rules; no pattern is stored.

- 118 to 128 bpm, straight, one minor chord, Phrygian or Aeolian. The tempo
  is from a founding player's own account, 128 slowed to 120
  (https://daily.redbullmusicacademy.com/2012/12/dj-pierre-interview). The two modes are our
  choice: dark, with the flat seconds and sevenths the lines lean on.
- One sixteen-step bass pattern: mostly the root, octave jumps, a few flat seconds, sevenths and
  thirds, some rests, accents and slides on chosen steps (producers' guides, and programming notes
  for the silver bass box of 1982). It repeats, and changes a step or two now and then.
- The performance is the filter. Cutoff, resonance, envelope and decay climb together for
  sixteen bars and fall back as the next part begins. That shape is our choice: players turned
  the knobs by hand, to no fixed length.
- **Squelch** was checked against published measurements of that circuit and the source of an
  open emulation of it. A slide has a time constant of about 12 ms and strikes nothing. An accent
  is louder, opens the filter further, closes it within 200 ms whatever the decay, and builds up
  over accents that come close together. The filter falls 18 to 24 dB an octave.
- The drum machine: kick on every beat, clap on 2 and 4, open hat between the beats, shut
  hats on sixteenths. Every eighth bar is a fill, and every second one leaves the kick out.
- Nothing plays a tune. A short minor chord, struck off the beat, comes and goes, and so do the
  drums. The bass never leaves.

Gated by `tests/acid-house-smoke.mjs`, on 24 seeds and eleven ways of breaking it.

## An arp figure in a genre

`essence.process.arpFigure` is `{ rate, pattern, octaves, steps }`, `steps` a mask
of 1 to 16. It compiles to the arp's Manual settings, the mask repeated to fill
its sixteen steps, with no draw; absent, the arp stays on Auto. Rules shows it in
the Line-up's "more", Arp process. The stock genre **Phase Music** (`phase-music`)
is one figure with `arpPhase`; its percussion, off until turned on, is three hand-drum
patterns. `essence.process.arpGate` is the arp's gate. `arp.phase`, `arp.gate`, `arpPhase` and
`arpGate` each take a number or `{ min, max }`, walked a step a bar like any spread; the
phase copy's lag is a running sum, so a wandering phase never jumps. Gated by `tests/genre-rebuild-coverage.mjs`.

## The band instruments

`bass.double` and `percussion.acoustic` play
`modal-kernel.js` in an AudioWorklet: every harmonic of a string, and every mode
of a drum, is a sine wave with its own two-part decay, over short bands of noise
for the finger or stick. `modal-models.js` holds the numbers. The string, the kick's beater
and the hats were fitted to CC0 recordings with `sample-match.js`'s ruler, listed there with
their sources; the kick's skin, the snare and the finger are set by hand. No
recording is in the repository. Both are opt-in, so no other genre's voice
wander draws one.

The bass publishes `pluck`: Damping 0.4 and Brightness 0.5 are the instrument as
measured. `grain` in its model is each measured pitch's own mix of harmonics, and
every pluck varies by the spread measured between plucks of one note. The kick is
tuned to 46 Hz, lower than the drum recorded.

**The bass's attack.** The string opens itself in the kernel (`rise`), along half a cosine
lasting `adsr.attack` plus 3 ms, every mode starting near rest, and its amp envelope is at its
level from the first sample (`open` in `adsrEnv`). An exponential attack does nearly all its
climbing in the last millisecond or two, and on a 40 to 120 Hz wave that alone was a click: no
step between samples, so the step law passed it, but -39.5 dB of the note above 4 kHz as it
started. It is under -54 now, in single notes and across a walk's cut-offs. The other modelled instruments keep the
exponential attack. The string has no modes above 4 kHz: what was measured there was noise.

**The snare** is a 14-inch drum tuned low and damped. Its lowest mode is 178 Hz, inside the
165 to 233 Hz a drum-tuning maker gives for a 14-inch snare, and the upper modes, 276 Hz to
905 Hz, are over in 50 to 120 ms. Six bands of noise an octave apart are the wires; their top
is 40 dB down in 140 ms. The one measured from a recording had its loudest mode at 1223 Hz, its lowest at 372 Hz, and
wires that rang 360 ms.

`pluck.finger` (0..1, 0.3) scales the finger's noise: three bands from 115 to 560 Hz, dulled by two
poles (`dark`), over in about 20 ms, a little higher and shorter on a higher or harder note. At
0 the worklet is sent no noise at all. The kit publishes `strike`:
`vary` (0.6) is how far one hit differs from the next in place, ring, pitch and brightness;
`bury` (0.4) how often the kick's beater stays in the head, a shorter, drier note; `buzz`
(0.12) how loudly the snare's wires answer a bass note, which they do only while percussion
plays on this kit. The bass's Randomness also spreads how loud each walked note is. A walking line keeps to `WALK_RANGE`
(MIDI 28 to 47), its roots in the bottom octave. The kit has no `shape1`: its sounds are not
oscillators. `prepareVoices(ctx, tracks)` fetches the kernel before the first bar;
until it is there, or with no AudioWorklet, a plain stand-in plays.

**Noise.** On the kits built from oscillators `source.noise` (0..1) scales the noise
layers and nothing else: at 1 the kit is as built, with its pitched skins, and at 0 a sound
that is all noise (a hat) is silent. On `percussion.acoustic` it is a balance, stored 0..2:
0 is the skin alone, 1 the drum as measured, and from 1 to 2 the modes fade out as the noise
takes over their loudness, until at 2 no mode sounds. The dial halves it, so 1 reads 50% and
2 reads 100%. 1 has always meant the drum as measured, so no stored patch, spread, routing
or link needed changing. The registry row says it with `over: 2`: the sanitiser admits up to
`over`, the voice clamps to its own top, and a dial's own scale is still `domain`. A dial
used as a modulation source is read on `domain`, so it stops rising at the middle; Match a
sample searches 0..1.

**Noise type.** `source.noiseType` (`white`, `pink`, `brown`; White is the kit as built) is on
every kit. Each stop is 3 dB an octave darker than the last, measured from the colour a
layer was built in, so a layer built pink goes brown and then darker. The burst or band is
raised to stay as loud to an ear. It does not touch the snare's rattle, nor the electric
guitar's Pick noise, which has its own section and its own source. An older build drops the
field and clamps noise to 1, so a link that carries either is stamped schema 12.

**One drum's dials.** `strike.bury` is read on a lane whose kind is `low`, and `strike.buzz` on the
built-in snare lane, `mid`. The kit editor draws each only on a tab where it acts, and neither
on Common (`ONE_DRUM` in `track-editor.js`); `vary` is on all of them. A value stored for the
whole kit still plays, and the drum's tab reads it.

Gated by `tests/band-instruments-drive.mjs` and `tests/onset-render.mjs` in a browser,
`drum-dials-page` and `voices-smoke`.

## The modelled instruments

`epiano` (melody, pad and arp; Electric piano) plays `tine-kernel.js`
in an AudioWorklet: a tine and its tonebar, each with its own decay, a second
mode for the ping, and the tip's swing past a magnetic pickup. Every overtone of
the note comes from that last step, so a harder strike barks and the bark
mellows as the swing dies. A tremolo pans it, on one clock for every note.

`drawbar` (melody, pad and arp; Drawbar organ) plays `organ-kernel.js`: nine
drawbars in 3 dB steps on wheels that never stop (a note's phase is the clock's),
percussion on the 2nd or 3rd harmonic, contacts that close raggedly (the key
click), a scanner chorus, a valve amplifier and a rotating speaker, off, slow or
fast. It is built from the instrument's published workings, not fitted: no
recording with a licence this project accepts was found. The pad plays it with
the 5⅓′ drawbar eased and no percussion. It is not the Organ stab: that is six
sines and a filter, and by `sample-match.js` the two are 25% alike, no more than
the stab is like Keys. Each note has its own amplifier and speaker, so a chord does
not growl as one.

`electric` (melody, pad and arp; Electric guitar) plays `electric-kernel.js`, and
is an experiment: no genre names it. A pick pulls one of six strings aside and
lets go; a magnetic pickup hears each overtone by how far the string moves above
it; the tone controls, a valve and a paper loudspeaker follow. The pitch holds
still: no bend, no vibrato. The string and pickup were fitted to a CC0 archtop
guitar's bare lead (`electric-kernel.js` names it); the amplifier and speaker are
from published curves, and no recording has checked them.

`instrument-dials.js` holds every dial of such a voice once, as
`[default, low, high, how]`. The registry makes the rows of the section from it
(`patch.tine.*`, `patch.organ.*`,
`patch.electric.*`), the voice publishes the defaults, the editor draws one dial a
row, and `patch-hints.js` holds the words. The defaults ARE the instrument as
tuned: the electric piano's and the guitar's were fitted, by `sample-match.js`'s ruler, to a tine electric piano
recorded under CC BY 4.0 (`tine-kernel.js` names it) and to that guitar. No recording is in the
repository. What is not a dial is listed at the head of the kernel.

`instruments.js` is the lazily fetched module: one processor for all the
kernels, each from its own source text. A kernel is `{ run(left, from, to,
right), off? }`; it plays its first moments once in silence to set its own level,
so a dial changes the colour and Level the level. `instrumentNote` in
`engine-voices.js` puts it through the voice's envelope and filter. The voices
are opt-in: no genre or preset names one and the voice wander never draws one.
`prepareVoices` fetches the module before the first bar; until it is there, or
with no AudioWorklet, a few sine waves stand in.

The words of every patch dial are in `patch-hints.js`, fetched with the editor:
a first visit does not download sentences it cannot show.

Gated by `tests/instruments-smoke.mjs` (the kernels) and
`tests/instruments-drive.mjs` (the voices, in a browser).

## The kit's variant schedule and fills as rules

Which kit tab plays each bar was a Markov walk over the tabs' weights, and the
Energy fill (`kitFillVariant`) one more tab with a solved weight — odds nobody
could read as a rule. Now a percussive track may carry two sparse rules over
its step grid's tabs, each `{ chance, when, pool: [{ tab, weight }], order }`
(the voice rule's shape; `tab` is a 0-based index into `sequencers`):

- `variantRule` — which tab plays. Chance 0 holds the tab playing; `null`
  follows the tabs' own By weight / In turn order (the old law, to the
  byte); a number redraws from the pool at each When — `bar`, `section` (the
  first bar of each section) or `piece` (once, the first bar the kit sounds) —
  by weight (the whole pool, the playing tab included) or in turn. An empty
  pool holds.
- `fillRule` — a one-bar visit that always hands back to the tab it
  interrupted. Chance is never null (0 is no fills); When is `bar`, `section`
  (the LAST bar of each section) or `piece` (once, into the second section);
  the pool is the tabs a fill is drawn from, and a tab in it plays only as a
  fill — every variant draw, ruled or weighted, steps over it. Never on the bar
  a fill has just handed back.

Neither rule's Chance is rangeable, for Loop chance's reason: it is already a
probability rolled afresh at every When (a span would be a chance of a chance),
and its left end is named positions (Auto, Hold / Off). The kit and fill
Chance dials say so under the dials on a sideways drag.

Module ownership: **the engine** (`sanitiseTabRule`: sparse, field-by-field
merge, null clears, pools pruned to the tabs that exist, sanitised after the
list; `advanceByTabRules` in `advanceSequencers`, reached only when a fill rule
is set or the variant rule has a chance of its own, so an unset or null-chance
rule keeps every stored piece and the frozen reference byte-identical;
`getResolved().tracks.percussion.fill` while a fill plays; `getRecipe` names
an unset variant rule as `chance null`), **the compiler** (`kitBankRules`
reads a bank back as the two rules — a compiled Energy fill reads 20 % at 0.75
and 50 % at full, the rate `kitFillVariant` solves its weight for; perTrack
pass-through so Save as my genre carries them; the compiled kit itself is
unchanged), **the recipe** (`tracks.percussion.variantRule` / `fillRule`,
text `chance <n|weights> when … order … pool <tab:weight,…|empty>` with tabs
counted from 1, and the sequencers' weights now lifted with each tab so
"chance weights" names its odds) and **the page** (two rules on
`rule-control.js` under the percussion grid's tab strip, shown once there are
two tabs: Now is the tab playing / the fill tab, Chance a dial, When the
primitive's, Pool an inline editor — tick, weigh, ▲▼, by weight or in turn,
Back to Auto; a Variant with its own chance hides the By weight / In turn and
weight controls it supersedes; Blank slate holds the first tab with no fills;
Next keeps a held Variant and a fill set to Off). Gated by
`tests/kit-rule-smoke.mjs` and page-boot.
## Chords as written

Module ownership: `src/scripts/written-chords.js` (pure: the symbols, the
quality table, the scale arithmetic), the engine (what a slot may hold, and
playing it), the compiler (`chordLanguage.chordsAs`), and the page (the Rules
chips and the chord editor).

By default every chord is stacked from the piece's mode, so in C ionian "VI7" is
Am7. A genre whose `essence.chordLanguage.chordsAs` is `'written'` means what
its symbols say: VI7 is A7, bII7 is Db7, V7b9 has its flat ninth. Absent or
`'scale'` is the old reading, byte for byte.

- **The symbol**: an optional b or # (or ♭ ♯), a numeral and a suffix. The
  numeral counts the MAJOR scale in every mode, so bVI is always eight semitones
  above the tonic. Upper case has a major third, lower case a minor one.
  Suffixes: none, 6, 7, maj7 (M7), 9, maj9, 13, 7b9, 7#9, 7b5, 7#5, m7b5 (ø7),
  dim7 (o7), sus4, 7sus4. `parseWrittenChord` reads one, `writtenChordFault` says
  in words why one cannot be read (a lower-case 7#9 is refused: its #9 is its own
  minor third), `writtenSymbol` writes one back. In a loop an unknown suffix is
  refused, never flattened.
- **The param**: `harmony.seed` slots are `{ degree, extension, root, quality }`.
  `root` is 0-11 semitones above the tonic, `quality` an id in
  `CHORD_QUALITIES`; `degree` (0-6) must be the numeral `root` lies on, or a
  semitone from it. A slot whose root or quality is not usable keeps its degree
  alone, and a loop is written whole or not at all. Up to `HOOK_MAX_WRITTEN` (16)
  slots, against 8 for the scale's chords, so `harmony.voicing` takes 16 too. Any
  mode can play a written loop, so none is refused or parked. `degree` and
  `extension` are what a build without this plays: the scale's own chord there,
  with the link stamped schema 7 so that build says it is older.
- **The chord's scale**: `chordScale(mode, root, quality, degree)` is seven
  strictly ascending steps inside an octave, indexed from the tonic's step like
  any mode: the chord's tones on degree d, d+2, d+4, d+6 (its ninth on d+1, its
  sixth or thirteenth on d+5, a sus4 on d+3), and the mode's notes between them,
  each moved to the nearest free semitone only where a chord tone has taken it.
  VI7 in ionian is [1, 2, 4, 5, 7, 9, 11]. Steps may lie below 0 or above 11.
  Degree arithmetic is unchanged everywhere; only the list it indexes differs. A
  mode without seven notes plays a written loop in its parent (`writtenBase`):
  major pentatonic in ionian, minor pentatonic in aeolian, blues in dorian,
  whole tone in the lydian dominant, the octatonic in seven of its notes.
- **Playing it**: pad, bass, melody, arp, texture and added tracks read the scale
  of the chord at their own beat (`scaleAtBeat`), chord length in beats included.
  The pad and arp sound every tone of the symbol: Complexity does not widen it
  and a hand-set voicing's +1 / -1 adds or drops one tone. The bass's fifth is
  the symbol's own. A cadence over a suspended chord rests on the fourth. The
  closing chord is a tonic triad, major or minor as the loop's own chord on the
  tonic is.
- **The loop's changes**: a mutation that would walk the mode picks another chord
  of the loop as established; the diminished steer and the stand-ins
  (`modeNumerals`) do not apply. A chord played to Jam sounds as a written
  chord too, whatever the loop is. `getResolved().hook.written` lists the chords
  sounding.
- **The page**: Rules has "Chords: from the scale / as written" above the
  progressions; written chords and substitutions are chosen in three parts
  (accidental, numeral, colour). The chord editor reads and writes the same
  symbols while the loop is written. The override is `genreRules.chordsAs`. New
  genre, from blank, starts as written. Its I IV V I is the same notes either way
  while Complexity is low enough for triads (it compiles there); turned up, the
  scale's chords widen to sevenths and the written ones stay triads.

Gated by `tests/chords-as-written-smoke.mjs` (every symbol in every mode, then
the notes the engine publishes) and `tests/chords-as-written-page.mjs` (the
chips, the editor, Save genre and a share link, read at the engine).

## Chords from a song form

Module ownership: `src/scripts/chord-changes.js` (pure: the rules, the limits,
the words for what is wrong), the engine (chord lengths, playing the form,
making the next chords), the compiler (the first chords) and the page (the Rules
panel). A genre whose chords are written may hold a skeleton and six rules with
odds in place of its loops:

    chordLanguage.changes = {
      parts: { A: [{ chord: 'I', bars: 2 }, ...], B: [...] },   up to A to D
      order: 'AABA',                                            up to 8 letters
      odds: { plagal, prepare, minor, tritone, passing, climb },   0 to 1
      shortest: 1 | 0.5,
      fresh: 'pass' | 'section' | 'piece' }

It is read only where `chordsAs` is `'written'`; the grammar's rows and
substitutions are then kept and not played. Absent, every draw is what it was.

- **The rules** are M. J. Steedman's, "A Generative Grammar for Jazz Chord
  Sequences", Music Perception 2(1), 1984, 52-77. M. Rohrmeier, "The Syntax of
  Jazz Harmony", Music Theory and Analysis 7(1), 2020,
  https://doi.org/10.11116/MTA.7.1.1, is the later account of the same
  dependencies: a chord prepares the one after it. On screen they are To the IV,
  Lead-ins, Minor lead, Slide in, Passing and Climb, in this order:
  - `plagal` (his rule 2): a chord without a seventh becomes itself and the major
    chord a fourth above, half its length each.
  - `prepare` (3a): the bars before a chord with a seventh become the dominant
    seventh a fifth above it, then the bars before that, backwards, each step at
    the odds, five chords at most. `minor` (3b) makes one a minor seventh, never
    two running. It never takes a dominant's own last bar, nor a part's opening
    chord whole.
  - `climb` (6): the end of a plain major chord of at least three steps becomes
    its ii7 and iii7.
  - `tritone` (4): a dominant seventh whose next chord is a fifth below becomes
    the one a semitone above that chord, or a minor seventh there when the next
    is a minor seventh. The next chord must still be where it was, so in a chain
    at most every other one moves.
  - `passing` (5): the last step before a chord a tone above becomes the
    diminished seventh between.
- **Limits**: every rule divides or replaces time inside one part, so a result
  always fills the form's bars and a run always ends. A part played again in the
  same order is the same chords again that time round. A form is at most 64 bars,
  or 32 with half bars. Four differences from the grammar: rule 2 leaves a chord
  with a seventh alone (it keeps its time, so that it can lead on); a dominant
  the rules have divided says its seventh only in its last step, as his rule 1
  has it; an untouched one keeps it throughout; and what stands in for a
  dominant before a minor triad is still a dominant.
- **Lengths**: a written `harmony.seed` slot may hold `bars`, from 0.5 to 16 in
  halves. A loop whose slots all do may be `CHANGE_SLOTS_MAX` (64) long; any other
  written loop stays at 16. `harmony.rhythm` and `harmony.beats` do not apply to
  such a loop (a slot without `bars` in one takes the rhythm's). A chord that
  begins half way through a bar begins on the beat nearest the middle, the later
  of two: beat 3 of 4/4, beat 3 of 3/4, beat 4 of 5/4. Twelve bars are twelve
  bars in any metre. `getResolved().hook.bars` lists them.
- **The param**: `harmony.changes`, sparse by `hookRule`'s law (null clears, an
  unusable value keeps the stored one). `harmony.seed` is the set the piece opens
  on; the compiler makes it from a stream of its own seeded by ONE draw, after all
  the genre's other chord draws. The engine makes the rest from another stream,
  seeded by one draw as the form begins, so no other track's draws move.
- **When new chords come**: always when the form comes round. `pass` is every
  time, `section` the first time after a new section has begun, `piece` never. A
  section change never cuts a form short. Mutation, the bank, recall and
  `hookRule` do not act on a form; `harmony.voicing` still does. A re-roll of the
  pad or bass and a new `harmony.seed` also wait for it to come round
  (`getResolved().hook.waiting`), and with every track on Hold nothing changes.
- **Keeping the place**: a change of key strikes the same chord again in the new
  key and the form goes on. Under Jam the form's clock runs on while the band
  follows the player, by chords or by melody, so the band rejoins it where it
  would have been. A walking bass (`nextChordFrom`) leads into the next chord
  across half bars and into the first chord of the next time round, which is made
  early when a line asks for it.
- **Links**: a link with a form, or with chord lengths, is stamped schema 8. An
  older build says the link is newer, then plays the opening chords round and
  round, each for the piece's chord length; above sixteen chords it writes a loop
  of its own.
- **The page**: beside "Chords: as written", "Chord loops / A song form". The
  override is `genreRules.changes`, null for the loops again. The chords last made
  are shown bar by bar and follow the engine; Make new chords stores a new
  `harmony.seed`. An edit in the chord editor keeps the lengths by position and
  clears `harmony.changes`, so the edit stays. Write a tune refuses a form: its
  tunes are at most eight bars that repeat.

Gated by `tests/chord-changes-smoke.mjs` (the rules over thousands of seeds,
Steedman's published examples, then the notes the engine publishes) and
`tests/chord-changes-page.mjs` (a form entered by hand, read at the engine).

## The chord loop as voiced (Reconstructible Ambi4)

Module ownership: **the engine** (`sanitiseHarmony` → `harmony.voicing` and
`harmony.hookRule`, both sparse — absent unless set, an explicit null
clears, an unusable value keeps the stored one — so every stored piece reads
back byte-equal and `tests/audio-reference.mjs` does not move); a genre may ship a rule as `chordLanguage.hookRule`, which the compiler
passes through as `harmony.hookRule` — Lofi Beats does, v0.0.316). NOW is
`harmony.voicing`: per hook slot `{ inversion: 0–2, extension: -1/0/+1 }`,
one to eight slots (sixteen for a written loop, 64 for one that says its lengths); it is laid onto the loop when the hook is established
(no draw, so a piece that sets one consumes the same randomness as one that
does not) and a changed one is adopted at the next pass boundary — that
pass's one change, never mid-loop; a slot past its end keeps the loop's own,
and when set its extension wins over the seed numeral's suffix. CHANCE is
`harmony.hookRule = { chance, when, pool, order }`: `chance` 0..1, or null =
`hookMutationChance()` (Repetition, the pre-rule law); `when` pass (every
time round the loop — the hook's finest grain, so not `bar`) | section (only
the first pass after a section change) | piece (one roll at establishment);
0 holds the voicing for good — no mutateHook and no bank recall. POOL is
`pool`, up to sixteen `{ voicing, weight }` drawn by weight or in turn; a
move with an empty pool is the engine's own — a `bankHook` recall when the
cycle says one is due, else one `mutateHook`. With a rule set, the pre-rule
section recall and recall cycle are replaced by the rule; with none, they run
to the byte. `getResolved().hook` reports the loop as it is SOUNDING —
`{ index, degrees, voicing }`, mutation and draws included — and
`getRecipe()` always names `harmony.voicing`: the set Now, else the loop as
established (root position, the seed's colour), which a rebuild at the same
seed replays exactly), **the recipe** (`Chord voicing: root 1st+ 2nd-` — one
token per slot, the inversion and + wider / - narrower — and `Chord loop
rule: chance <n|auto> when <pass|section|piece> order <weight|turn> pool
<voicing xW; …|empty>`, both round-tripping through text) and **the page**
(the Voicing rule on `rule-control.js` under the chord cards, with the
primitive's new `whenOptions` / `whenHint` / `pool.summarise` hooks: Now
opens a per-chord editor — inversion and colour per chord, Keep what is
playing, The loop's own — and a colour edited there is written into the typed
loop's numeral too, so the cards, the text field and the engine agree; a
typed or widened chord rewrites a set voicing's colour; Chance is a knob, Auto
at the left detent then Hold then 5 % steps, and NOT rangeable — it is
already a probability rolled afresh at every When (a span would be a chance of
a chance) and its left end is two named positions; a sideways drag says so
under the dials rather than refusing in silence; When is each time round /
section / piece; Pool… opens an editor with Add what is playing, Add the
Now, weights, ▲▼, Remove and by weight / in turn. A rule back at Auto, each
time round, with an empty pool is dropped, so Auto is the pre-rule law
exactly. Both fields are stated on every push, so a preset or link without
them clears them; Next keeps a held loop rule (Chance 0) and its voicing;
Blank slate writes Chance 0 and an empty pool). Gated by
`tests/hook-voicing-smoke.mjs` (sanitiser; Chance 0 holds 24 bars where
the no-rule control moves; a first-inversion Now changes every bar's bass
note; a changed Now lands on a pass boundary; Pool in turn alternates
exactly; When section never moves a drone; explicit nulls play the no-rule
stream; the recipe names and rebuilds it — 8 of 11 red on the old engine,
the three green being the control and the two byte-identity checks),
page-boot (three layers, its own When, each edit asserted at the engine) and
the secret-layers row `hookVoicing`, now named. Not in it: degree
substitution as Now (the chords themselves are the seed's, edited by the
cards), pool entries that carry degrees, and a drag-to-reorder pool.

## The melody's motif as a rule

Module ownership: **the engine** (`sanitiseMotif` / `sanitiseMotifRule`,
melody only, both sparse — present only when set, so every stored piece reads
back byte-equal. NOW is `tracks.melody.motif = { steps, beats, lengths, shape
}`: the cell the piece OPENS on — scale steps from the chord root (its contour
and its leap), onsets and lengths in beats (its rhythm), shape one of rise /
fall / arch / dip / own; at most 16 notes, sorted by onset. CHANCE is
`motifRule.chance` with `when` phrase | section | piece — the probability a
NEW cell is drawn at that moment; null is the old law (a new section draws a
new or recalled cell, a hook recall brings its paired cell back), 0 holds the
cell for good and a reset (metre change, re-roll) comes back to Now. There is
no `bar`: a cell changes only at a phrase boundary. POOL is `motifRule.pool`,
an ordered `{ id, weight }` list over developMotif's ops (repeat, transpose,
displace, invert, retrograde) that bars 1–3 of every phrase draw from by
weight or take in turn (bar 0 is always the plain statement); null is the
engine's own mix (`defaultMotifOpWeights(repetition, complexity)`, exported),
an empty list states the cell plain. `establishMotif` always makes
buildMotif's draw, named cell or not, so naming the cell the seed would have
drawn replays the piece to the byte; `getResolved().tracks.melody.motif` is
the cell playing now; `getRecipe()` names the cell the piece opened on when
none was set), **the compiler** (perTrack pass-through, like voiceRule),
**rule-control.js** (`whenOptions` / `whenHint` for a rule whose moments are
not bar/section/piece; `pool.words` for what an empty or null pool means),
**the page** (the Motif rule in the melody editor, under its Voice rule: Now
follows the playing cell and a press keeps it as yours at Chance Hold; Chance
is a knob with an Auto detent; Pool edits in place; Next keeps a held rule;
Blank slate writes Chance 0 and an empty pool; Save as my genre and the Rules
form carry it; Chance is NOT rangeable, for Loop chance's reason, and says so
on a sideways drag — until 2026-10-23 it drew a span and stored its middle;
every push states motif / motifRule as null when unset, since
the engine keeps a stored one otherwise) and **the recipe**
(`Melody motif: <shape> steps … beats … lengths …`, `Melody motif rule:
chance <n|auto> when … order … pool <op:w,…|empty|auto>`). The typed melody
is the special case of the same fields: a hand-written cell at Chance 0 with
an empty pool is that line, stated verbatim over the chord for the whole
piece — the typed tool itself still writes a pinned sequencer. Gated by
`tests/motif-rule-smoke.mjs` (12 checks, 11 red on the old engine) and
recipe-roundtrip's secret-layers table (`motif` named).

## The walk as a rule (v0.0.216)

Module ownership: **the engine** (`tracks[t].walkSeed`, `tracks[t].walkHold`,
`seededWalkDraw`, the recipe's `walks`). Every spread (min–max) dial walks
inside its span on a bounded reflecting walk keyed `track:param`; until now
every step drew from the piece's own rng, so a rebuild at another seed
wandered elsewhere and nothing could say where a dial stood.

- `walkSeed` — sparse, an unsigned 32-bit integer (`WALK_SEED_MAX`). Set, the
  track's walks leave the piece rng for their own path: each step's draw is
  `seededWalkDraw(seed, key, position)`, a pure function of the seed, the walk
  key and where the walk stands, so the same seed walks the same path at ANY
  rng seed. Unset, nothing moves — an unseeded walk draws from the piece rng
  exactly as before, and `tests/audio-reference.mjs` does not move.
- `walkHold` — sparse, up to 64 param halves of walk keys (`level`,
  `patch.keys.filter.cutoff`) whose walk stands still where it is.
- `getRecipe().walks` — the live position (0–1) inside every min–max walk, by
  the dial's address in track order, named only while the engine runs (a stopped
  engine's last positions are nobody's next ones; `start()` begins every
  performance on fresh walks). `@global` spans are not recipe fields, so their
  walks are not either. `applyRecipe` lands the positions at the next
  barline, never mid-bar; a seeded walk rebuilt from them walks on along the
  very same path, an unseeded one steps on from the rebuild's own rng.
- The secret-layers ratchet's `walks` row is named. Gate:
  `tests/walk-seed-smoke.mjs` (6 checks, all red on v0.0.215).

**Their controls (27.0 beta 4).** `walkHold` is the tiny dial's Never.
`walkSeed` is Path, in the editor's "What moves each spread" (behind more): a new
path each Play, or the same one, with its number to type. `driftBars` is Spread
length in the same place, shown only while the track's shape is not Drift, which
has no pass to time. `start()` now also begins every shaped spread afresh
(phase, held Step value, ping-pong direction), or a seeded Step took another
path on the second Play. `tracks.texture.swing` has the same Swing dial as the
other tracks (Per instrument): it moves the steps of a written texture grid. A
pad has no step to swing and a kit no pitch to slur, so `tracks.pad.swing` and a
kit's `mono`/`glide` stay without a control: the engine never sounds them.

## The arp's phase process (v0.0.217)

The TODO's verdict on Minimalism was that its surface was right and its
PROCESS was missing: the engine could vary material (a bounded walk) and
recall it (the hook bank), but not transform one fixed cell in one direction,
audibly, on purpose. This is the first process: phase shifting, used in minimal music since the 1960s.

- **Param.** `arp.phase` — how many percent slower a SECOND copy of the arp's
  own figure runs than the first, 0.1–10. Sparse: absent unless set, and 0 or
  null removes it, so the default arp, every other genre and every stored
  piece are byte-identical (audio-reference moved for Minimalism alone).
- **What plays.** Every lead arp note gets a copy, in the lead's own rhythm
  (same mask or lane, same gate), 0.8 of its velocity and mirrored in pan. The
  copy has fallen `lag = phase% × beats played` behind; wrapped at the
  figure's length (`sequence.length × stepBeats`), that lag is `shift` whole
  steps plus an `offset` under one step. The copy plays the lead's note from
  `shift` steps earlier, `offset` beats late. So the onset gap grows a little
  every bar, wraps at a step as the copy falls one more note behind, and after
  the whole figure the two are back in unison. The position is continuous at
  every step boundary (an offset of one whole step at shift n IS shift n+1 at
  offset 0), and it is counted in beats, so a tempo change moves the gap in
  seconds but not the process's place in the figure.
- **Why a copy and not a per-track tempo offset** (the TODO's candidate a):
  phasing is two copies of the SAME figure drifting against each other. An
  arp running slow against the pad, bass and kit is not phasing, it is an arp
  out of time with the band.
- **Nothing changes while it sounds.** Copy notes are ordinary notes with
  their own envelopes; nothing already sounding is moved or cut. A copy whose
  offset carries it past the barline is sounded early in the next bar (never
  clamped onto the barline, never into a closing bar). A mono arp has room for
  one note and plays no copy, by the same rule as the 0.85-complexity octave
  doubling. A re-roll of the arp, start(), or turning phase off puts the
  process back in unison. The lag keeps advancing under a repeat bracket: a
  process is a clock, not material (as the pad's swell).
- **Pattern 'random'** has no fixed figure, so its copy is a rotation of a
  random draw: allowed, but it is not phasing. Minimalism's arp is `up`.
- **Readout.** `getResolved().arpPhase` is `null`, or `{ percent, lagBeats,
  steps, figure }` — where the process stands at this bar's downbeat, `steps`
  being the lag in notes of the figure (wrapped), `figure` its length. The
  'note' event of a copy carries `phase: true`.
- **Genre data.** `essence.process.arpPhase` (percent) — compiled straight to
  `arp.phase` with no rng draw, so every other draw is unmoved. Minimalism
  ships 1.5: at 120 bpm and quarter-note arp steps (its usual auto rate) the
  copy falls one note behind in about half a minute. A genre's process is
  shown and entered in Rules, the Line-up's "more" → Arp process (v0.0.317),
  with the same dial, range and wording.
- **UI.** The Arpeggiator panel's Phase dial, 0–10 in tenths, beside Octaves
  and Gate (a dial like them since the v0.0.217 merge; the branch built a
  slider before v0.0.210 turned the arp's sliders into dials), applying to
  whatever figure is playing. The line under the dials says "Phase: off", or
  "Phase: 1.5% slower copy · 1.4 of 3 notes behind" live from
  `getResolved().arpPhase`. The page states `arp.phase` (null when unset)
  on every whole-settings push, like the genre tag, so a phase never rides
  along under a genre that did not ask for it.
- **Recipe.** `arp.phase` ("Arp phase"), so a rebuilt piece phases too.
- Gated by `tests/arp-phase-smoke.mjs` (8 checks, 6 red on the v0.0.202
  engine): the onset gap is predicted to the microsecond for every lead note
  over 24 bars, rises 40 ms a bar and wraps; the copy's pitch is the lead's
  from `shift` slots earlier and goes 0 → 1 → 2 notes behind and back to
  unison; copies crossing a 7/8 barline land in the next bar; mono and unset
  play no copy; setting 0 stops it; every other genre compiles no phase key.
- Next, not built: the ADDITIVE process (Glass — one note of a fixed cell
  added or removed every N repetitions, in order), the TODO's candidate b.

## Registers FOLD, they never clamp (after v0.0.220)

A pitch that leaves its track's register is brought back by OCTAVES, keeping
its pitch class — `foldIntoRange(midi, lo, hi)` in the engine, the rule the
melody's band has always followed. A clamp puts the note on the range edge,
which is the same pitch whatever the chord. Up to v0.0.220 the arp clamped at
96: at high Complexity (three octaves of the chord, an octave wander, and the
0.85 doubling) the top of every run piled onto 96 — measured as the tonic C
over every Bossa V7.

- Arp: `ARP_LOW`..`ARP_HIGH` (36–96). The lead note, the phase copy and the
  doubling all fold. A doubling that folds back onto its own note (any lead
  note in the top octave, 85–96) is DROPPED, not struck twice at one pitch.
- Texture (67–108) and user tracks (24–108) fold the same way. Pinned pitches
  are never folded: a stated note plays as stated.
- Bass folds its chord root into `BASS_RANGE` and picks its fifth and octave
  pop inside it (open question 54); the pad voices upward from octave 3.
- Gated by `tests/arp-range-smoke.mjs`: every stock genre at Complexity 0.95,
  six seeds each — every arp note's pitch class inside its chord, none out of
  range, none struck twice. Red on v0.0.220 (870 foreign notes, all on 96).
---

# Cinematic voicing pass — genre data only

The owner on Cinematic: "it frankly sounds much more like most of the other
Ambi4 tracks than anything you would call Cinematic" — the v0.0.29
blind-identification test failing for one genre. `tests/cinematic-identity-smoke.mjs`
measures seven things film-score ambient is recognised by, over twelve seeds
of all twelve genres, and showed it sitting inside the pack on most of them.
The pass is DATA ONLY (`src/data/genres/cinematic.json`); no engine or
compiler code moved, so every other genre compiles byte-identically.

| measure | what it reads | v0.0.220 | after | other genres' edge |
| --- | --- | --- | --- | --- |
| span | p95−p5 sounding semitones of pad/bass/melody/arp, time-weighted | 27.9 | 40.7 | 30.4 |
| outer | share of sounding time below C3 or from C5 up | 0.16 | 0.50 | 0.16 |
| mediant | share of chord changes whose root moves a third | 0.28 | 0.74 | 0.30 |
| swell | section-intensity range (max−min) | 0.52 | 0.56 | 0.51 |
| lowPerc | share of percussion hits on the low lane | 0.50 | 1.00 | 0.50 |
| melodyBeats | median melody note, beats | 1.06 | 1.36 | 1.23 |
| barsPerChord | bars per chord change (reported, not held) | 4.4 | 9.0 | 23.4 (drones) |

What changed, and which measure each answers:

- **Register (span, outer).** The strings pad and the flute line each sound
  an octave up (`source.octave: 1` in their patches) over the unmoved sub
  bass: a low pedal under high strings and a high solo line, hollow in the
  middle, instead of three tracks stacked in the octave around middle C.
- **Harmony (mediant, barsPerChord).** Every seed is a third-relation loop
  (`i VI i III`, `i VI iv VI`, `I iii I vi`, plus the epic `i VI III VII` and
  the Lydian lift `I II vi I`); the `VI → iv` substitution that turned a third
  into a fourth is gone. Harmonic rhythm is mostly 8 bars a chord (4 and 16
  the rest); `extensionBias` 0.3 keeps the voicings triadic.
- **Form (swell).** The energy arc leans on `build` (0.55): a 32-bar
  crescendo from 0.2 to 0.85 intensity and its release.
- **Drums (lowPerc).** Cinematic moved from the grammar path to the KIT path:
  three low-lane-only grooves (one boom a bar, two, and a pickup into the
  next bar) on the hand voice pitched down to a long, dark boom. The kit's
  `autoThreshold` is 0.45, so at the genre's complexity it only switches on
  in the top of a swell — the drums arrive with the climax. (At Energy 0.75
  and up the compiler adds its usual fill tab, a mid-lane crescendo run on
  the last beat; that is the one place a non-low hit can appear.)
- **Line (melodyBeats).** The lower complexity (0.25 compiled) puts the
  motif builder on its calm onset gaps, so the solo line breathes in
  crotchets and longer.

Cinematic stays in HIDDEN_GENRES (the test asserts it): this pass is to make
it worth his listening again, not to publish it.
## Retired voices (27.0 beta 35)

`src/scripts/retired-voices.js` holds `RETIRED_VOICES`, by voice set, each id with the
voice to use instead (or null), and
`isRetiredVoice(voiceSet, id)`; the engine re-exports both and the page reads
them from there. Adding an entry is the whole change. A retired voice keeps its
entry in `VOICES`, its label and its editor, so a genre, link, preset or saved
piece that names it plays and shows it as before. It is left out of:

- the engine's voice wander. The draw is still made over the whole bank, so the
  rng stream and every other landing stand; one that lands on a retired voice
  takes the next voice in the bank. A track's own pick is always a landing. A
  genre keeps a retired voice by naming it in that track's `voiceRule.pool`:
  Synthdrive's melody (and Machine Tools', once turned on) has the eight it always drifted between, `order` `other`,
  which spends the same draws and lands the same;
- every picker, unless the track has chosen or is sounding it (the same rule as
  a voice a person hides); the picker's description then says it is an older
  sound, and "Use X instead" when the list names one. Also New…, the Line-up's voices, the Pool and a rule made from the
  bank, Match a sample, and the Hidden list;
- the sound finder: `findSound(..., { offered })` skips its row for the row's
  `or`. A voice still offered today has an `or` where the seven
  expected next would leave a word with no answer.

`tests/retired-voices-smoke.mjs` and `tests/retired-voices-page.mjs` run as
shipped and again with those seven in the list.

## New… — categories and starting patches (TODO "Factory, edited and your own", step 3)

Module ownership: **`src/scripts/engine-voices.js`** (data only; the engine is
unchanged), wired by `index.astro`'s New… chooser; gated by
`tests/new-voice-smoke.mjs`, `tests/voices-smoke.mjs` and `tests/page-boot.mjs`.

- `VOICES[track][id].category` — every voice carries one of
  `VOICE_CATEGORIES` (`keys`, `wind`, `brass`, `strings`, `plucked`, `mallets`,
  `voice`, `synth`, `noise`, `nature`, `drums`), labelled by `CATEGORY_LABELS`.
  It is what a listener calls the sound, not how it is made: Upright is
  plucked although subtractive, Bell and Marimba are mallets although FM and
  modal. No voice is brass yet; the Instrument door shows only headings a
  track uses.
- `starting-patches.js`: `STARTING_PATCHES[id] = { door, engine, name, words, hosts, patch }` —
  `door` `synth` (subtractive, fm, additive, modal) or `noise` (white, pink,
  brown); `hosts` maps a voice set to the existing voice that plays it, which
  must BE that engine and have a dial for every field `patch` sets. Each patch
  is complete for the sections it names, so it is sent after clearing the
  host's stored patch (`patches: { [t]: { [host]: null } }`) and what plays is
  exactly it. Subtractive is a plain open sawtooth (shape 2, OSC 2 off, filter
  12 kHz with resonance and envelope at their floors) — Blank slate's init
  patch (his 117) with a saw instead of a sine. The colours are Coloured noise
  with its weather off, the band four octaves wide, measured at about 0, -3 and
  -6 dB per octave across 125 Hz-8 kHz.
- `startingPatchFor(voices, voiceSet, id)` returns `{ voice, patch }` (a copy) or null
  when that set has no host — the kit has none for any synth engine, the
  colours only on the texture, Additive only on the melody. A retired host offers
  nothing, so Additive has its own voice, `melody.additive`: six sines, no click.
- The page: New… is the last entry of every voice picker (`__new`, never a
  voice id). Instrument picks a stock voice exactly as the picker does; Synth
  and Noise pick the host, park any edit of it under Edited, set the patch at
  the engine and open the editor, and the picker reads "New subtractive ·
  edited" while that start is what plays. Sample is shown disabled, and says
  you cannot play your own recordings yet.
- Next: the ADDITIVE process (Glass), the TODO's candidate b — built in
  v0.0.223, below.

## The arp's additive process (v0.0.228)

The second process, additive structure: a fixed cell to which
one note is added every N repetitions, in order, until the whole figure
sounds. Where phase transforms the figure's TIMING against itself, this
transforms its LENGTH, in one direction, audibly, on purpose.

- **Param.** `arp.additive = { every, mode }`. `every` is a whole number of
  repetitions, 1–16 (`ARP_ADDITIVE_MAX`); `mode` is `'grow'` or
  `'grow-shrink'` (`ARP_ADDITIVE_MODES`). A bare number is shorthand for
  `{ every }`; a partial naming only one field keeps the other; nonsense keeps
  what was there. Sparse like `phase`: absent unless set, and `0`, `null` or
  `every < 1` removes it, so the default arp, every genre and every stored
  piece are byte-identical (audio-reference unmoved). It serialises after
  `phase`.
- **What plays.** The figure is the arp's own sequence for the bar (pattern
  and octaves over the chord, length L). The process starts on a cell of two
  notes, positions 0-1 of the figure. Each arp grid slot — sounded or a rest,
  a rest is a place in the cell — plays the next position of the cell; after
  `every` complete repetitions of the cell the next note is added: 1-2,
  1-2-3, … 1-…-L. Then `'grow'` holds the full figure for its `every`
  repetitions and starts again from two notes (the process's wrap, as phase
  returns to unison); `'grow-shrink'` takes notes away again one at a time,
  L-1 … 2, and climbs again. A cell changes only at a CELL boundary, never
  mid-repetition; the cell runs continuously across barlines. Rhythm,
  velocity, gate, pan and octave wander are the arp's own and unchanged — the
  process replaces only WHICH figure note a slot plays.
- **Deterministic.** `planArpAdditive(state, slots, length, every, mode)`
  (`arp-additive.js`) is pure and draw-free: one bar's slot → cell map from the state at
  its first slot. No rng draw anywhere, so every other stream — every other
  track, and the arp's own rhythm and mask — is unmoved (the smoke compares a
  whole Minimalism piece with and without it, to the byte, everywhere but the
  arp's pitches).
- **A clock, but the arp's clock.** Like phase it advances under a held or
  repeated plan. Unlike phase it counts repetitions the arp actually plays: a
  bar the arp is silent, or gives to the melody's answer, adds nothing. A
  figure that shrinks under it (a thinner chord) clamps the cell to the new
  length. A re-roll of the arp, start(), or turning it off restarts from two
  notes. Changing `every` or `mode` mid-process keeps the cell where it is.
- **Nothing changes while it sounds.** The process picks the pitch of a note
  before it starts; it never touches a sounding note.
- **With phase.** The two coexist: the phase copy phases against the CELL —
  its shift wraps at the cell's length, and it plays the note of the cell
  `shift` places earlier — so it can never reach outside the notes the lead
  is playing. Coexisting is not the same as sounding well together, which is
  why no genre ships both (below).
- **Readout.** `getResolved().arpAdditive` is `null`, or `{ every, mode,
  cell, figure, repetition }` — the cell's length, the figure's, and which
  repetition of the cell is playing at this bar's downbeat (`cell` null
  before the arp has played a bar under it). An additive lead 'note' event
  carries `cell` (its position) and `cellLength`.
- **Genre data.** `essence.process.arpAdditive` (`{ every, mode }`) compiles
  straight to `arp.additive` with no draw. **No stock genre sets it;
  Minimalism keeps phase alone.** Both processes on one arp blur each other:
  phasing is heard as a copy drifting against an UNCHANGING figure, and the
  additive process changes the figure under it every few bars, so the ear
  loses the drift and the copy's shift has to wrap at a cell that keeps
  changing length. The engine has one arp, so there is no second track to put
  the additive process on cleanly. It is opt-in, on the dial, for any genre.
- **UI.** The Arpeggiator panel's Additive dial (0 off, 1–16 "every N"),
  beside Phase, and a Shape select ("Grow, then again" / "Grow, then shrink")
  that shows only while Additive is on (progressive: off is one dial). The
  line under the dials reads "Additive: off", or "Additive: a note every 4
  repetitions · 3 of 6 notes" live from `getResolved().arpAdditive`. The
  page states `arp.additive` (null when unset) on every whole-settings push,
  like phase.
- **Recipe.** `arp.additive` ("Arp additive", json).
- Gated by `tests/arp-additive-smoke.mjs` (10 checks, 9 red on the v0.0.222
  engine; the tenth pins that an unset arp carries no cell): the planner and
  the engine's note stream match an independently written reference slot for
  slot over 24 bars in both shapes, every cell position sounds the figure's
  note at that place, a cell never changes mid-repetition, the process is
  identical under four rng seeds, a whole piece with it on differs only in
  the arp's pitches, the phase copy stays inside the cell, null stops it, and
  no stock genre compiles it. `tests/page-boot.mjs` types into the dial and
  picks the Shape and reads both off the ENGINE.

## Opt-in saturation (v0.0.254)

TODO.md "Later — saturation on track and master" and "Default-sound
improvements that are actually cheap": a tape/console-style waveshaper with a
Drive amount on the master and on every track. Deterministic DSP, a few nodes,
no download.

- **Params.** `drive` (top level, the master) and `tracks.<id>.drive` (any
  track, user tracks included): a number 0–1. **Sparse**: 0, null and
  absence are the same value and none of them is stored, so a piece that
  never turns a Drive up reads back byte-identical. A sent number clamps and
  replaces; null or 0 clears; junk (a string, a boolean, a `{min,max}` span)
  keeps the stored value. Not rangeable (registry rows `master.drive` and
  `track.drive`, `rangeable: false` — the first rows outside the patch
  namespace): a drive that wandered bar to bar would pump the tone, and a
  span played as its midpoint would be a lying control. Both dials refuse
  the sideways drag and SAY why, as Simple's Tempo does.
- **No nodes at 0.** `buildGraph` and `createTrackChain` are untouched. A
  stage is built lazily the first time its Drive goes above 0 on a live
  context, and the graph of a piece at 0 is node-for-node and edge-for-edge
  today's (`tests/saturation-smoke.mjs` compares the whole recorded graph,
  voices included). `tests/audio-reference.mjs` is unmoved.
- **Where.** The master stage sits between `master` (the headroom trim) and
  the glue compressor, so the compressor and limiter still catch what it
  adds; oversample `'4x'`. A track's sits between its `input` and its `tone`
  filter, so the track's own brightness rolls the new harmonics off as tape
  does; oversample `'2x'` (a track stage is one of up to six).
- **The curve.** `y(u) = tanh(u + b) − tanh(b)`, `b = 0.12`, over `u ∈ [−8,
  8]` in 4097 points (odd, so 0 is a sample). tanh is the smooth odd
  saturator (odd harmonics); the bias flattens the two half-waves at
  slightly different heights, which is the even, "warm" second harmonic.
  Strictly monotonic, `y(0) = 0`, the halves mirror within 25%, and flat at
  both ends so the shaper's clamp past ±1 adds no corner. A 10 Hz high-pass
  on the wet path takes out the DC the asymmetry makes.
- **The level law.** Drive `d` pushes a reference sine of peak −30 dBFS
  (`DRIVE_REFERENCE` — where this material sits: the stock voices at
  velocity 0.8 times their track gains land −40 to −28 dBFS at a track's
  input) to `u_peak = ref · 10^((18 + 24·d)/20)`: 0.25 (nearly clean) just
  above 0, ~4 at 1. pre-gain = that push ÷ 8 (the curve's span); post-gain =
  rms(ref) ÷ rms(y(pushed ref) minus its DC), so the reference leaves at the
  level it arrived at, at every drive. `driveLaw(d)` is the law as code.
  Measured on real Web Audio (node-web-audio-api, OfflineAudioContext, 375 Hz
  sine through `connectDriveStage`, 4x):

  | drive | −30 dBFS (ref) level · THD | −40 dBFS level · THD | −20 dBFS level · THD |
  |---|---|---|---|
  | 0.01 | 0.00 dB · 1.6% | +0.13 dB · 0.5% | −1.1 dB · 6.0% |
  | 0.25 | 0.00 dB · 3.3% | +0.45 dB · 1.0% | −3.0 dB · 13.8% |
  | 0.5 | 0.01 dB · 7.8% | +1.5 dB · 2.0% | −6.2 dB · 26.2% |
  | 0.75 | 0.01 dB · 17.7% | +4.0 dB · 4.4% | −8.5 dB · 36.1% |
  | 1 | 0.01 dB · 30.0% | +7.1 dB · 10.4% | −9.4 dB · 40.8% |

  THD rises monotonically with drive at every level, and the second harmonic
  is present throughout (1.5–4.5% at the reference). Off the reference the
  stage compresses: quieter material is lifted and louder held down, more as
  drive rises — saturation's character, not a level jump, and the glue
  compressor sits after the master stage in any case. No static post-gain
  can hold more than one level still.
- **The ramp.** The stage is built BESIDE the original wire, never in it:
  `from → to` stays connected; `from → pre → shaper → post → dc → wet → to`
  and `from → cancel → to` are added, with `wet` and `cancel` born at 0 and
  moved together (`cancel = −wet`). The destination hears `(1 − w)·x +
  w·sat(x)`: a dry/wet crossfade whose dry half is the untouched wire. Every
  move — fading in, fading out, a new Drive while it sounds (pre and post) —
  is `setTargetAtTime` with τ = 0.05 s (~95% in 0.15 s). No `setValueAtTime`,
  no disconnect, no reconnect on a sounding path; the only plain `.value`
  writes are at creation, on a branch that is silent until `wet` moves.
  Back at 0 the nodes stay, adding exact zeros (pre/post keep their last law,
  so a dial turned back up fades in from the colour it faded out with); a
  dropped track takes its stage with it. On real Web Audio a 0 → 1 switch
  mid-sine has no sample-to-sample step larger than the steady saturated
  sine's own.
- **UI.** Master: a Drive dial in Advanced → Sound, behind its "more", beside
  Reverb tail. Track: a Drive dial in every voice editor's feel row (beside
  Dissonance, Drift, Swing, Density, Breath). Both read their tooltip from
  the registry row, show "Off" at 0, and are hidden on an engine whose
  sanitiser drops either drive. Settings keep drive sparse as the engine
  does, and every whole-settings push states it (0 when unset), so a load
  without one clears the last piece's.
- **Share links** carry it like any track/master setting; a link carrying a
  Drive is stamped schema 3, so a pre-249 build says it came from a newer
  build rather than playing it clean in silence. (The plucked string takes 3
  too; the Pulse bass, the Sync lead, a Vowel filter and a texture grid take
  4, since a v0.0.254-261 build reads a schema-3 link as its own and would
  drop them without a word. A step rule takes 3 as well, from v0.0.314.)
- **Recipe.** `drive` ("Master drive") and `tracks.<id>.drive` ("<Track>
  drive"), numbers, named only when non-zero.
- Gated by `tests/saturation-smoke.mjs` (7 checks, 6 red on the v0.0.248
  engine; the seventh, the identical graph at 0, is the invariant and passes
  on both) and page-boot (both dials type a value that the
  ENGINE then holds, and 0 clears it).

## The master level

The last three stages of the master are the fader (Volume), one gain called `level`, and the
limiter. `loudness.js`, fetched with the players, moves `level` so that every piece leaves the page
near -16 LUFS at the Volume it opens at, down to about -18 where sharp hits hold it back.

- **It listens** at the fader through one AnalyserNode, 16384 samples three times a second, on the
  main thread from the scheduler's own tick: BS.1770's K weighting, with Volume divided out, so
  turning Volume down is never undone. A block 10 dB under the running average is a pause and is
  not counted.
- **It moves slowly.** A 15 s average; nothing for the first 5 s of music; 0.25 dB a second up,
  0.5 down; no more than 6 dB from its resting place. It starts to move when it is over 1 dB off
  and then goes all the way. So it is not a compressor: a beat, a bar or a section keeps its shape.
- **It stops for peaks.** It will not lift a piece until its usual beat goes more than half a dB into the
  limiter at the opening Volume (`TOP_DB`). A sparse piece of sharp hits stays quieter.
- **The limiter** is the browser's compressor at threshold -6 dB, ratio 20, knee 0. That node adds
  its own makeup, 3.4 dB here, and a hit gets through its 1 ms attack by up to 1.7 dB; the
  threshold leaves room for both, so the true peak stays under full scale.

A track's Level is untouched: only the whole piece moves. With no AnalyserNode that reads floats,
or before the players load, `level` rests and nothing else changes.
Gated by `tests/mix-balance-drive.mjs` in a browser and `tests/loudness-smoke.mjs`.

**The modelled instruments' velocity.** `played()` in `engine-voices.js` gives the Double bass, the Acoustic
kit, the electric piano, the drawbar organ and the electric guitar a level in proportion to
velocity. The other voices use `level()`, its square, which spread one walking bass line over 16 dB.
These models also brighten with a harder strike, so they need less.

## Polish: Glue, Drive and Tone

TODO.md "Default-sound improvements that are actually cheap": master-bus
compression, tape/console saturation and a per-genre EQ curve, a few Web Audio
nodes each, nothing to download. All three sit together as **Polish**, at the
end of Advanced → Sound's "more": **Glue**, **Drive** and **Tone**, in that
order. Drive is the master saturation above — one saturator on the master,
not two — so Polish adds two stages, the glue compressor and the tilt EQ.

- **Params.** `polish.glue` (0–1) and `polish.tone` (−1–1), registry rows
  `polish.glue` and `polish.tone`, scope `master`, living at
  `params.polish`. **Sparse** as Drive is: `params.polish` is absent unless
  a field is off its zero, and holds only the fields that are. A field the
  partial names clamps and replaces it; null or 0 clears that field;
  `polish: null` clears both; junk keeps the stored value; a field the
  partial does not name keeps its stored value.
- **Not rangeable**, for Drive's reason: a squeeze or a tilt that wandered
  bar to bar would pump the mix, and a span played as its midpoint would be
  a lying control. Both dials refuse the sideways drag and SAY why.
- **No nodes at 0.** Neither stage exists until its dial leaves zero. With
  polish absent or zero the recorded graph AND every automation event on
  every bus and track-chain node are identical to an engine without them
  (compared under the mock, three configurations), and
  `tests/audio-reference.mjs` is unmoved 24/24.
- **Where.** `master ─(drive)─► safety compressor ─(tone)─► makeup
  ─(glue)─► fader ─► level ─► limiter`. Tone hangs beside the compressor → makeup
  wire, Glue beside makeup → fader, so the three run in SERIES (Tone feeds
  the node Glue hangs off) while each keeps Drive's crossfade beside an
  untouched wire. The scope's master tap is on the safety compressor, so it
  shows the music before Polish.
- **Glue law.** A DynamicsCompressor after the makeup, where programme sits
  near −20 dBFS RMS with peaks about −9. `g` moves threshold −10 → −28 dB
  and ratio 1 → 4 (both linear in `g`); knee 12 dB, attack 20 ms, release
  250 ms, fixed. Web Audio's compressor adds its own makeup,
  `(1 / curve(1))^0.6` by the spec's static curve; `compressorMakeupDb`
  recomputes that curve (the spec's exponential knee, k by the same 15-step
  bisection) and a trim gain cancels it, so material below the threshold
  leaves at the level it arrived and only the loud moments come down. The
  compressor's ~6 ms look-ahead means the 0.15 s fade in or out is a brief
  crossfade between the signal and a slightly later copy of itself: no
  step (measured below), just the two summing for that moment. A NEWBORN
  compressor's look-ahead line starts empty, so its output begins with a
  step when the line fills; the first fade-in therefore starts
  `GLUE_SETTLE` (20 ms) late, at exactly 0. Starting it at once put a
  second-difference spike five times the sine's own into the mix.
- **Tone law.** A low shelf and a high shelf, both at 800 Hz (the
  geometric centre of 100 Hz–6.4 kHz), gains `−6t` and `+6t` dB. Web
  Audio's shelves are the cookbook's (S = 1), half their gain at the
  corner, so they cancel at the pivot and the spectrum tips around it.
- **The ramp.** Drive's: each stage is built beside its wire with `wet` and
  `cancel` born at 0 and moved together (`cancel = −wet`); every move — the
  crossfade, threshold, ratio, the trim, both shelf gains — is
  `setTargetAtTime`, τ = 0.05 s. No `setValueAtTime`, no disconnect, no
  reconnect on a sounding path. Back at 0 the stage fades out and stays,
  adding exact zeros.
- **Measured** on real Web Audio (node-web-audio-api, OfflineAudioContext,
  through `connectGlueStage` / `connectDriveStage` / `connectToneStage`,
  `tests/polish-render.mjs`):

  | what | result |
  |---|---|
  | Glue 1, a −6 dBFS 375 Hz burst | 11.1 dB of gain reduction |
  | Glue 0.25 / 0.5 / 1, a −40 dBFS sine | +0.11 / +0.05 / −0.11 dB (makeup cancelled) |
  | Drive 0 / 0.5 / 1, a sine at the −30 dBFS reference | THD 0.00% / 7.8% / 30.0% |
  | Tone +1, slope fitted 100 Hz–6.4 kHz | +2.51 dB/octave (−6.0 dB at 100 Hz, +6.0 at 6.4 kHz) |
  | Tone −1 | −2.51 dB/octave; the 800 Hz pivot moves 0.00 dB either way |
  | Glue 0 → 1 → 0, Drive 0 → 1 → 0, Tone 0 → −1 → +1 → 0, mid-sine (220 Hz, peak 0.35) | neither the steepest step nor the sharpest bend (second difference) in the 0.4 s after a move exceeds 1.25× the sine's own either side of it; the closest is Glue's fade-in at 1.11× |

  The bend is what catches a jump: a shelf gain set instantly from −1 to
  +1 measures 3.6× the sine's own bend (fails), while its first difference
  hides under the louder signal before the move (passes).

- **UI.** Glue ("Off", then a percentage) and Tone ("Dark n%" / "Flat" /
  "Bright n%") are simple dials with the existing grammar, beside Drive,
  read their tooltips from the registry rows, and are hidden on an engine
  whose sanitiser drops polish. Settings keep polish sparse as the engine
  does, and every whole-settings push states both fields (0 when unset), so
  a load without them clears the last piece's.
- **Share links** carry `polish` like any master setting; a link carrying
  either field is stamped **schema 6**, since an older build reads past
  `params.polish` and would play the piece unpolished in silence.
- **Recipe.** `polish.glue` ("Master glue") and `polish.tone` ("Master
  tone"), numbers, named only when set.
- **Per-genre EQ.** The TODO asked for a per-genre curve. Tone is the curve,
  one number; a genre file setting it is a separate, deliberate change,
  because it would move how that stock genre sounds — which this one does
  not.
- Gated by `tests/polish-smoke.mjs` (9 checks: sparse graph and automation,
  placement and series order, the laws, every move a glide, the sanitiser,
  the recipe, the registry rows), `tests/polish-render.mjs` (the table
  above) and page-boot (both dials type a value the ENGINE then holds, a
  share link carries them under schema 6, an arriving link sets both dials,
  0 clears, and both refuse a spread out loud).

## The phone's audio thread (27.0 beta 29)

`tests/phone-audio-smoke.mjs` holds these. The figures are WebKit 18.2 on a fast
Mac; a phone has less to spare. The audio thread has 2.67 ms for each block.

- **A finished note must leave nothing on the audio thread.** Three things did,
  for as long as the context lived:
  - WebKit frees no AudioWorkletNode before its context closes, and still visits
    one connected to nothing on every block. A new node for each note cost 37% of
    a core after 5,000 notes. `workletNode` (engine-voices.js) keeps a finished
    node connected to a gain that goes nowhere, and hands it the next note with a
    `{ note }` message. A processor made with `kept` never ends by itself.
  - A filter whose stereo input ends goes back to one channel, and WebKit then
    waits for ever for the new channel's tail. Every voice with a noise layer did
    this, the noise being stereo: 3,000 marimba notes cost 31% of a core, now 7%.
    `finish()` sets `channelCountMode = 'explicit'` on the filters of any note
    with two channels in it, before the note can sound.
  - WebKit loses some `ended` events: 111 of 7,500 notes on a busy page were
    never taken down. Each new note takes down any whose last source is half a
    second past its stop (`overdue`).
- **Every block has a steady cost too** (27.0 beta 30). Measured as CPU time and
  cycles a second with the old and the new page playing side by side, because the
  same page reads a fifth apart on a quiet and a busy machine:
  - A worklet node with an input is handed it every block, connected or not:
    1.9 million instructions a second without one, 3.7 with one left open, 5.6 with
    one in use. None of the kernels reads an input, so none has one (`workletNode`).
  - A modal kernel works out its modes and its noise bands four at a time. A
    processor waits for one mode's last sample; it can do three others meanwhile.
    By themselves a hat and a bass note take half the time, and the sums are the
    same to the last bit of a 32-bit sample; in the whole page it is lost in the noise.
  - Tried and dropped: a whole pad note (six saws, filter, two moving delays) in
    one kernel, in place of some thirty nodes. It nulled at 50 to 120 dB and cost
    the same as the nodes, so the nodes stayed. And closing a track's level, tone
    and sends with a set value once their glide has arrived, because WebKit works
    out every sample of a param whose last event is a `setTargetAtTime`: the same
    sound, but it moves every frozen digest. All param timelines are 1.8 points of
    a core out of 37; what this saves of them was not measured apart.
- **An instrument note is made before it starts**, one note a block, and finds its
  loudness a block's worth at a time (`warm`), not all in the block it plays in.
- **A late wake.** A page held up by the device is woken late. A note up to 60 ms
  late plays at once; a held note with a second or more left joins for the rest of
  it; any other is left out. Every beat is counted either way, so the bars, chords
  and form stay on the grid up to 8 s behind, and past that the piece resumes from
  a new bar. After a late wake the engine works further ahead (half as long again
  as it was late, 1 s at most) and comes back to 0.12 s after a minute without
  another. Jam always works 0.12 s ahead.
- **The way out on an iPhone.** Where `navigator.audioSession` accepts `playback`
  the mix goes straight to the destination: that session plays through the mute
  switch and, from Safari 17.4, with the screen locked. The media element is only
  for an older iPhone (`playsAsMusic`). WebKit plays an element's stream 5% flat or sharp while its buffer
  runs low or high, so a late block was heard as a dip in pitch.
- **Who stopped the context** (27.0 beta 31). Read from WebKit's source
  (`AudioContext::didReceiveRemoteControlCommand`): with a bare context in a
  `playback` session, the lock screen's buttons go to the context and not to the
  page. Pause suspends it, Play resumes it, and no Media Session handler is called;
  those are only for a media element. The metadata is used, `playbackState` is not.
  A context the page itself suspends loses its place on the lock screen.
  So `handleStateChange` takes a `suspended` it did not ask for as a pause
  (`holdOutside`), and never calls `suspend()` on top of it, or the lock screen's
  Play would have nothing to play. `interrupted` is a call or Siri: WebKit resumes
  by itself when it ends, so nothing is asked during it, and once if it ends
  `suspended`. A context that stops again within two seconds is left paused.
  Browsers without `navigator.audioSession` are asked back once, as before.
- **A press always gives sound** (27.0 beta 33). After Play or Resume no context is
  believed, only its clock: `soundOrFresh` watches `heard` (`currentTime` on the
  direct route) and, if it has not moved in 700 ms, closes the context and carries
  on in a new one. The cases, each in `tests/pause-return-smoke.mjs`: `resume()`
  that never settles, `resume()` that resolves over a clock that stands still, a
  context left `interrupted`, a start iOS refuses, and a chunk of the reserve that
  is never finished. A page that has not yet heard any clock gets two seconds.
  - **Close first, then open** (`throwAway`). With `audioSession.type` set, WebKit
    keeps believing its session is active after iOS has ended it, and a context
    opened beside the old one inherits that. So the type goes to `auto`, the old
    context is closed and waited for (250 ms at most), and only then is the type
    `playback` again and the new context made. Read from WebKit's source; the
    Simulator never ends a session in this way.
  - **The same bar.** `rewind` goes back to the bar that was being heard, and the
    bars already worked out ahead of it are played again as they were decided, so
    every later count comes out as it would have.
  - **Stop** on a piece paused from outside throws the context away at once, so
    Play never meets the old one.
  - **Without a press** Safari gives a new context no sound. The piece is then held
    and the page says Paused; the next press brings it back. The same if two fresh
    starts fail.
  - **What the page cannot hear.** The Play of the lock screen and the Dynamic
    Island goes to the context itself. If that wakes it, the page sees `running` and
    checks the clock. If it does not, or iOS has frozen the page, no event reaches
    the page at all, and only a press on the page helps.
  - `getOutputInfo().freshStarts` counts them.
- **The phone's reserve** (27.0 beta 32, `src/scripts/ahead.js`, fetched on an
  iPhone or iPad only). WebKit gives every page with a live context a 128-frame
  buffer, 2.7 ms, and nothing a page can ask for raises it: not `latencyHint`, a
  media element, a capture, a sink or a sample rate. So the mix is worked out
  half a second ahead (`RESERVE`) in an OfflineAudioContext, 4096 frames at a
  time by `suspend()` and `resume()`, and a second AudioContext plays the chunks
  end to end. Hidden, the reserve grows at once to three seconds (`HIDDEN`): the
  page's own thread fills it, and switching apps can hold that up for a second or two. The player has no worklet on purpose: in WebKit a worklet moves a
  context off the real-time thread. `getOutputInfo().mode` is `reserve`.
  - **Two clocks.** `ctx.currentTime` is where the work has got to, and is what
    everything is scheduled on. `engine.now()` is what is being heard, and is
    what a display must use. The scheduler runs before each chunk, with the clock
    standing still, so a late wake cannot drop a note.
  - **Worklet notes** reach a kept node as messages, which an offline render does
    not wait for. An echo sent through the same queue comes back before the chunk
    is rendered.
  - **Lag.** Play, Pause, Stop and the lock screen act on what is heard, at once.
    A dial is heard up to half a second late. Hands cannot wait that long, so a
    played key and Jam move the piece to the direct route there and then, with a
    fade in, and it stays there until the next Play with Jam off.
  - **Memory.** An offline context keeps all it renders, 11 MB a minute. After five
    minutes the piece moves to a new one at a barline (`turnOver`), the old one
    ringing on under it. WebKit frees the old one only if it is run to its end and
    its samples are transferred away (`drop`). A WAV in progress puts the move off.
    Nine moves left a Mac's page at a 139 MB footprint, 317 at most on the way.
  - **Why a swipe stalls the page.** WebKit logs every node made, connected and
    started, and sends each line to the app's own process. In the background that
    process is slow to take them, and the page waits: 0.1 to 5 seconds at a time in
    the iOS Simulator on a Mac with every core busy, on either route. Under 3 is
    covered. Fewer nodes a note is what would shorten it.
  - **Counted**: `getOutputInfo().ahead` is `{ reserve, lowest, gaps, lost }`. It
    cannot see a block the browser's own audio process missed.
  - `?sound=ahead` and `?sound=direct` in the address force a route on any device.
  - No sound changed: `tests/ahead-null-drive.mjs` plays every voice both ways, and
    what differs is at least 80 dB under the note. Other devices are as they were.
- **One page plays at a time** on one site and browser. A page that starts tells
  the others over a BroadcastChannel and they pause. A page that is only hidden,
  or behind a locked screen, plays on.
- `getStats().late` adds `wake` (seconds, the latest wake), `lead` (how far ahead
  the engine works now) and `dropped` (notes left out); `getOutputInfo()` adds
  `state`, `interruptions`, `wakesAsked` and `ahead`. The Processor's ⓘ shows them, with the sound lost since Play, once a
  second. None of it leaves the device.
