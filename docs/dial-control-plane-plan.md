# Dial + modulation control plane — plan

Status: **reorganised 2026-10-03 around the owner's three-layer logic (his
ruling of 2026-09-25): every rule the engine obeys is ONE control with three
layers, Now / Chance (with a When) / Pool, revealed by a global level (Simple,
Advanced, Expert) and in place by "more".** That logic is shipped as
`src/scripts/rule-control.js` and the voice rule (v0.0.195 / v0.0.196), and the
guided tour has a chapter that walks it ("Hold the melody's voice"). Every
earlier decision below is kept, with its D-number, and is now filed under the
layer it belongs to; each carries a status line saying what shipped.

Earlier status, kept for the record (owner-decided 2026-07-27; corrected
2026-07-31 — the audit found this file still claiming nothing was built, while
its decisions had been live for dozens of versions). The DIAL half shipped, the
modulation graph has not. Shipped: spreads on every rangeable dial
(v0.0.56/74), the hub/annulus gesture model with vertical primary and angular
assist on a fine pointer only (v0.0.65/66), grip-look rules, zero-on-hub-tap
and double-click-to-default, click-to-type, spread SHAPES (Drift/Rise/Fall/
Swell, v0.0.72), and the refusal-with-a-reason for the one dial ruled to stay
single (v0.0.102). NOT built: sources (envelopes, LFOs, macros) driving
arbitrary destinations, one slot per destination, patch sockets on the dials
(since shipped but for envelopes and sockets: § 7, phase 5) —
the "rest of the patching system" TODO item, which also owns Energy's
filter-openness axis. The UX brief this serves is kept in the
project's private notes.

Goal, in the owner's words: simple and unintimidating to start, every last
nuance reachable later, and *all dials working exactly the same way*.

How to read it. Section 1 is the model. Sections 2 to 4 are the three layers,
one each: what the control IS (Now), how often it is redrawn (Chance and When),
what a redraw may pick from (Pool). Section 5 is routing, which feeds the
layers and is not built. Section 6 is disclosure. Sections 7 to 9 are the build
sequence, the risks and the open decisions, as before. Decision numbers D1 to
D11 never change: the code, the tests and TODO.md cite them.

---

## 1. The model — Now / Chance / Pool

Every decision the engine makes for the person is ONE control with three
layers, always in this order and always with these names:

- **Now** — the value playing, editable. For a number, the dial; for a
  choice, the picker.
- **Chance** — a dial from 0 to 1: 0 holds Now for good, up lets it redraw,
  with a *When* of bar, section or piece. For a number, Chance is the walk
  inside its spread; for a choice it is a probability per When.
- **Pool** — an ordered, weighted list of what a redraw may pick from, *by
  weight* or *in turn*. For a number the pool is the min–max spread; for a
  choice it is a weighted row list.

Disclosure is a global level plus in-place expand: Simple shows Now,
Advanced adds Chance, Expert adds Pool, and any control opens a layer in
place the way a spread opens on a dial. Chance 0 means yours: Next keeps a
held rule and redraws the rest. Blank slate is every rule at Now zeroed,
Chance 0, Pool empty (owner item 96).

**Shipped first (v0.0.195): the voice rule.** `tracks[t].voiceRule` — the
picker is Now, the Randomise row's Voice knob is Chance (with When and Pool…
beside it), the Pool editor is the pool. It retires the hidden wander law
(p = 0.25 × Randomness per bar over every other voice) and the Blend voices
editor of his 128 a into the same three layers, with an exact migration so
no stored piece moves. **Shipped second (v0.0.196): the primitive.** `src/scripts/rule-control.js`
is the one component every rule mounts on — the three layers, the global
level (`#rule-level`: what plays / + chance / + pool, a preference) and the
in-place "more" — and the voice rule now sits on it. The logic holds by
construction: a later rule that does not mount on the module is a review
finding.

### 1.1 The three layers, as shipped

| Layer | What it is | A number | A choice (the voice rule) | In code |
|---|---|---|---|---|
| **Now** | The value playing, editable | The dial | The voice picker | the page mounts it; `rule-control.js` shows it as a button that goes to the control |
| **Chance** (+ **When**) | 0 holds Now for good; up lets a redraw happen; the When says how often it may | The walk inside the spread, sampled per bar, chord or section (D4) | A probability per When: bar, section or piece | the page mounts the dial into the rule's `chanceSlot`; the When select is the module's |
| **Pool** | The ordered, weighted list a redraw may pick from, by weight or in turn | The min-max spread (section 4) | A weighted voice list with ▲▼ reorder and By weight / In turn | summarised by the module (`poolSummary`), edited through the page's own editor |

The voice rule is stored at the engine as
`tracks[t].voiceRule = { chance, when, pool, order }`, sparse, so a stored piece
that never set one is byte-identical to before. `chance: null` means Auto: it
follows the track's Randomness at the old wander law. `chance: 0` is Hold.

### 1.2 Disclosure: the global level, and "more"

`#rule-level` ("Rules show") is a preference, not part of a piece, and takes
three values: **Simple** (what plays: Now), **Advanced** (+ Chance), **Expert**
(+ Pool). Every mounted rule follows it. Each rule also has its own **more**
button, which opens the next hidden layer in place whatever the level, and
folds back to the level with "less". A small mark beside Now says that a Chance
or a Pool is set beneath, so a folded rule never hides that it is not at its
defaults. `layerShown(level, layer)` is the one function that decides what a
level shows; the tests pin it.

### 1.3 What the three layers promise

- **Chance 0 means yours.** Next keeps every held rule and redraws the rest. A
  held rule is also what Blank slate gives every rule (item 96): Now zeroed,
  Chance 0, Pool empty.
- **An explicit pick holds.** Choosing a voice in the picker holds it; the
  picker marks a voice a redraw has moved to with "· drawn".
- **The recipe names every layer.** `getRecipe()` / `applyRecipe()`
  (`src/scripts/recipe.js`) round-trip the layers a rule has, and the
  secret-layers table (`tests/fixtures/recipe-secret-layers.json`) is the
  ratchet that a layer, once named, stays named. Since v0.0.216 all nine are:
  the voice rule, the bass groove (v0.0.203), the kit's variants and fills
  (v0.0.204), the chord loop's voicing (v0.0.212) and the melody motif
  (v0.0.213) all mount on the primitive; the arp under Auto, the auto ladder,
  the preset blocks and the walks (v0.0.216, engine only so far) are named
  in the recipe.
- **A later rule that does not mount on the module is a review finding.** The
  logic holds by construction or not at all.

