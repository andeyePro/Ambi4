# Synthesis and authoring programme – the decisions

Status: **decided 2026-09-25 by the build (chair + planner), open to the owner's
veto. Built the same day, v0.0.172 to v0.0.185: units 1 to 6, 8 to 13, 15 and
16 of § 5 shipped; unit 7 deferred with reasons in TODO; unit 14 blocked on
open question 12 (the dial address grammar). The browser gate on every one of
those versions is owed to open question 13 (the Mac test bridge key); every
unit's browser proof is written and parked in tests/pending.** The brief, in the
owner's words: everything the author could do in code when writing the stock
genres and their voices must be doable by a human, intuitively, accessibly and
expressively; decide which methods of synthesis the app should have, such that
breadth and depth never get in the way of a new user making great-sounding
music; and give people a way to explore and learn synthesis that actually helps
them reach the sound in their head.

This document (a) states what "creating a genre in code" and "creating a voice
in code" consisted of, so parity can be measured rather than felt, (b) rules on
every synthesis method, with the reason, (c) states the disclosure rule that
keeps breadth out of a beginner's way, (d) designs the learning layer, and (e)
sequences the build. The UX brief it serves is kept in the project's private notes;
the dial and modulation plan is `docs/dial-control-plane-plan.md`; the param
contract is `docs/engine-v2-contract.md`.

---

## 1. What the author could do in code, and what a human can do today

### 1a. A genre

A genre is one JSON file in `src/data/genres/`, compiled at runtime by
`src/scripts/genre-compiler.js` into a full engine params object. Its fields:

