# Jam follow: tempo and key (wiring notes)

`src/scripts/jam-tempo.js` and `src/scripts/jam-key.js` are pure modules: no
DOM, no AudioContext, no clock. They are not wired yet. Suites:
`tests/jam-tempo-smoke.mjs`, `tests/jam-key-smoke.mjs`.

## Both: rules for landing a proposal

- **Opt-in, separately.** Two Jam settings, "Follow my tempo" and "Follow my
  key", both off by default. Off means the module is not fed and nothing moves.
- **Shown to the player.** Every adopted change emits on the existing `jam`
  event (add `bpm` / `tonicPc` / `mode` / `confidence`) and the Jam readout
  says it ("Following you: 94 bpm", "Following you: G major").
- **Never stepped.** Tempo moves at bar lines only, at most 3 % a bar (the
  module already caps it); the scheduler then ramps to it across the bar. A
  key change lands only at a section or phrase boundary (or the next chord
  span start), through the same path a manual key change uses, so sounding
  notes release through their cancel fades and nothing re-pitches mid-note.
- **Reset on any manual change.** If the player sets tempo or key by hand,
  or turns Jam off, call `reset(...)` with the new value.

## Tempo: `createTempoFollower({ bpm, beatsPerBar, minBpm, maxBpm })`

- Create on `setJam(true)` with the current bpm, `bar.beats`, and the app's
  tempo limits. `reset(bpm)` on setJam(false) and on any manual tempo change.
- **Feed:** in the note-on path, beside `jamNotes.push(...)`:
  `tempoFollower.onset(when, vel)`. Feed kit hits too; a
  rhythm is a rhythm. `when` is the same AudioContext time.
- **Read:** in `jamBar(time)`, after the dynamics block and only when
  `jamOn && jamFollowTempo`: `const t = tempoFollower.update(time)`. `time` must
  be the bar line, because `phaseOffsetSec` is measured against the quaver
  grid ending there (positive = the player is late).
- **Land:** if `t.bpm !== currentBpm`, set the tempo for the NEXT bar through
  the engine's own tempo setter (whatever the tempo dial calls), never by
  rewriting the bar already scheduled. Do not chase `phaseOffsetSec` with
  tempo; at most nudge the next bar's start by a fraction of it, capped at
  20 ms, and only when confidence > 0.7. A silent player moves nothing.

## Key: `createKeyFollower({ tonicPc, mode })`

- Create on `setJam(true)` with `bar.rootPc` and the current scale NAME (a
  `SCALES` key; chromatic is not followable). `reset(tonicPc, mode)` on any
  manual key or scale change and on setJam(false).
- **Feed on note-off, not note-on:** the module needs a duration. In
  `noteOff`/`releaseKey` (and for the AE-20, wherever a held note ends), for
  non-kit tracks: `keyFollower.note(midi % 12, (offTime - held.entry.when) /
  beatSec, strongBeat)`, where `strongBeat` is true when the note started
  within a semiquaver of beat 1 or of the bar's middle pulse. Notes still held
  at the bar line are fed then, with their duration so far, and not again.
- **Read:** in `jamBar(time)`, after harmony, when `jamOn && jamFollowKey`:
  `const k = keyFollower.update()`, exactly once per bar.
- **Land:** only when `k.changed`. Queue `{ tonicPc, mode }` as a pending key
  and apply it at the next section boundary through the normal key change.
  The module has already adopted it; if the band declines (the player turned
  follow off meanwhile), `reset()` to the key the band kept.
- Hysteresis lives in the module: four sounding bars at least 6 % outside the
  key, held for two bar lines, and a candidate that fits 95 % and leaves out
  a third or less of what the current key leaves out. The tonic is weighed
  by its triad (tonic fully, third and fifth half each), so an F major line
  that rests on C reads as F major, not C mixolydian: F and A outweigh E and
  G. Equal readings go to the plainer key (fewer accidentals against major or
  minor on its tonic), so C D Eb F G Bb is C minor, not C dorian. Limit: a
  line that sits on one note for half of every bar is heard as centred there;
  a line in F that holds C on beat 3 of every bar and never plays E reads as
  C dorian.