### 1.4 The tour chapter that teaches it

The guided tour has a chapter, **Hold the melody's voice**, opened by the
button in the tour panel. It sets its own scene (Synthwave, the melody editor
open) and walks the three layers on the one rule the person has already heard
move: Now (the melody sometimes slips to another voice — Call, the bird, since
v0.0.316 made Organ stab opt-in), Pool (Edit…, take Call out, Done), Chance
(drag Voice chance to Hold). Pool comes before Chance
because the Pool editor's Done lifts a Chance of Hold back up when two or more
voices remain, so Hold must be the last thing set. The chapter lives in
`RULE_CHAPTERS` in `src/scripts/page/tour-text.js`; `tests/tutorial-smoke.mjs` holds
its copy, and `tests/page-boot.mjs` walks it on a booted page and does what it
says. A second, **Rebuild Synthdrive by hand**, goes from the Recipe sheet to a
Blank slate and names where each kind of line is set.

### 1.5 The Recipe sheet

**Recipe**, beside the genre picker and its Rules, answers "what is this
playing?". It is a read-only view of the piece in play: the piece, its chords,
then each track, in the order a person would set them. Each section shows its
Now and one "more" holds the rest (chances, pools, feel, steps, sound), the same
fold as everywhere else, open at "+ pool". Every line is a link: it opens the
tab, editor, fold, rule layer or sequencer tab the control is in, and focuses it.
**Copy as text** copies the whole sheet, folded or not. There is no capture
button and nothing on the sheet changes the music.

The words are `src/scripts/recipe-sheet.js` (pure), except a voice's dials,
which are read off the voice editor's own builder so the two cannot disagree.
The sheet exists for the rebuild rule, so it must leave nothing out:
`tests/recipe-sheet-page.mjs` changes every parameter the engine holds, one at a
time, and fails when the sheet does not change with it. A new parameter needs a
line on the sheet, or an entry with its reason in `RECIPE_SHEET_OMITS`. Every
line has its control: the last without one, the dials a track in a link names
for itself, lead to the same dials in its voice editor (27.0 beta 5). A
connection is a line like any other, and opens its row in "What moves each
spread".
`tests/recipe-sheet-drive.mjs` follows lines in a real browser.

---

## 2. Now — the value, and how a dial is held