| Field | What it decides | Human can edit it today? |
|---|---|---|
| `essence.bpm` [lo, hi] | tempo draw | no (only the compiled tempo, after the draw) |
| `essence.swing` [lo, hi] | swing draw | no |
| `essence.timeSignatures` (weighted) | metre draw | no |
| `essence.modes` (weighted) | scale draw | no |
| `chordLanguage.progressionGrammar[]` | chord loops; a row is a string (weight 1) or `{ value, weight }` (v0.0.317) | **yes** (Rules panel, v0.0.161) |
| `chordLanguage.substitutionRules[]` | chord swaps with odds | **yes** (Rules panel) |
| `chordLanguage.chordsAs` | chords from the scale, or as written | **yes** (Rules panel) |
| `chordLanguage.changes` | a song form and the odds of the rules that make its chords | **yes** (Rules panel) |
| `chordLanguage.extensionBias` | chord colour → complexity | no |
| `chordLanguage.harmonicRhythm` (weighted) | bars per chord | no |
| `grooveGrammar.anchorPatterns[]` | kit or density guidance | **yes** (Rules panel) |
| `grooveGrammar.syncopationCells[]` | bass figures | **yes** (Rules panel) |
| `grooveGrammar.articulation[]` | bass articulation menu | no |
| `grooveGrammar.pocketMs` [lo, hi] | bass timing spread | no |
| `instrumentation.perTrack` | state, voice, level, randomness per track | per track, yes; as part of the genre, no |
| `instrumentation.patches` | the voices' patches | per voice, yes (voice editor); as part of the genre, no |
| `instrumentation.reverbTail` | reverb tail | as a dial, yes; as part of the genre, no |
| `energyArc` (weighted) | structure draw | no |
| `dissonanceRange` [lo, hi] | dissonance band | no |
| `densityBias` | density multiplier | no |
| `process.arpPhase` | the arp's phase copy, % slower (v0.0.217; Minimalism) | yes — Rules, Line-up "more", Arp process (v0.0.317) |
| `process.arpAdditive` | the arp's additive process, `{ every, mode }` (v0.0.228; no stock genre) | yes — the same fold (v0.0.317) |
| `fallbackLists.grooves[]` | the recognisable core | yes |
| `fallbackLists.progressions[]` | retired (v0.0.317): folded into the grammar rows' weights, no longer read | – |
| `fallbackLists.motifs[]`, `perTrack.*.densityScale` | the melody's opening cells; a track's share of the density | yes — Line-up "more", Opening cells; the Line-up row's Share (v0.0.317) |
| `perTrack.*.entersAt` | the bars before a track may enter (27.0 beta 5) | yes — the Line-up row's Enters |
| `perTrack.bass.walking`, `walkingFigure`, `walkingSlide`, `walkingSkips`, `walkingHolds`, `walkingGhosts`, `walkingTriplets` | how often the bass walks a chord, keeps to its figure, slides into the next, adds a short note, holds, ghosts, runs | yes — the bass row's Walk; Line-up "more", Walking bass |
| `perTrack.bass.pattern`, `patternNotes`, `patternOctaves`, `patternColour`, `patternAccents`, `patternSlides`, `patternChanges` | one bar the piece writes for the bass and repeats | yes — Line-up "more", Bass pattern |
| `perTrack.melody.scaleCents[]` | the melody's own scale, in cents above the key note | yes — Line-up "more", Melody scale |
| `perTrack.melody.restBars` | the bars the melody leaves free in every four | yes — the melody row's Leaves free |
| `chordLanguage.intro` | the opening bars | yes — Rules, Intro and ending |
| `chordLanguage.ending` | the last chords, and how much they slow | yes — Rules, Intro and ending |
| `essence.loosens` | the share of its randomness a piece opens with, and the bars to reach it all | yes — Rules, beside Intro and ending |
| `perTrack.melody.fromBass` | how often the melody's idea is made from the bass's figure | yes — the melody row's From the bass |
| `perTrack.*.plays` | the share of the bars a track on Auto plays, taking turns | yes — each row's Plays |
| `essence.turns` | how many bars a turn lasts | yes — Rules, Turns, beside Intro and ending |
| `perTrack.melody.phraseForm`, `perTrack.melody.leansIn` | the order of the melody's phrases, and how often a note is led into by the one beside it | yes — the melody row's phrases and Leans in |
| `perTrack.*.spreadSteps` | how many bars the track's spreads hold a value before jumping | yes — the line-up's more, Spreads |
| `perTrack.*.spreadShape` | whether those spreads climb, fall, swell or cycle over the bars in place of jumping | yes — the same place |
| `perTrack.*.sitsOut` | how many pieces leave the track off | yes — each row's Sits out |
| `perTrack.melody.listens`, `perTrack.bass.walkingListens` | how much the melody and the bass take notice of each other | yes — each row's Listens |
| `perTrack.pad.stabs[]` | the steps the pad strikes its chord on, a bar each, in turn | yes — Line-up "more", Chord rhythm |
| `perTrack.pad.strum` | milliseconds between the notes of a chord | yes — the pad row's Strum |
| `process.arpGate` | how long each arp note lasts | yes — Line-up "more", Arp process |
| `process.arpFigure` | the one pattern the arp plays throughout: rate, direction, octaves, steps | yes — Line-up "more", Arp process |
| `defiance[]` | retired (v0.0.317): the "defy me" dials nothing ever moved | – |
| name, slug, cluster, one-liner | identity | cluster yes (Mood, beside Save genre; v0.0.317) |

Nothing lets a human **name and keep** a genre of their own: the picker holds
the twelve built-in slugs, a share link carries `origin (slug + seed) + diff`,
and a preset is a compiled setup, not a set of rules that draws new setups.

### 1b. A voice

A voice is a `play()` function in `src/scripts/engine-voices.js` plus its
`DEFAULTS`, `CONTROLS` and `ENGINE_TYPES` entries. Thirty-six exist. What a
human can edit is the **patch**: the registry rows in
`src/scripts/param-registry.js` (source, filter, adsr, sends, and the sculpt and
call groups on the voices that carry them). What the author could do and a
human cannot:

| Technique | Where it lives in code | Exposed? |
|---|---|---|
| two-operator FM (ratio, index, index decay) | `fm()` helper; bell, keys, tines, sparkle, crystal with literal ratios | no |
| additive partials (PeriodicWave) | glass (five stretched partials), stab (six drawbars) | no |
| modal struck-object models (overtone ratios + per-partial decays) | chimes, marimba; `membrane()` for drums | no |
| granular noise clouds | `grainField()`, cloud | sculpt dials only |
| formant sweeps | call voices, choir | call dials only |
| wave folding | `foldCurve()`, any stack voice | yes (Fold) |
| oscillator morph sine→triangle→saw→square | `shapeWave()` | yes (OSC 1/2) |
| detune in three meanings (pair, stack, scatter) | `DETUNE_MODES` | yes (Detune/Spread) |
| a new voice from nothing, with a name | writing a function | no |

Sample playback, wavetable playback and ring modulation do not exist in the
code at all. (Karplus–Strong strings, PWM and hard sync did not either when
this was written; units 17 and 18 built them, on AudioWorklets.)

---

## 2. The ruling on every synthesis method

The list is Wikipedia's *Category: Sound synthesis types* plus the ones the
brief names. The test for each: would a person who has a sound in their head
reach it sooner with this method than without, in a browser, with no samples,
no recordings and no AI, on a phone? A method that adds breadth without adding
reachable sounds is declined, however famous.