The Now layer of a number is a dial, and the dial's gesture model is decided
here. (D1, D2 and D9 below are the owner's decisions of 2026-07-27, unchanged.)

### D1 — No click gestures. Vertical drag = value, horizontal drag = spread

*Status: decided 2026-07-27. Shipped as the hub/annulus model with vertical
primary and angular assist on a fine pointer only (v0.0.65/66), for a press
that lands on the annulus — a press in the hub drags vertically throughout
(v0.0.289; before that, leaving the hub snapped the value to the angle). The full
removal of click and double-click paths below is the phase-3 gesture rebuild,
which has not been done; the live dial still resets on double-click.*

Double-click is banned: it excludes people who cannot double-click quickly, and
it misfires for anyone toggling something on and straight back off. But a
click-to-toggle on the ring band fails too — the band between face edge
(`FACE_R` 31) and tick outer (46) is about 10 px on a 56 px mobile dial, far
under the 44 pt touch minimum.

So there is **no click gesture for mode at all**:

- **Vertical drag** moves the value (as today, `DRAG_RANGE_PX` 200).
- **Horizontal drag** opens and closes the spread. Right widens, left narrows,
  fully left collapses to a single value.
- The axis **locks on first movement past ~6 px**, so a diagonal drag is never
  ambiguous.
- Collapsing by dragging the two thumbs together works identically: as the
  spread reaches zero the sockets and tiny dial flash and disappear, and
  releasing confirms.

This deletes the current zone scheme (`drag inside the face edits min, outside
edits max`, plus the ±12° max-thumb grab) along with `CLICK_MS`,
`CLICK_SLOP_PX` mode toggling, and `onDoubleClick`. The stored format stays
`{min, max}` — base-and-spread is a *view* over it, so presets and share links
are unaffected.

### D2 — Tap the centre circle to default; zeroed state is shown, not gestured

*Status: decided 2026-07-27. Zero-on-hub-tap and the muted ZEROED state (grey
pointer at the dial's own minimum) are shipped — the reset to default stayed on
double-click (v0.0.60, the owner's reversal) and Backspace; the larger mobile
dial is part of the phase-3 rebuild.*

Reset moves from double-click to a **tap on the centre circle** — press and
release without moving, no timing requirement of any kind.

- At default: indicators muted grey, centre circle an empty outline.
- Away from default: indicators coloured, centre circle filled.
- The circle is ~40% of the face diameter (≈22 px at the 56 px mobile size,
  ≈38 px at 96 px). Below the 44 pt guidance, but a mis-hit falls through to
  value-adjust, which is harmless, instantly visible and self-correcting —
  the isolation the 44 pt rule protects against does not apply.
- Raise the mobile `--knob-size` breakpoint from 56 px so editor dials are at
  least 72 px.

Users arriving from other synths will still double-click to reset; the muted
grey default state is what teaches them they no longer need to.

**Reset target follows the setup's origin (open question 39, built on
proto/fc-39).** "The default" a reset restores is not always the app's. On a
setup with an origin (a genre, with its seed, or a factory preset), Tempo
(both views), Swing and Reverb tail go back to THAT origin's value, read at the
moment of the reset from the same rebuild a share link's diff is taken against
(`originResetValue` in index.astro; edited genre Rules count as the genre's
draw), and a line under the dials says where it went: "Tempo back to the
genre's 89 bpm". With no origin (Blank, or one that cannot be rebuilt) it is
the app default, as before. The knob asks through an optional `resetTarget`
function (knob.js), so nothing is rebuilt when a Next or a preset load moves
the origin. A reset while playing commits through the same path as a drag, so
it lands on the beat or bar and ramps like any other move. Held by the
"open question 39" block in `tests/page-boot.mjs`.

### D9 — Range possible almost everywhere

*Status: decided. `rangeable` is a column of the parameter registry
(v0.0.165), asserted against the sanitiser by `tests/registry-contract.mjs`;
the dial still takes `allowRange` as a literal.*

Rangeable is a declared property of the parameter, defaulting to **true**. Only
enumerations (mode, time signature, voice choice) and identity fields are
genuinely non-rangeable; even tempo can drift, which is a rubato feel rather
than a fault. Non-rangeable dials draw the indicator line full-diameter from
the centre, and dragging right still splits them before they visibly snap back
within a fraction of a second — teaching the rule rather than merely enforcing
it.

### 2.1 Where the dial stands today (was 1d)

- **Double-click.** *(Today, re-checked 2026-11-06: a tap outside the hub does
  nothing; a tap on the hub sends the dial to its floor — `toZero`, only on a
  dial that can spread, which is the only kind with a hub; a double-click or
  Backspace restores the declared `defaultValue`, the initial value only when
  none is declared — `resetToDefault`. The paragraph below is how it stood when
  this plan was written.)* It is the reverse of the proposal's description. A
  *single* click on the face toggled min ↔ max mode (gated on `allowRange`); a
  *double* click restored the initial value **and** mode. So the collision was
  real but it was single-vs-double, not double-doing-two-things.
- **Ghost.** `ghostValue` today is the kit editor's *"what Common says"*
  reference pointer — a muted second pointer shown when editing a per-drum
  override, with a text fallback when the module lacks `setGhost()`. It is not
  a live value readout. But it is exactly the right substrate: an arbitrary
  second pointer, already drawn, already themed, already tested.
- **Click-to-type is already shipped.** The value readout is its own focusable
  `<button>`; click, Enter or Space swaps it for a number field in the dial's
  own units (`knob.js` v14). No work needed. Its accessible name is
  "<dial name>: <readout>, type a value", not the bare number (2026-11-06).
  Whatever the box offers types back as the same value (the rebuild rule,
  2026-12-18, held by `tests/rebuild-drive.mjs`): a dial whose readout
  switches unit (seconds that read "8 ms") offers the number WITH its unit
  (`editFormat`), takes a typed unit ("0.2 s", "400 ms") and reads a bare one
  in the unit it showed; "a-b" spreads a single dial as well as a spread one;
  and a span typed with equal ends is stored as a number, which the engine
  does not walk.
- **A collapsed span reads as one value (fc-38).** A span whose two ends
  print the same text (Cutoff, Reverb, Delay and Randomness open that way in an
  editor) shows the one value, "900 Hz", as the row above it does, not
  "900 Hz – 900 Hz"; aria-valuetext says "900 Hz, both ends the same". The span
  is still there: a sideways drag or Shift+Right opens it and both ends show.
- **A typed number into a span whose ends agree sets both (fc-40).** Cutoff,
  Reverb and Delay open in an editor as a span with both ends on one value; a
  lone typed number there is that one value, so typing 220 into 440-440 gives
  220 at both ends, not a 220-440 sweep. The box opens on the one number. In
  an open span a lone number still moves the end last worked, and "a-b" still
  sets both ends.
- **One press, one shown unit (fc-42).** An arrow key or a wheel notch never
  "does nothing": a press that would leave the readout printing the same text
  keeps going until it moves (`nudge` in `knob.js`). A log-mapped dial
  declares `unitStep` in its displayed units instead, so one press on Tempo
  is one bpm and Page Up/Down ten, where 0.001 of its log scale was about
  0.2 bpm and four or five presses passed before the readout or the engine
  moved.

### 2.2 Walks show their live Now

A dial fed its resolved value prints "now X" beneath it (`knob.js`, v0.0.198),
and `aria-valuetext` reads it — except while the dial has focus, when "now"
is left out, since the poll below would otherwise have a screen reader recite
it four times a second; blur puts it back (2026-11-06). A spread dial therefore
shows both its layers at once: the span (Pool) and where the walk has taken
the value (Now).

The one `engine.getResolved()` poll (4 Hz while playing, `applyResolved` in
index.astro) feeds every one of those marks: the globals, each row's Level and
Randomness (the row copy as well as the editor's), and each editor's Swing and
Density, whose 22-position Auto-detent scale is mapped from the engine's units
by the handle's `liveMap`. That is why the per-track summary line under each row
("level 55% · random 15% · swing 2% · density 1×", which printed the same poll)
retired in v0.0.272: every number on it is on its own dial now. Its last item,
the energy an Auto track joins at, is not a walk and has no dial on the row; it
moved to the lamp that sets Auto, in its label and tooltip ("Joins when Energy
reaches 24%"). A dial that is not spread needs no mark: its main pointer is the
value playing. A per-track Swing or Density on its Auto detent reads "Auto"; the
value it then plays is the global Swing dial's, or Complexity's own rate (1×).

---

## 3. Chance and When — how a value is redrawn

A number's Chance is the walk inside its spread; a choice's Chance is a
probability per When. This section is what the code does today (the factual
picture the design was first built on), then the decisions that turn it into a
Chance dial with a When (D4) and dissolve the old Randomise row into Chance
dials (D8).

### 3a. How variation actually works today (was section 1)

The proposal assumed the value inside a min-max span is chosen by the Randomise
dials, which follow the track's Randomness macro. **That is not what happens.**
There are two separate systems, and neither of them is the other.

#### 3a.1 The min-max span is resolved by a per-parameter random walk

`resolveRange` (`ambient-engine.js:3952`):

```js
rangeValue.min + (rangeValue.max - rangeValue.min) * walk(track, param)
```

- `walk` keeps **one bounded random walk per `track:param` key**
  (`ambient-engine.js:3907`). Every ranged parameter therefore already varies
  *independently* of every other one.
- The walk steps **once per bar**, by ±0.15 scaled by the track's `driftRate`
  (`WALK_STEP`, `walkStep`), reflecting at 0 and 1 so probability doesn't pile
  up against the clamp.
- `driftRate` is exposed as the per-track **"Drift rate"** dial, 0.02×–1×
  (`index.astro:4132`). That is the *only* user control over how a range is
  traversed.
- A held or frozen track stops its walks entirely (`advanceWalks`).

#### 3a.2 The Randomise row is a different axis

`VARY_KEYS` = Voice, Volume, Pitch, Timing, Pan (`index.astro:999`). Each dial
has an Auto detent at raw 0 meaning "follow this track's Randomness macro";
raw 1–21 map to an explicit 0–100% override (`varyAmount`,
`ambient-engine.js:3966`).

These control **how much generative variation each aspect receives** — whether
the groove re-rolls, how far the motif develops, velocity jitter, timing
scatter. They do not select a position inside a min-max span. (Confusingly,
the vary dials are *themselves* rangeable, so they too get walked.)

#### 3a.3 Consequences for the owner's three limitations

| Owner's limitation | Verdict |
|---|---|
| No way to add LFO / envelope / follow to a dial | **Correct.** `lfo()` exists (`engine-voices.js:694`) but is hard-wired inside individual voice recipes — e.g. detune wobble on a saw. Nothing is user-addressable, and there is no modulation graph at all. |
| No way to have different elements of a voice vary differently | **Partly wrong, and the real gap is sharper.** They already vary independently — each has its own walk. What is missing is control over *how* each varies: shape is always a random walk, rate is one dial for the whole track, and the step is always one bar. |
| 5 Randomise dials untouched by many, too coarse for others | **Correct**, and worse than stated: they are a *second* modulation system with different semantics from the walk, which is precisely the inconsistency the owner's principle forbids. |

The owner's proposed tiny dial — inherit / note / bar / chord / section — is
therefore not a new feature bolted on. **It is the missing control over a
mechanism that already exists and is currently hard-coded to "bar".** That is
a strong validation of the design.

### D4 — One modulation slot per dial; tiny dial and patch are mutually exclusive

*Status: the sampling half (the When of a number: bar, chord, section) is
shipped at the engine (v0.0.167, `params.sampling`); `note` is not offered: a
spread moves once a bar at most. **The tiny dial shipped v0.0.319** (`knob.js`
`bays`, the page's `walkBays()`), on the existing gesture model rather than
waiting for the phase-3 rebuild: it is the bottom-left bay of every spread
dial the page can name an address for (the globals that walk under
`@global`, and each track's Level, Randomness, Swing, Density, Dissonance,
Glide, Dynamics, Octave wander, voice wander, Passing notes and its voice
editor's spreadable sound dials). The patch half is not built.
For a choice, the When is the rule primitive's own select (bar, section,
piece), shipped v0.0.196.*

*As built (v0.0.319):* drag it up or down to turn it a position at a time
(14 px each), arrows on the keyboard; a tap — or Backspace/Delete — returns it
to inherit. Inherited is drawn dim at the inherited position. Two departures
from the text below, both forced by the engine: **Every bar is what every dial
inherits today and is never stored**, so turning to bar IS inheriting and draws
dim; and **Every note is not a position** (it was drawn hollow and refused until
27.0 beta 4), since the engine cannot resolve a walk per note. The fourth
position is **Never**: the spread stands where it is (`tracks[t].walkHold`). A bay never passes a gesture to the big dial: a
double-tap on it does not reset the dial. Not on Pan and Timing (they scatter
per note and walk nothing). Since 27.0 beta 4 also on Change and Variation,
which write every track's Randomness and so set all of them, and on a kit
sound's own tab, whose envelope overrides share one walk (`kindAdsr`). Held by
`tests/knob-bays-smoke.mjs` and `tests/sampling-bay-drive.mjs`.

There is exactly **one modulation slot per dial**. Its default occupant is the
internal randomiser, whose rate the tiny dial sets; patching a source in
*replaces* that occupant. Nothing sums, nothing fights, and the answer to "would
you ever want both?" is no by construction.

Tiny dial specifics:

- Four visible positions with icons: **note, bar, chord, section** (as built:
  bar, chord, section, never).
- **Dim = inherited**, still showing the inherited icon. Turning it makes the
  setting explicit; tapping its centre returns it to inherit.
- The setting persists across collapse and reopen.

A user who genuinely needs two sources patches a MACRO, or an LFO whose own
rate is patched.

### D8 — The Randomise row dissolves into ordinary dials

*Status: SHIPPED v0.0.275 — the row is gone. The Voice row shipped first as
the voice rule (v0.0.195): its Chance is the Voice chance dial (0 = Hold, Auto
follows Randomness), its When and Pool sit beside it. v0.0.275 dissolved the
other four: Pan and Timing are spreads on dials of their own, Volume is the
Dynamics dial, Pitch is Octave wander (all it ever did at the engine — the
passing-note half was never wired) plus a new Passing notes dial, and `null`
is the track's Randomness patched to the dial (`tracks[t].macroPatch`). Each
dial shows only on the tracks it acts on. Field map, shim and exactness:
`docs/engine-v2-contract.md` § v0.0.275 and `src/scripts/spread-dials.js`.
One departure from the table below: **Volume did not become the spread on the
Level dial.** Level already had a spread (v7, a linear walk between two levels)
with a different law from the volume vary (a ±6 dB walk plus per-note accent
jitter); folding one into the other changes how every stored piece with a
Level span sounds, so Volume is the Dynamics dial beside it, and merging the
two laws waits on his ruling.*

The five Voice/Volume/Pitch/Timing/Pan dials are a *second* randomness system
with different semantics from the min-max walk. They are not hidden — they are
**dissolved**, each becoming an ordinary dial next to the thing it affects,
with the track's Randomness becoming a MACRO patched to them.

| Vary aspect | What it actually does | Becomes |
|---|---|---|
| Volume | ±6 dB swing around Level via a walk (`trackGain`) | The spread on the **Level** dial |
| Timing | `±TIMING_SPREAD × amount` per note | The spread on a **Timing** dial |
| Pan | `±PAN_SPREAD × amount` per note | The spread on the **Pan** dial |
| Pitch | Two things: passing-note likelihood, and an 18%-at-full per-note octave jump | Two dials: **Passing notes** and **Octave wander** |
| Voice | `VOICE_WANDER_CHANCE × amount` chance of swapping voice | A **Voice change** probability dial, its tiny dial setting how often the swap is considered |

The Auto detent (`null` = follow the track's Randomness macro) disappears with
the row: macro patching does that job, in the same vocabulary as everything
else. Stored presets migrate — a `vary.*` of `null` becomes a MACRO patch, an
explicit number becomes a spread.

---

## 4. Pool — what a redraw may pick from

A number's Pool is the min-max spread: every value the walk may visit. A
choice's Pool is a weighted, ordered list. Both are the same idea at two
scales, which is why they sit in one layer.

### D3 — Modulation depth does not exist. Spread is depth

*Status: decided 2026-07-27. Spreads are shipped on every rangeable dial
(v0.0.56/74); the tiny dial (bottom-left) and the step rule (bottom-right)
shipped v0.0.319, shown only while the dial is spread and remembered across a
collapse; sockets are not built.*

The draft proposed a depth control in the spare bay. **Dropped — the owner is
right.** Modulation spans exactly the min-max range, so a narrow span *is*
shallow modulation and a wide span *is* deep. A separate depth control would be
a second way to say the same thing.

Two consequences follow directly:

- A single-value dial has nothing for a patch to modulate, so **sockets and the
  tiny dial do not exist on a single-value dial**. They appear when spread goes
  above zero and their settings are remembered when it returns to zero.
- The bottom-right bay stays **reserved with no assigned function** — as a
  depth control. It later took the step rule (the fourth-bay item, v0.0.319):
  WHAT value a Step (hold) source takes when it fires — Anywhere in the span
  (inherited, never stored), Random walk, Walk up, Walk down, Ping-pong,
  Cycle — a tiny dial like the sampling one, shown only on a dial that is
  spread AND whose track's spread shape is Step, since a continuous shape has
  nothing to step (`params.stepRule`, engine v0.0.231; the step is the track's
  Drift rate × 15% of the span). A global dial has no track and so no shape:
  no fourth bay.

### 4.1 The voice Pool, as shipped

`tracks[t].voiceRule.pool` is an ordered list of `{ id, weight }`, edited in the
Pool editor opened by Edit… on the rule (remove, ▲▼ reorder, add a voice, By
weight or In turn; Done keeps it, Cancel leaves settings and the engine exactly
as they were). It replaces the Blend voices editor of the owner's 128 a: a
legacy blend arrives as a pool of its weights with an exact migration, so no
stored piece moves. An empty pool means "the voice you picked, and only that".
Blank slate holds with an empty pool. Raising Chance on a track whose pool is
empty fills the pool with the voice bank in bank order, so "let it move" is
never a no-op. Done on a pool of two or more voices lifts a Chance of Hold to 1
(When bar becomes section) unless Chance was set on purpose afterwards.

Not yet in it: drag-to-reorder (the buttons are the reorder), and the Pool
layer editing inline in the rule (it summarises and opens the editor).

---

## 5. Routing — sources feeding the layers (not built)

Modulation sources (envelopes, LFOs, macros, any parameter patched out) feed a
destination's Chance and Pool. None of D5 to D7 is built beyond the
engine slice noted in the build sequence (phase 5); D10's accounting and
warning shipped in v0.0.249 (its own status line says what is and is not
there). They are kept whole,
because the token table in D7 is already reserved and permanent.

### D5 — Always show routing in use; no visibility switch

*Status: decided 2026-07-27. Not built (no sockets).*

The draft's panel-level "Show routing" switch is **dropped** as cognitive
overhead. Instead:

- A coloured fill on the top-left circle means a lead of that colour arriving;
  top-right means one leaving.
- Sockets are shown **dimly at all times on min-max dials** — touch screens
  have no hover, so a hover-only reveal would be unreachable on a phone.
- Hovering a dial with nothing patched brings both empty circles to full
  intensity.

### D6 — Envelopes per voice; LFOs and macros global

*Status: decided 2026-07-27. `lfo.1` and `macro.1` as routing sources
(v0.0.168), reachable from the page, with any dial as a source, in the 27.0
beta (§ 7, phase 5); envelopes as sources, the panels and the sockets are not
built.*

**Settled.** ENV 1 always exists and controls amplitude; users add more through
the same mechanism. The universal-then-localised model (ENV 1 becoming ENV L1
when edited) is rejected — a control that silently renames and changes scope
when touched has no precedent users could transfer in.

The patch-in menu offers **ENV 1, ENV 2, LFO 1, MACRO 1**, then "other": first
every parameter already patched out, then every parameter.

**MACRO 1** behaves exactly like LFO 1 but its panel appears **above** the
tracks, and the view scrolls to a macro the first time it is selected. LFO
panels appear below the track list.

### D7 — Inheritance is dial → voice → instrument → track → bus → master

*Status: decided and RESERVED 2026-08-12 (the token table below is code in
`src/scripts/param-registry.js` as RESERVED_TOKENS). Every registry row's scope
is `voice` today.*

The draft collapsed voice into track. **Wrong, and corrected twice.** A drum
track has at least one instrument, and each instrument cycles voices differing
in pitch, noise and decay — so **voice sits below instrument**, not above it. A
melodic track has one instrument with one voice, so both levels exist but
neither is visible there. The percussion kit editor's existing
Common-plus-override structure is the shape this generalises.

**Six levels, and all six must be reserved in the path grammar before the first
public link.** An earlier draft of this document said four (dial → voice →
track → master), which would have booked a namespace with no room for
`instrument` or `bus`. Reserve alongside them: the modulation-source namespaces
(`env`, `lfo`, `macro`, utility ids), the sampling enum values, and the
step-rule enum values — graph edges serialise from v0.0.39 and are permanent
from the moment one is shared.

**The reserved tokens, verbatim (2026-08-12).** These are the wire spellings a
serialised graph edge, sampling field or step rule will use. Nothing enforces
them yet because nothing serialises them yet — that is exactly why they are
written down now, while changing a spelling still costs nothing. The registry
build adopts this table as its vocabulary; any addition extends the table in
the same commit.

| Namespace | Reserved tokens | Source of the list |
|---|---|---|
| Path levels | `dial` `voice` `instrument` `track` `bus` `master` | D7, this section |
| Modulation sources | `env` `lfo` `macro` `param` | D4/D8 — per-voice envelopes, global LFOs, macros; `param` is another dial read as a source |
| Utility modules | `sh` `mix` `mul` `slew` | The maths-module item: Sample & hold, Mix (signed sum), Multiply, Slew |
| Sampling (when a stepped source fires) | `note` `bar` `chord` `section` | The sampling-control dial (`note` is reserved, not offered) |
| Step rule (what value it takes) | `absolute` `walk` `up` `down` `pingpong` `cycle` | The fourth-bay step-rule item |

**The address (27.0 beta, open questions 1a and 2a).** One separator, the dot,
in `src/scripts/dial-address.js`, which every writer goes through. A dial is
`<owner>.<dial>`: `pad.level`, `melody.patch.keys.filter.cutoff`, and
`@global.complexity` for a piece-wide dial. A source is `lfo.1`, `macro.1`, or
`param.` plus a dial's address (`param.@global.complexity`). `params.routing`,
`params.sampling`, `params.stepRule` and a recipe's `walks` all use it. The old
colon spelling (`pad:level`) is read for ever and never written. The six level
words stay reserved for the levels that are not addressable yet; an owner today
is a track id or `@global`, and a track may really be called "bus", so a level
will need a spelling no track id can take (as `@global` has).

Two spellings ruled out on sight, so nobody books them by accident: `inst`
(ambiguous against a future `instance`) and `random` (says less than
`absolute` about what the draw is relative to — the span).

### D10 — Warn on measured degradation

*Status: decided 2026-07-27. **Accounting and warning BUILT v0.0.249.** Every
tier in `power.js` now carries `maxConnections` (Eco 4, Low 8, Med 16, Full
32 — a forward budget sized for a node per connection, not a measurement:
today an edge is a little arithmetic once a bar). The page counts the
ENGINE's sanitised `params.routing` edges (`lfo.1` / `macro.1` sources) at
boot, after any snapshot load and once a bar, and hands the count to
`governor.setConnections`; the emitted budget carries `connectionsOver`, and
while it is true a plain sentence under the genre picker
(`#processor-warning`) names the count, the tier and its budget. The governor
never refuses an edge or moves the tier because of one. Reached by a share
link, a preset, or the "What moves each spread" lists, and held by `tests/power-smoke.mjs` (budget and threshold per tier, the
verdict flipping when the governor steps down) and `tests/page-boot.mjs` (a
20-edge link over a Low–Med span).*

The draft's "warn from LFO 3" becomes a warning on **active modulation
connections**, wired into the existing power governor (`power.js`), which
already senses CPU pressure and frame times and steps quality tiers. Modulation
connections join what the tier budget accounts for, and the warning appears
when connections exceed the current tier's budget. One oscillator fanned out
costs roughly one node per connection, so ten dials on one LFO cost more than
three idle LFOs. Copy keeps the owner's framing: everything is processed in the
browser, so fewer connections give the best experience for everyone.

---

## 6. Disclosure — what shows when

The global level and the in-place "more" of section 1.2 are the disclosure
model for every rule on the primitive. D11, below, is the earlier decision for
the routing layer, which follows the same principle: nothing appears until the
person opens it.

### D11 — The routing layer is off by default

*Status: decided 2026-07-27, amended 2026-08-13. The Simple / Advanced /
Expert level for rules is shipped (v0.0.196); the routing corner affordances
are not built. The "Simple tab keeps four dials" sentence is the Now layer of
the Simple level: more of them is the person opening a layer, not the tab
growing.*

Nothing above appears on the Simple tab. Corner affordances appear only when
**Advanced** is open. The Simple tab keeps its **four** dials.

**DECIDED (owner, 2026-08-13, his 137: a).** The modulation graph is FREE at
launch; the user-authored instrument work follows in v0.2.x.
The routing half is therefore buildable now, in the phase order below —
phase 1 (the parameter registry) is the entry point.

---

## 7. Build sequence

Six phases. Phases 1-2 are the foundation and ship no visible change.

1. **Parameter registry.** One declarative table keyed by dotted path, carrying
   domain, curve, unit, rangeable, scope (dial / voice / instrument / track /
   bus / master) and *sampling* (note / bar / chord / section) — there is no
   `format` or `default` column; those were never built. The engine sanitiser
   is derived from the domain, integer and nullable fields. `rangeable` and
   `sampling` are declared on every row but not yet CONSULTED by anything
   downstream of the registry itself: `walkSampling()` (`ambient-engine.js`)
   reads `params.sampling`, the wire map, not the row, and `isRangeable()`
   (the registry's own accessor) has no PRODUCTION caller — its one caller is
   `tests/registry-contract.mjs`, which asserts the column against what the
   sanitiser really does, so a `rangeable` that stops being true fails a gate
   rather than waiting for a phase to adopt it. (At phase 1 every dial still
   took `allowRange` as a hand-passed literal; phase 2c made the page's
   `registryDial()` read `rangeable` off the row.) This deletes the boot-time
   capability probes (`probePatchSource`) and states `allowRange` as a
   registry property in principle; making anything actually read it that way
   is later work. No user-visible change.
   **SHIPPED v0.0.165 (2026-08-14) for the PATCH namespace**:
   `src/scripts/param-registry.js` (rows + RESERVED_TOKENS as code), the
   engine's PATCH_SCHEMA is built from it, `PATCH_OSC_TYPES`/`PATCH_FILTER_TYPES`
   are registry rows, the page's eight patch-field probes became registry
   lookups and `probePatchSource` is gone. `tests/engine-smoke.mjs`
   ("v0.0.165: the registry and the patch schema cannot drift") pins
   registry↔schema against drift, including the invariant that `rangeable`
   derives from `kind`. Every row's `scope` is `voice` today — track/bus/
   master rows have no phase that has claimed them yet.
2. **`buildKnobEditor` becomes a renderer over the registry.** The ~600 lines
   of hand-written `addKnob` literals collapse into a loop. Behaviour must be
   byte-identical; the existing smoke tests are the gate.
   **Phase 2a SHIPPED v0.0.166 (2026-08-14)**: the sculpt/call spec tables
   (`overlayRegistryDomains`) read their domain from the registry row for
   every field that has one, and `DETUNE_MAX` is the registry ceiling.
   `shape1`/`shape2` were the known gap — both had registry rows while the
   knob editor kept its own literal `min: 0, max: 3` — and **v0.0.171 closed
   it**: the two morph dials read their row like every other numeric dial, so
   2a's own summary is true at last. A missing row is no longer a fallback to
   a literal either: the sculpt/call specs' `min`/`max` were deleted outright
   in 2a, which made a field the registry does not carry a dial with undefined
   bounds writing NaN into the patch. **v0.0.171** made that a refusal instead
   — `overlayRegistryDomains` drops the dial and says so in the console, and
   `tests/registry-contract.mjs` scans both spec tables against the registry
   so a rowless dial cannot reach a build at all. The octave DIAL was
   a second, separate gap (closed 2026-12-23), already present before 2a: it shipped ±1 while
   the registry, the sanitiser and every voice's own OCTAVES table
   (`engine-voices.js`, "v12: two octaves either way" — `[-2, -1, 0, 1, 2]`)
   all accept the full ±2. Whatever justified the ±1 cap when it was written
   does not match what is in the voice table now, and nothing downstream
   currently depends on the dial staying narrower. **Phase 2b SHIPPED
   v0.0.169 (2026-08-14)**: the slider fallback editor's fourteen domain
   literals joined the registry reads through the shared `patchDomain()`
   both editors now use. **Phase 2c** (v0.0.187/189 looped the Filter,
   Envelope and Sends dials of both editors over the registry; the rest
   landed after v0.0.241): every registry-backed dial in BOTH editors is
   built from `registryDial(path)` — field, ends, curve, unit and
   `allowRange`, the last now DERIVED from the row's `rangeable` rather than
   hand-passed (the blanket `engineCaps.patchV19Range`/`patchNoiseRange` and
   `patchDetuneBipolar`/`DETUNE_MAX` copies are gone, as are `patchDomain()`'s
   and `registryEnum()`'s pre-registry fallback literals, shape1/shape2's
   `0, 3` among them). Enumerations (filter type, material) are index dials
   over the row's value list, so `FILTER_ORDER` went too. No
   dial disagrees with its row: the octave dial's ±1 (row ±2) and Resonance
   drawn linear (row log) were the last two, closed 2026-12-23 (open questions
   11 and 10), and the `DIAL_DEPARTURES` table that named them is gone.
   `tests/registry-contract.mjs` scans both editors for any literal bound,
   clamp, curve, tick list, option list or allowRange; `tests/fixtures/editor-dials.json` and
   `editor-controls-fallback.json` held unchanged across the refactor. What
   stays per dial is a page fact: label, format, step, tick marks in the
   sculpt/call tables, the value a patch without the field shows.
3. **Gesture rebuild (D1, D2, D9).** Base-and-spread drag model, axis lock,
   centre-tap default, muted-grey zeroed state, live-value pointer (reusing the
   `ghostValue` substrate), full-diameter indicator for enumerations. Deletes
   `onDoubleClick`, the click-to-toggle path and the inside/outside-face zone
   scheme. Raise the mobile `--knob-size` breakpoint. Ship with no routing at
   all — this phase alone must leave the app fully usable.
4. **Sampling control (D4).** Generalise `walk()` from its hard-coded per-bar
   step to the registry's `sampling` field, add the inherit state, and ship the
   bottom-left tiny dial with its four icons. Delivers "a min-max dial must say
   how the value is chosen" without any patching yet.
   **ENGINE HALF SHIPPED v0.0.167 (2026-08-14)**: `params.sampling` (sparse,
   walk-keyed, replace-on-supply), honoured for `chord` and `section` with
   `bar` the unstored default, gating both the random walk and every shaped
   drift's phase counter; `'@global'` spans gate through the same map.
   `note` is refused at the sanitiser until per-note resolution exists (the
   bar-cadenced caches make it structurally later), so no stored token can
   lie. **UI SHIPPED v0.0.319** on the existing gesture model (the chair's
   call: the open phase-3 ruling, open question 3, is about the BIG dial's reset,
   and the tiny dial's own tap-to-inherit is D4's either way). When phase 3
   raises the mobile `--knob-size`, the bays grow with it (they are 20% of the
   face). A load (preset, link, Back, undo) now states both maps to the
   engine, `{}` when it has none — before, the engine kept the last piece's.
5. **Modulation graph (D3-D6, D10).** A serialisable list of
   `{source, destination}` edges — no depth field, since spread is depth.
   Sources are envelopes (per voice), LFOs and macros (global), and any
   parameter patched out. One slot per destination, so patching replaces the
   internal randomiser. Patch sockets, ENV/LFO/MACRO panels, connection
   accounting in `power.js`.
   **FIRST ENGINE SLICE SHIPPED v0.0.168 (2026-08-14)**: `params.routing`
   edges with `lfo.1` (global sine, `params.lfo1.bars`) and `macro.1`
   (`params.macro1`) as sources; one-slot-per-destination enforced at the
   sanitiser (last wins); a routed walk key's position IS the source value,
   gated by hold/freeze and composed with v0.0.167 sampling. Still to come
   in this phase: envelopes as sources (per-voice), LFO 2+/macro 2+ and the
   drawn sockets of D5. The D10 power-governor accounting shipped v0.0.249.
   **SECOND SLICE SHIPPED (27.0 beta)**: the dotted address (D7), any dial as a
   source (`param.<address>`), loops refused, and the first UI. That UI is a
   list rather than sockets: "What moves each spread", one row per spread dial
   with one select (its own drift, LFO 1, Macro 1, or a dial), behind the voice
   editor's existing "more" and, for piece-wide dials, Advanced Sound's. It adds
   nothing to the surface and no gesture. A choice that would close a loop is
   greyed in words; LFO 1's length and Macro 1's value are dials in the list,
   shown only while a row there uses them. Held by `tests/routing-contract.mjs`,
   `tests/routing-link-page.mjs` and `tests/patching-drive.mjs`.
6. **Dissolve the Randomise row (D8).** Volume, Timing and Pan become spreads
   on their own dials; Pitch splits into Passing notes and Octave wander; Voice
   becomes a probability dial. `vary.*` migrates: `null` becomes a MACRO patch,
   an explicit number becomes a spread. Do not delete the old params until a
   release has passed with both paths live.
   **SHIPPED v0.0.275** (Volume as the Dynamics dial — see D8's status). The
   READ path is the forever shim (`foldLegacyVary`, engine and page); the
   write path retired at once rather than after a release, because a v0.0.274
   build reading a dual-written link would still lose Pan's and Timing's
   centres and Passing notes — the schema-5 stamp tells it so instead.

The "build your own instrument and assign dials to anything" work
extends the same registry with user-authored bindings — it is the phase after
this programme, not a parallel one.

## 8. Risks

- **Serialisation was already permanent and unversioned until v0.0.35.**
  Share links shipped in v0.0.33 carrying the raw settings tree, base64url'd,
  with no schema field — so an older client meeting a newer link silently
  dropped keys it did not know and played a different piece **under the right
  three-word name**, because the name is a hash of the payload bytes. v0.0.35
  adds a `v` field and a "made with a newer version" notice; absent `v` reads as
  version 0, so existing links keep working. **Standing policy from here:
  serialised keys never rename.** `randomness` and `repetition` stay the wire
  keys forever; Variation and Reprise are UI labels only.
- **Registry paths and graph edges also go into presets and links.** A path
  renamed after launch breaks every link ever shared.
- **Phase 2 is a large no-op refactor.** Its only defence is the existing test
  suites; if coverage of the patch editor is thin, widen it before starting.
- **Phase 3 changes muscle memory for every existing control**, including dials
  that never had a range. It is the phase most likely to need a real-device
  test on a phone before it can claim done.
- **Behavioural drift.** Phases 4 and 6 change how existing presets sound. Both
  need a frozen-reference audio comparison — **which does not exist and is not
  scheduled anywhere.** `engine-smoke.mjs` is seeded and deterministic, so the
  substrate is there, but the harness has to be built before phase 4.
- **The gesture rebuild invalidates much of `knobscope-smoke.mjs`** (2,548
  lines exercising click-toggle, double-click reset, face zones, wheel and
  keyboard). Its replacement must be written against the spec *before* the
  rebuild starts — the harness already drives pointer sequences, so axis lock,
  re-arm, nearest-end grab and push-through are all unit-testable. "Feels right
  on a phone" is not a gate.
- **The keyboard path** — *resolved in part, v0.0.56 (noted 2026-09-25).* The
  risk as first written: arrows moved only the ends of an existing range and
  mode entry was click-only, so a keyboard user could not create a span, and
  deleting double-click would remove the only reset. Shipped since: Shift+Left
  and Shift+Right narrow and widen the spread and open one from a single value,
  and Backspace/Delete resets to the default (`knob.js` `onKeyDown`, held by
  `tests/knob-gesture.mjs`); on Tempo, Swing and Reverb tail that default is
  the setup's origin's value when it has one, and the reset says so (D2,
  open question 39). Still open, and filed in TODO as a decision: a
  dual-thumb aria contract — `role="slider"` with one `aria-valuenow` is wrong
  for two thumbs, and the fix (two focusable elements) changes every panel's
  tab order.
- **The `vary.*` migration needs a decode shim that lives forever.** Old share
  links carrying `vary.*` never expire, so only the *write* path may retire
  after a release; the read path cannot.
- **Axis lock is the one genuinely new interaction risk.** A 6 px threshold
  that feels wrong on a trackpad will feel wrong differently on a touchscreen;
  budget a tuning pass rather than a single guess.

## 9. Open decisions

None outstanding. Envelope ownership is settled (D6, per voice). The remaining
judgement call is the registry's path naming and the graph's serialisation
format, which are permanent once shared links exist — see section 8 and the
review recommendation.

## 10. The iOS gesture environment

A dial takes vertical drag = value, horizontal drag = spread (axis locks after
`LOCK_PX` = 6 px of travel), hub tap = zero, double-tap/double-click = default
(v0.0.60 reversed the single-tap reset: a tap does nothing but zero the hub).
iOS Safari gives the page none of that for free; this section is the policy that
makes the gesture survive a fingertip. Audited against the code on v0.0.240+.

### 10.1 Edge back-swipe

Safari's back/forward swipe starts from a touch within roughly 20 px of the left
or right screen edge and is recognised by the system BEFORE the page sees it.
No web API cancels it: `touch-action`, `overscroll-behavior` and
`preventDefault()` do not stop the edge gesture itself (they do stop the
in-page scroll/rubber-band that would otherwise follow). So the policy is
two-layered:

- **Inside a dial: the page must never be the thing that moves.** `knob.js`
  sets `touch-action: none` on every knob root, `setPointerCapture` on
  pointerdown and `preventDefault()` on pointerdown/pointermove, so a horizontal
  spread drag is delivered to the dial and not read as a pan. Current: as
  specified.
- **Near the edge: do not put a target there.** Spread drags START on a dial, and
  a dial whose face begins inside the 20 px band would hand Safari the gesture.
  Rule: every interactive surface keeps at least 16 px of gutter
  (`.site-header, main, .site-footer` already pad `0 16px`), and in landscape
  `max(16px, env(safe-area-inset-left/right))` because the viewport is
  `viewport-fit=cover`. A drag that STARTS inside the page and travels out to the
  edge is safe: pointer capture keeps it with the dial. Current: the 16 px floor
  existed; the safe-area term was missing (fixed).
- `html { overscroll-behavior-x: none }` removes the horizontal rubber-band /
  history overscroll in browsers that honour it. Honest limit: it does not
  disable iOS's edge swipe. Current: was missing (fixed).
- Fullscreen stage already has `overscroll-behavior: contain`.

### 10.2 touch-action per surface

`touch-action` is evaluated at pointerdown against the target and its ancestors
(the effective value is the intersection), so a drag-owning child inside a
scrolling panel is fine, but the choice cannot be changed mid-gesture.

| Surface | Policy | Why |
|---|---|---|
| Dials (`.knob` root, set by knob.js; also `.knob-cell`, `.vary-knob`, `.simple-dial` under `pointer: coarse`) | `none` | Owns both axes; any browser-handled pan or zoom would end the gesture in `pointercancel`. The cells repeat it so a press a pixel outside the face is not stolen. |
| Step grid cells `.seq-cell` | `none` (was unstated: fixed) | Owns a pointer drag (`cell` pointerdown/pointermove handlers measure travel from the press); without it Safari pans the page and cancels the pointer. `preventDefault()` on pointerdown does NOT prevent a pan. Lane grips and `.seq-band-top` already had `none`. Cost: a finger that starts on a cell cannot scroll the page; scroll from the lane label, the gutter, or the spaces between rows. |
| On-screen keys `.play-along-pads` | `none` | Multi-touch: every finger is a note, so no finger may become a pan or a pinch. Descendant pads inherit the intersection. Also `user-select: none` and, on pads, `-webkit-touch-callout: none`. Current: as specified. |
| Scrolling panels, popovers, text, readouts | default (`auto`) | The page must scroll; nothing there is a drag target. Dial readouts are inputs and keep their own selection behaviour. |

### 10.3 Centre tap versus double-tap zoom

The viewport meta is `width=device-width, initial-scale=1, viewport-fit=cover`
(no `user-scalable=no`, deliberately: pinch-zoom stays available for
accessibility). iOS Safari's double-tap-zoom is suppressed per element by
`touch-action: none` or `manipulation`; on a dial it is `none`, so the second
tap of the pair is delivered as a `dblclick` (knob.js `dblclick` -> reset to
default) rather than zooming, and there is no 300 ms click delay. The single
tap on the hub zeroes immediately on pointerup (travel <= `TAP_SLOP_PX` = 6),
so a double-tap is zero THEN default, which is an idempotent, harmless order.
Surfaces that are not dials never get a double-tap meaning, so they stay
`auto`/`manipulation` and zoom normally. Current: as specified.

### 10.4 Long-press

Held dials open the pin menu (`pinLongPress` in index.astro, v0.0.233): 550 ms
still (movement over 8 px cancels), touch and pen only. It first dispatches a
`pointercancel` to the dial so the hold can never land as a hub tap, then opens
the menu. To stop iOS racing it with its own callout/selection:

- `.knob { -webkit-touch-callout: none }` and `user-select: none` on the root
  (current: present), so no link/image callout or text-selection loupe appears.
- `contextmenu` is handled (`preventDefault` + open pin menu) for mouse
  right-click; on iOS the `touch-action: none` hold does not fire it, hence the
  timer.
- The 550 ms hold is deliberately longer than the 6 px axis lock and a normal
  tap so a slow drag start is a drag, not a pin.
- Pads and step cells: `-webkit-touch-callout: none` and `user-select: none`
  (cells fixed here), because a held key or cell must never raise a callout.

### 10.5 Not covered

Real-device behaviour (Safari edge-swipe distance, loupe suppression) cannot be
measured from the container; jsdom tests assert the declared properties
(`tests/page-boot.mjs`, `tests/knob-gesture.mjs`) and a device check on the
Mac test bridge or phone is the only judge.