| Method | Ruling | Reason |
|---|---|---|
| **Subtractive** (analogue modelling) | **keep as the base** | It is the whole editor today: morphing oscillators, three detune meanings, fold, filter with envelope, ADSR. Every other engine below still ends in this filter and this envelope, so what a beginner learns here transfers everywhere. |
| **FM** (two-operator) | **add, as an engine section** | Five voices already are FM with their ratios hard-coded. Bells, electric pianos, tines, glassy arps and metallic textures are FM sounds people have in their heads and cannot reach by filtering a saw. Three dials cover it: Ratio (harmonic at whole numbers, bell-like between; the voice's literal is its default), Depth (a MULTIPLIER over the voice's own velocity-scaled index law, default exactly 1, because the shipped indexes are `f * (1.5 + 2.5 * v)` and the like, which no flat field could reproduce), Bite (the index decay, the voice's literal as default). At the defaults the graph is the one that ships. |
| **Additive** | **add, as drawbars** | Glass and Organ stab already are additive. Eight partial levels plus a Stretch dial is the organ-drawbar model everyone can read at a glance. The levels are MULTIPLIERS (default 1) over the voice's own partial table and Stretch is an OFFSET (default 0), because glass's stretched partials are not one stretch law and plain drawbar values would change the shipped sound. A voice made from the Additive template starts from a harmonic 1..8 table, where the same dials read as drawbars. Organ stab is reclassified from physical to additive, so the engine label teaches the right thing. It is also the mechanism minimalism needs for a phasing process (TODO). |
| **Physical modelling – modal** | **add, as an engine section** | Chimes, marimba and every drum body are modal already. Material (an enumeration of overtone-ratio tables: wood, metal, glass, skin; the voice's own table is its default), Hardness (strike brightness) and Damping (a multiplier over per-partial decay, default 1) reach struck and rung objects no filter can. No Size dial: the note already sets the pitch, so a size dial would either fight the note or do nothing. |
| **Physical modelling – plucked string** (Karplus–Strong, digital waveguide) | **built, opt-in, on an AudioWorklet** (unit 17) | A feedback loop through a `DelayNode` cannot go below 128 samples, so at 48 kHz the shortest string is ~375 Hz: nothing above F4 could be modelled. The string now runs sample by sample in an AudioWorkletProcessor (`src/scripts/pluck-kernel.js`), tuned within ±5 cents at any pitch, as a NEW voice — Plucked string, on melody and arp — with the section Damping, Brightness, Position under the same disclosure rule. It is opt-in: no genre or preset names it and the voice wander never draws it, so no shipped piece changes. Nylon and Upright stay subtractive. Where no worklet can run (and for the first note on a context, while the module loads) the voice falls back to the nylon voice's subtractive pluck under the same dials. |
| **Physical modelling – a whole instrument** | **built, opt-in, on an AudioWorklet** | An electric piano is not a filter on a wave: its overtones are made by a pickup from how far the tine swings, so they rise with touch and die with the note, and no FM ratio does that. The machine is modelled instead, each of its parts one dial (`instrument-dials.js`, `tine-kernel.js`), tuned by measurement against a recording. A drawbar organ likewise (`organ-kernel.js`): its click, percussion and rotating speaker are the sound as much as its nine sines are. An electric guitar too, as an experiment (`electric-kernel.js`). |
| **Banded waveguide** | decline | A special case of modal plus a delay line; modal covers the reachable sounds. |
| **Noise / granular noise** | **keep as the noise family** | Wind, rain, surf, grain clouds are sculpted noise; the sculpt and burst dials already are the interface. Granular over samples is declined with samples. |
| **Formant / vowel** | **keep the call and choir sweeps; Vowel is a filter type with its own dial (v0.0.257)** | The call dials already reach birdsong. The Vowel filter is three PARALLEL band-passes at Peterson & Barney's F1/F2/F3 for u–o–a–e–i (`src/scripts/vowel-formants.js`), chosen by its own row `patch.filter.vowel` (0–4, read as letters), Q from Resonance, gains summing to 1 so it never exceeds unity. It is not a cutoff filter: a vowel's F2 is not a function of its F1, so while Vowel is the type the editors swap Cutoff for Vowel and take Env amount away (`FILTER_TYPE_DIALS`). No stock voice ships it. |
| **Wave folding / distortion / phase distortion** | **keep Fold; add saturation as an effect** | The folder already is this family. Drive and saturation belong on the track and the master bus, not in the voice, and were the cheap default-sound win TODO named. Built v0.0.254: an opt-in Drive dial on the master and on every track, off by default. |
| **Ring / amplitude modulation** | later, as a Source option | One gain node. Low priority: FM reaches nearly everything ring mod does and is already there. |
| **PWM, hard sync** | **built, opt-in, on a worklet oscillator** (unit 18) | Web Audio has no oscillator sync at all, and pulse-width modulation needs either a worklet or a stack of PeriodicWaves crossfaded per width. Both now run in one AudioWorkletProcessor (`src/scripts/pulse-kernel.js`, the plucked string's pattern: a pure kernel loaded from its own source text): one master phase at the note, a slave at `frac(master × ratio)` so the sync reset lands on the master's period by construction, every edge and reset smoothed with a two-sample PolyBLEP, and the DC of any width or ratio subtracted in closed form. Width (5–95 %) and Sync ratio (1–8) are a-rate params, so modulation can reach them later. Two NEW opt-in voices carry the Pulse & sync section under the same disclosure rule: Pulse bass (Width) and Sync lead (Sync ratio, Slave saw or pulse, Width). No genre or preset names them and the voice wander never draws them. Where no worklet can run (and for the first note on a context) the voices fall back to the nearest subtractive sound: the morph dial's shape nearest the width, and for sync the slave's shape through a peak at note × ratio. |
| **Wavetable** (user tables) | **decline** | The continuous morph IS a one-dimensional wavetable, and a spread on OSC 1 already scans it. User-drawn tables add breadth without a sound a person can name. |
| **Sample-based, concatenative, linear arithmetic** | **decline** | No samples anywhere, by design: nothing to license, nothing to download, nothing that is a recording. The one exception in the future is the person's own microphone (the audio-in track, v0.2.x), which is an input, not a library. "Match a sample" (v0.0.229, § 4 item 5) keeps the rule: a recording is MEASURED to set a stock voice's dials, and never played or kept. |
| **Vector** | decline | Crossfading four sources by a joystick is the blend-by-weight the voice picker already does per section, and the mix dial does per note. |
| **Scanned, vowel–consonant, Essynth** | decline | No reachable sound a listener would name; research methods. |

So the engines are **Subtractive, FM, Additive, Modal, Noise**, with Hybrid for a
voice that genuinely runs two. That is the `ENGINE_TYPES` table the voice table
already declares, made real as sections a person can turn.

---

## 3. The disclosure rule: breadth never in the way

- **The engine is a property of the voice, never a mode the user picks up
  front.** A beginner picks Bell and sees an FM section with three dials and a
  one-line hint; they never see FM dials on a pad. Same rule the Spectral,
  Motion and Burst rows already follow for noise voices: a section appears only
  when the voice carries it, and nothing moves when it appears.
- **Simple stays four dials.** Nothing in this programme touches the Simple
  tab. Advanced opens with the same four.
- **Every new dial is a registry row** (`param-registry.js`), so the sanitiser,
  both editors, the share wire and the modulation graph learn it once. A dial
  with no row does not render.
- **Every default is the voice as shipped.** An FM Depth of 1, a Stretch of 0,
  a Material at the voice's own value change nothing. A saved link from before
  the section existed sounds exactly as it did.
- **A new voice starts from an engine template, not from nothing.** The
  template is a stock voice of that engine — Warm for subtractive, Bell for
  FM, Glass for additive, Chimes for modal, Coloured noise for noise — and a
  voice of your own is that base plus the dials as you left them, under a
  name (unit 8, v0.0.182). It lives on this device, appears under My voices in
  the picker of every track that plays that voice set, and travels in a link
  as data, never as code. It is deliberately NOT the contract's user-track
  instrument manifest: a manifest is a user TRACK's document (its own dial
  subset and ranges), and a voice made on the pad belongs in the pad's picker,
  where a person looks for it.
- **A dial says what you will hear.** Every core dial gets the same kind of
  hint the sculpt dials have: perceptual, present tense, what changes when you
  turn it. No dial anywhere is a bare label. A dial's domain, unit
  and curve are its registry row; a patch dial's words are beside it in
  `patch-hints.js`, fetched with the editor, and both editors read them; a row
  without words fails the registry contract.
- **The editor names the engine.** A chip at the top of every voice editor
  says which engine the voice is (Subtractive, FM, Additive, Modal, Noise,
  Hybrid) and one sentence of what that means, so the first time a person
  meets an FM section they have already been told what FM is. The picker's
  option text stays a name: drives match on it, and the Simple tab stays
  uncluttered.

---

## 4. The learning design: from the sound in your head to the dial

Four layers, each usable alone, cheapest first.

1. **Hints on every core dial.** Cutoff: "How much of the top end gets through:
   left is muffled, right is bright." Resonance: "A ring at the cutoff: a little
   is body, a lot is a whistle." Attack, Decay, Sustain, Release, Reverb, Delay,
   OSC 1, Mix, Detune, Octave, Fold, and the new engine dials likewise. Shipped
   as `hint` strings on the knob specs, read by the same `describe()` every
   sculpt dial uses, so keyboard focus reads them too.
2. **"What makes this sound", generated from the patch.** A line under the
   dials of every voice editor, written by the page from the live patch object,
   in words: "Two saws 12 cents apart, low-pass at 900 Hz opening with each
   note, half a second to fade." It updates as the dials move, so the
   instrument is knowable (the transparency rule) and the words teach the
   vocabulary by use. Pure function of (engine type, patch): testable in Node.
3. **Engine lessons as chapters.** One chapter per engine, on a real voice on a
   real track: "Subtractive in three moves" (open the filter, add resonance,
   shorten the release), "FM in three moves" (ratio to 3.5, depth up, bite
   down), "Additive", "Modal", "Noise". Each step names the dial, says what to
   drag and what to listen for. The main tour is capped at fourteen steps by
   its own test, so chapters are separate step arrays opened from the engine
   chip in the editor, rendered by the same tutorial panel and held by the
   same tutorial-smoke rules plus one more: a chapter's targets resolve inside
   its own voice's editor. A drive checks every "turn this" step moves the
   engine's stored value.
4. **The sound-in-mind finder.** Pick words, not methods: bright/dark,
   plucky/sustained, clean/gritty, warm/glassy, thick/thin, still/moving. The
   finder names the engine, a starting voice on the current track, and the two
   dials that move it there, and sets them. It is a lookup over the voice table
   and the hints, not an AI, and it says why in one line. Every row's claim is
   held by measurement, not by taste: bright moves the spectral centroid up,
   plucky shortens the sounding length and sustained lengthens it, gritty
   spreads power off the strongest partial, moving makes the centroid travel
   further while the note sounds — each by at least 5 %. A row the render
   suite cannot prove does not ship. (First measured 2026-10-23, v0.0.237:
   17 rows failed and were replaced; Detune is a signed gap, so "detune down"
   never means "less beating".)
5. **Match a sample (v0.0.229).** The finder's other half: words describe a
   sound you have in mind, a recording IS one. Under the finder, "Match a
   sample" takes one recorded note — a file, or (v0.0.230) a take from the
   microphone (`src/scripts/sample-match.js`) — measures
   it — pitch (YIN, corrected by the lowest strong spectral peak so an
   inharmonic bell is not read an octave low), loudness at thirteen times after
   the onset, the shape of the spectrum in thirty bands at strike, body and
   tail — and then RENDERS every voice of the track offline at that pitch, an
   octave either side, from its shipped envelope and from the measured one,
   and turns their dials (coordinate steps, then a small evolution strategy)
   in rounds that drop the weaker half each time, until one measures closest.
   It is analysis by synthesis, so "closest" is a number in decibels, read out
   as a percentage. The recording is measured and dropped: nothing is
   uploaded, kept or played, and what lands is a stock voice with its dials
   set — the no-samples ruling in § 2 stands. Measured on the shipped voices
   (a moved-dial note of a stock voice handed back as a "sample"): Bell 95 %,
   Warm 86 %, Fingered 98 %, Marimba 87 %, Pluck from a one-second file 89 %,
   each naming its own voice first. A kit is many sounds, so on the kit the
   match is for the sound whose tab is open (v0.0.234): that sound's own dials
   on the playing kit, tuning included (Soft's Low 80 %, Hand's High 89 %).

---

## 5. Build sequence

Each unit is one commit, one version, docs in the same commit, proven red on
the old code first. Owner decisions that block a unit are named; nothing else
waits.

| # | Unit | Proves it | Waits on |
|---|---|---|---|
| 1 ✓ v0.0.172 | this document; a hint on every registry row and so on every dial in both editors; the engine chip in the editor header; Organ stab reclassified additive (v0.0.172) | registry-contract: every row has a hint; page-boot: every dial in every editor carries its hint as its accessible description, and the chip matches the voice table | – |
| 2 ✓ v0.0.174 | the four parked engine faults (`tests/pending/engine-fixes-v0.0.171.mjs.txt`; `quantiseCapture` first, it is user-visible) | the parked tests are red on v0.0.171 and go green; a drive records a take finer than a sixteenth and finds no holes | – |
| 3 ✓ v0.0.173 | "what makes this sound", a pure describer over (engine, patch), under the dials of every editor | a Node suite: every stock voice yields a sentence and every number in it equals the patch value; page-boot: the line changes after a dial commit | – |
| 4 ✓ v0.0.175 | FM section: `patch.fm.ratio`, `.depth`, `.bite`; `fm()` reads the patch; bell, keys, tines, sparkle, crystal defaults are their literals | voices-smoke graph snapshot of the five voices unchanged at defaults; a render suite: depth 2 raises bell's spectral centroid, a ratio change moves the first sideband to f·ratio; red on old code because the sanitiser drops the fields | – |
| 5 ✓ v0.0.176 | Additive section: `patch.additive.p1..p8` (multipliers), `.stretch` (offset); glass and stab read them | FFT partial amplitudes track the levels; frozen reference unchanged | – |
| 6 ✓ v0.0.177 | Modal section: `patch.modal.material` (enum), `.hardness`, `.damping`; chimes and marimba read them. The membrane kits do NOT: a drum's skin is a pitched bend over noise with a per-sound envelope the kit editor already owns, and a material table has nothing to select there; a kit-material unit, if ever, is its own row | the overtone table swaps with the material; hardness tilts the upper partials and scales the click; damping shortens every ring; the defaults rebuild the shipped stack exactly | – |
| 7 half ✓ v0.0.257 | Vowel as a filter type, with its own row and dial (above). Ring/AM still deferred (TODO says why) | vowel-filter-smoke: the bank is built at the table, the position walks it, the bank never exceeds unity, automation in order, the words say letters; a node-web-audio-api render puts a saw's strongest harmonics on each vowel's F1/F2. Ring/AM: sidebands at f±m | – |
| 8 ✓ v0.0.182 | "New voice" from a template (Subtractive, FM, Additive, Modal, Noise, each backed by a stock voice), named, per device through prefs, in the picker, compiled through the contract's instrument manifest | the manifest sanitiser cases in the contract (unknown field dropped, out-of-range clamped, code-shaped string rejected); a drive makes a voice, reloads through about:blank, and finds it in the picker with its patch | – |
| 9 ✓ v0.0.183 | a user voice travels in a link as its tag (`userVoice: {id, name}`, the name cut to 40 characters), its stock base voice and its patch — no stamp needed, an older build plays the same sound *(corrected 2026-11-06: this row said "a manifest (schema stamp, size cap)", which was never built)* | sharelink-drive round trip; a link carrying code is refused | – |
| 10 ✓ v0.0.178 | Rules panel, essence I: bpm and swing as spread dials, time signatures, modes, harmonic rhythm | genre-rules-drive asserts the compiled values the engine stores; genre-smoke: the compile stays deterministic with edited fields | – |
| 11 ✓ v0.0.179 | Rules panel, essence II: energy arc, extension bias, dissonance, density, per-track instrumentation and the current patches captured into the genre | as 10 | – |
| 12 ✓ v0.0.180 | "Save as my genre": named, per device, in the picker, favourites-aware | a drive saves, reloads, picks it, and the same seed compiles to the same setup | – |
| 13 ✓ v0.0.181 | a user genre travels in a link whole, as data, under `g` (stamped at least 2); the SETUP is the diff against a draw of it *(corrected 2026-11-06)* | sharelink-drive round trip; a size assertion | – |
| 14 dropped v0.0.317 | defiance dial authoring (param, label, range) — retired with the field: nothing ever moved a dial, and every input must be one a person can enter | – | – |
| 15 ✓ v0.0.184 | engine lesson chapters, five of them | tutorial-smoke extended to chapters; a drive checks every "turn this" step moves the stored value | 4, 5, 6 |
| 16 ✓ v0.0.185 | the sound-in-mind finder | the render suite proves every row by measurement; one row is broken on purpose to prove the suite bites | 4, 5, 6 |
| 17 ✓ v0.0.251 | Plucked string: a Karplus–Strong kernel (`src/scripts/pluck-kernel.js`: noise excitation darkened by brightness and velocity and combed by position; a one-pole loop filter with its corner in harmonics of the note; a loss solved from the damping dial's T60, 8 s to 0.2 s; a first-order allpass for the fractional delay, solved with the loop filter's own phase delay so the fundamental is exact) run in an AudioWorkletProcessor built from the kernel's source text and loaded from a Blob URL, once per AudioContext. A new opt-in voice, Plucked string, on melody and arp (`physical`, category plucked), with registry rows `patch.pluck.damping`, `.brightness`, `.position`; both editors draw the section on those two voices only; the editor chip says String, not Modal. No worklet (or the first note while it loads): the nylon subtractive pluck under the same dials, never a throw. The voice wander skips an `optIn` voice | pluck-smoke on the pure kernel: the period within ±5 cents at 110, 440 and 880 Hz over 81 dial corners (worst 2.1) and at E6, above the old F4 floor; RMS at 1 s falls at every damping step; the measured T60 within 25 % of the solved one; the centroid rises with brightness; a middle pluck cancels the 2nd harmonic; every pluck peaks between 0.62 and 0.95; same seed, same samples; the worklet source evaluated in a stand-in scope plays the kernel from the exact start frame. voices-smoke: the fallback honours every dial, a ready worklet builds the node with the dials as its options, a failed addModule falls back. engine-smoke: the wander never lands on it (red without the guard). Frozen reference unchanged | – |
| 18 ✓ v0.0.259 | Pulse width and hard sync: a band-limited oscillator kernel (`src/scripts/pulse-kernel.js`: a master phase at the note and a slave at `frac(master × ratio)`, so the reset is exact; saw or pulse slave; every wrap, edge and reset a PolyBLEP event with its own height and sub-sample time, the output one sample late so the correction can reach back; DC subtracted in closed form from the current width and ratio; the master and the slave each capped at a quarter of the sample rate) in an AudioWorkletProcessor with three a-rate params (frequency, width, ratio), loaded like the string's. Two new opt-in voices, Pulse bass (Width) and Sync lead (Sync ratio, Slave, Width), both `subtractive`, category synth, with registry rows `patch.pulse.width`, `.ratio` (log), `.slave` (enum); both editors draw the section with only the fields the voice publishes. A legato glide slides the worklet's frequency param, and every stop the rig schedules reaches the processor through its port. No worklet: the nearest subtractive sound, never a throw. The worklet loader is now one per-context map shared with the string | pwm-sync-smoke on the pure kernel: duty within ±1 % at six widths and two notes (worst 0.004 %); mean zero over whole periods at every width and at fractional ratios, where the naive slave's own mean is shown to be −0.083; PolyBLEP's inharmonic energy 16 dB under the naive wave's at high notes (−30.7 vs −14.4 dB, pulse 30 % at 1863.7 Hz); every reset on the master period to 1e-6 samples with the slave restarted from zero at it; the output repeats at the master's period and > 99.99 % of its energy is on master harmonics at four ratios; the centroid rises at every ratio step 1→8; Width is read per sample; bounded under 1, deterministic; the worklet source plays the kernel from the exact start frame. voices-smoke: the fallback honours every dial (and Width on a saw slave provably does nothing, as its hint says); the worklet branch keeps every click, leak and level law at every edge; legato retunes it and holds it alive; a failed module falls back. Frozen reference unchanged | – |
| later | modulation reaching Width and Sync ratio (they are a-rate already) | onset-render | the modulation graph |

Standing rules for every unit: docs in the same commit; every engine unit
extends the describer of unit 3 to its own section; every unit that adds patch
fields stamps the share schema, adds the rows to both spec tables and runs
onset-render; the frozen audio-reference stays green WITHOUT `--update`, which
is the proof that the defaults equal the old literals. The genre units (10 to
14) do not depend on the engine units and can interleave with them.

The modulation graph's visible half (sockets, the sampling dial, phase 3
gestures) stays where the dial plan left it: blocked on open question 10, 11 and
12. Nothing above depends on those answers; the address grammar they settle
will name the new rows exactly as it names the old ones.
