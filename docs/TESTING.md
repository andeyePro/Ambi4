# Ambi4.work — manual release test (~15 min)

## Automated gate before any of this: the page boot test

The generator page has shipped blank twice (a crash inside its init, invisible to
`astro build` and to the module smoke tests). It now has a permanent regression
gate that executes the BUILT page bundle in jsdom with stubbed audio and asserts
the app unhides:

```
npm run build && node tests/page-boot.mjs
```

Green = the page boots against today's modules. Red = do not deploy; the failure
line quotes whatever init threw. Run it after ANY change to `src/pages/index.astro`,
to `src/scripts/page/`
or to a module the page imports.

It also asserts the placement rules, which are markup `astro build` cannot see:

- v16 — the factory-preset gallery renders on the Simple tab BELOW the dials,
  with at least one preset card built from the build-time list. An empty gallery
  means the preset payload never reached the page.
- v18 — the oscilloscope sits ABOVE the tab strip and above the piano roll (not
  inside the Simple panel), carries no panel title, keeps the word
  "Oscilloscope" hidden while it is expanded, and has a populated legend even
  with the engine stopped.
- v26 — the oscilloscope has no `.module-panel` faceplate and its chrome
  (note, legend, options, fullscreen button, twisty) sits in an overlay OUTSIDE
  the collapsible body, so collapsing cannot take the twisty with it; both
  displays carry a fullscreen button and the fullscreen host is in the
  document; Repetition, Swing and Reverb tail share the Advanced main-dial
  row; switching Osc 2 off hides the Mix dial and switching it back on
  restores it; and the percussion editor keeps its feel dials on ONE row.
  jsdom implements no Fullscreen API, so the page hides both ⛶ buttons there —
  the gate proves they are in the document, not that they are visible.
- v19 — selecting Texture's "Coloured noise" voice and opening its editor builds
  at least ten patch dials, in Spectral / Motion / Bursts sub-rows. A voice can
  declare fields in its `controls` table that the editor's builder does not know
  about; nothing else notices, the dials simply never appear.
- v12 — the texture editor's header carries the Mono toggle and the Glide dial
  (both probed against `getParams()` before they render).
- v21 — the percussion lane list (High first, Low last), "Add lane" copying the
  neighbouring lane's pattern, click-to-type renaming, remove-proof built-ins,
  the per-track Swing/Density dials and the per-step note length. Each of these
  is asserted ONLY where the engine's own sanitiser accepts the param behind it
  — the gate runs the same probe the page does, so it starts demanding the
  control the moment the engine lands the param, and accepts its absence before
  then. A dial that renders against an engine which drops the param is also a
  failure: a control that does nothing is worse than no control.
- Iteration 4 — same probe-gated discipline as the v21 bullet above, applied
  to three more surfaces: the Scale select gains Ionian/Mixolydian/Phrygian
  options only where `mode` accepts each one; the Chord length select (near
  Structure) shows only where `harmony.rhythm` survives the sanitiser; and the
  pad editor's Breath knob shows only where `tracks.pad.padBreath` does — and
  never on any other track's editor.
- v21 track registry — the track rows are the ENGINE'S list, not the page's:
  their count, their order and their labels are asserted against `getTracks()`,
  so a page that grew a track list of its own again fails here. The one
  hardcoded table the page keeps — `FALLBACK_TRACKS`, the branch an engine
  bundle without `getTracks()` boots on — is read out of the page source and
  matched against the live registry 1:1: ids, order, labels, families, and the
  tuned/sequenced sets derived from it. Nothing else exercises that branch, so
  a fallback that has drifted from the registry would otherwise sit there
  silently waiting to boot the wrong six tracks.
- v26 genre transport — the genre picker under the Play key holds every file in
  `src/data/genres/` plus "Surprise me" (favourites are the ☆ beside it, not an
  entry); a fresh boot
  (which is exactly what this harness is) opens ON a genre, with params inside
  that genre's declared ranges rather than at the engine defaults; picking a
  genre compiles it into the live params; loading a factory preset clears the
  tag; the ☆ opens the favourites editor, which covers the whole set, a favourite adds its mood
  group to the list and the hide toggle prunes it; and the Pause button's
  explanation is matched against whether the engine build really ships
  `pause()` — the same probe-gated discipline as the v21 bullet above.
- Keybindings (ui-review fix 19) — with no favourites, `2` loads the second
  factory preset, `]` the next and `[` the one before, all read back at the
  ENGINE (bpm and pad level); `A` / `S` switch tabs; with two ☆ favourites `1`
  and `2` load them (the engine's genre slug), `3` falls through to the first
  preset, and `]` walks the genre list; `?` opens the sheet, Esc and Close shut
  it, and the tour panel's Keyboard shortcuts button opens it too. The guards
  are checked the same way: a digit or letter typed into a text field, a
  Ctrl/⌘ chord, and any key while musical typing is on change nothing.
- Hide (Factory, edited and your own, step 3) — "Hide this voice" in the pad
  editor's "more" fold hides Glass: it stays listed and playing at the ENGINE
  while in play, persists under prefs `hidden`, leaves the picker once Warm is
  picked, and a factory preset naming it (`2`, Open Plan) still plays it. The
  picker ends with "Hidden: 1 preset…" (then "…, 1 of yours…" once an own
  voice is hidden too); choosing it changes nothing at the engine and opens
  the Hidden view, where Delete is live only while every ticked item is the
  person's own, Unhide puts Glass back, and Delete removes the own voice and
  closes the empty view. Genres: the ☆ panel's "Hide <genre>" hides the one in
  play (still listed while it plays), it leaves the list once another plays,
  `]` does not step onto it, and the genre list's entry reads "Hidden: 1 genre…"
  (a hidden stock genre is a genre, not a preset) and its view unhides it.
- Fresh install — this harness boots with empty storage and no consent, which is
  every first-time visitor: nothing is persisted before consent is granted, every
  track row builds a randomness control, and no dial read-out comes up NaN
  (the failure mode when a param arrives as a `{min,max}` range default).
- Guided tour — every step of `TUTORIAL_STEPS` rings a control that exists,
  exactly once, in the BOOTED document, and switches to a tab the page has.
  This is the half `tutorial-smoke` cannot reach: the targets the page script
  builds itself (Add track) are absent from the markup.

## The suites

Every one runs on a bare `node`, no bundler and no test runner. Counts are as of
v0.0.33 — a suite that suddenly reports fewer checks has lost tests, which is a
failure in itself.

```
npm run build && node tests/all.mjs   # EVERY suite below, non-zero if any is red
```

`tests/all.mjs` discovers the suites, so a new one is run the day it lands. It
replaced a list in this file that was run by memory — which is how `voices-smoke`
sat red for ~30 versions and `power-smoke` since the Node 22 move, both unnoticed
(audit, 2026-07-31).

### How the full run goes

`tests/all.mjs` copies the project to the machine's own disk and runs the suites
there, several at once, the longest first: as many as there are processors, by
the container's cap and not the core count, and as fit in the container's memory
limit less what is in use, never the host's free memory. It reads both again
before each suite it starts, so a cap that moves mid-run is followed. `page-boot`,
`hostile-structure`, `blank-slate-sounds` and `recipe-sheet-page` run beside each
other only if their recorded peaks fit in 8 GB together. One run at a time on a
machine: a second refuses to start.
The copy also means an edit or a rebuild while it runs changes nothing in it.

- **A suite on a real clock** (`page-boot`, `blank-slate-sounds`,
  `grid-lanes-page`, `voice-rule-page`) says so in a line beginning
  `// all.mjs: clock`. Those go first, one at a time, and never on less than a
  whole processor each. A new suite whose audio clock is the wall clock, or that
  asserts how long something took, needs the line.
- **A suite that fails beside others runs again alone** at the end. Alone is how
  every suite ran before, and that reading decides: red twice is red, green the
  second time is green and listed with what it said the first time.
- **A hang** is killed after 40 minutes (`AMBI4_SUITE_LIMIT_MIN`) with every
  process under it, reported as HUNG, and red. It is not tried again.
- **A suite holding more than 4 GB** (`AMBI4_SUITE_LIMIT_MB`) is killed the same
  way, reported as TOO BIG, and red. This holds under the runner only: give a
  planted fault run by hand a limit of its own, because a fault can make a loop
  allocate without end (one took 40 GB, 2026-12-24).
- **A suite of parts** (`hostile-structure`, through `tests/lib/shards.mjs`) has
  its parts run as jobs like any other. One part alone:
  `AMBI4_SHARD=3/12 node tests/hostile-structure.mjs`.

```
node tests/all.mjs --build          # build first, or bring back dist/ if this exact source was built here before
node tests/all.mjs --changed        # PARTIAL: only what the difference from origin/dev could reach (--changed=<ref> for another)
node tests/all.mjs page-boot genre-smoke   # PARTIAL: these by name
node tests/all.mjs --jobs=1         # one after another
```

A partial run says PARTIAL RUN on its first line and its last. It is for the
minutes between edits: **a push to dev still needs the full run.**
`tests/runner-smoke.mjs` holds the runner itself to all of the above.

Page suites import jsdom from `tests/lib/jsdom.mjs`, which answers plain
selectors (tags, ids, classes, attributes) itself, because jsdom's own engine
visits the whole document for each. After a jsdom update, run the page suites
once with `AMBI4_SELECT_CHECK=1`: it asks both and stops at any difference.

Suites also run by name:

```
node tests/engine-smoke.mjs        # engine core against a mock AudioContext
node tests/voices-smoke.mjs        # the voice library
node tests/genre-smoke.mjs         # genre compiler + every genre played
node tests/listening-fixes-smoke.mjs  # hidden genres stay on their own instruments; one-chord presets hold one chord
node tests/stop-tail-smoke.mjs       # Stop, Finish and Pause then Stop: nothing of the old piece is left to sound in the next
node tests/tiny-dial-page.mjs        # on the built page: Undo from a tiny dial, a Recipe line's highlight let go
node tests/blues-smoke.mjs  # a melody scale in cents, bars left free, a chord rhythm, and 12-Bar Blues bar by bar
node tests/acid-house-smoke.mjs     # the bass pattern, open hats, sweeping spreads, and Acid House on 24 seeds
node tests/acid-house-page.mjs      # on the built page: the link, and the same rules entered by hand on another genre
node tests/turns-lead-smoke.mjs    # tracks that take turns and a melody in phrases, over twenty long pieces
node tests/walking-bass-smoke.mjs  # the walking bass: the line over thousands of seeds, and in the engine
node tests/feel-smoke.mjs          # swung takes, triplets, slowdowns under a slur, the arp grid under Auto, Enters
node tests/knobscope-smoke.mjs     # knob.js + scope.js
node tests/visualiser-smoke.mjs    # piano roll
# blocks-smoke.mjs went with the block editor when that code left
# this repository (2026-07-29). It lives with that code, not here.
node tests/power-smoke.mjs         # the governor
node tests/power-budget-smoke.mjs  # what playing costs: wakes, frames, canvas calls, DOM writes (--report prints the table)
node tests/prefs-smoke.mjs         # consent + persistence
node tests/share-name-smoke.mjs    # three-word link names
node tests/energy-measure.mjs      # the Energy dial's own measurements (D5: the ladder at 0 / default / max, filters open at the top)
node tests/energy-clauses-smoke.mjs # owner item-80 description, clause by clause: filters close at the floor, pad doubles and every instrument stays in at the top
node tests/saturation-smoke.mjs    # opt-in Drive: no nodes at 0, the curve, the law, the ramps
node tests/instruments-smoke.mjs   # the modelled instruments' kernels: tuning, bounds, onset, bark, dampers, tremolo, every dial
node tests/polish-smoke.mjs        # Polish Glue/Tone: no nodes at 0, placement, the laws, the ramps, share/recipe data
node tests/texture-grid-smoke.mjs  # texture's opt-in grid: gridless = dev's stream, a manual grid plays exactly its steps
node tests/doc-drift.mjs           # no retired control named in README, the open release pass, the page's words or registry hints
node tests/wav-export-smoke.mjs    # Save as WAV: the encoder's bytes and the tap
npm run build && node tests/share-roundtrip.mjs  # a page-minted link opened on a second page: every engine field arrives; and again on a build with Synthwave's chords, metre, mode and tempo rewritten: the pinned draws (v0.0.319) still arrive
npm run build && node tests/hostile-link.mjs     # a page-minted link (and a stored setup) with every scalar set to junk: page and engine agree, nothing NaN, nothing junk saved
npm run build && node tests/hostile-prefs.mjs    # corrupt stored presets (and layout, hidden, genre, genres, voices): the page boots, lists and saves only well-formed entries, a loaded preset agrees with the engine
npm run build && node tests/hostile-structure.mjs # a page-minted link (and a stored setup) with every STRUCTURE (step lists, rules, motif, custom structure, routing, …) and list entry set to junk: boots, editors open, page and engine agree, the Save is what the engine keeps
npm run build && node tests/routing-link-page.mjs # a link whose modulation connections cannot all work here: the engine keeps what it can, the share note counts the rest per reason
npm run build && node tests/tutorial-smoke.mjs   # the guided tour
node tests/text-size-smoke.mjs         # no text size or column rule in px, so the browser's text-size setting is followed (the layout at 200 %: tests/text-size-drive.mjs)
npm run build && node tests/first-minutes-a11y-page.mjs # the first two minutes by ear or by keyboard: heading outline, skip link, one voice per control, what Play says, focus after the tour, an ⓘ, Back and the chord cards
npm run build && node tests/page-boot.mjs        # the built page in jsdom (above)
```

Counts are deliberately NOT listed here any more: they moved every session and a
stale number reads as a lost test. `tests/all.mjs` prints each suite's own count.

### The mock clock and machine load

A suite that plays the engine on a mock clock should tick the scheduler BY HAND,
once per clock step, through `tests/fixtures/hand-ticker.mjs` (a stand-in for the
engine's ticker Worker). Stepping the clock against the engine's real 25 ms
interval is a race: under load the ticker starves, the clock runs past the
scheduler, the bar grid resyncs and a different preset fails each run (that was
vary-migration-smoke, red 2 of 5 runs on an idle machine, 2026-12-04). To see
whether a suite depends on real-timer timing, run it under the timer-chaos
preload — it drops and delays real timers deterministically, with no CPU load:

```
TIMER_CHAOS_SEED=1 node --import ./tests/fixtures/timer-chaos.mjs tests/<suite>.mjs
```

Still on real timers, deliberately: engine-smoke (it tests the ticker, hidden
tabs and finish timers themselves), cinematic-identity-smoke (captures
setInterval itself), the real-clock page suites, and those that stay green under
chaos. energy-measure used to be on this list for its D2, which measures latency:
ticked once per 80 ms of music it prints the same figures to the digit.

### The browser drives

Everything above runs in Node against mocks. The drives run against the BUILT
site in a real headless Chromium on the Mac test account
(`docs/rendering-host.md`), one file per behaviour, each asserting at the
ENGINE seam (`window.__ambi4Engine`) rather than the DOM wherever a value has
an engine-side truth:

```
tests/sweep-drives.sh                    # every drive, RED vs FLAKY split
.vibe/measure.sh local drive tests/<name>.mjs
.vibe/measure.sh local overlaps          # three sweeps, ONE viewport per run
.vibe/measure.sh local overlaps 390 844  # …pass a viewport for the phone check
```

**Why the sweep script and not a shell loop:** run back to back, seven of the
twenty-eight drives failed and every one passed when re-run alone (2026-07-31).
The drives are honest individually; the waits are tuned for an idle Mac. The
solo re-run therefore RESTS (`SWEEP_SOLO_COOLDOWN`, default 20 s) and a drive
that still fails gets a second rested run before it is called red — a re-run
three seconds after thirty browsers is measuring the load that failed it. The
script re-runs each failure solo and reports RED (failed alone too — a real
regression, non-zero exit) separately from FLAKY (green alone — load), because
a sweep that cries wolf is a sweep that stops being run.

| Drive | Holds the line on |
|---|---|
| dial-drive | pointer gestures on the dials |
| spread-all-drive | every rangeable dial takes a spread, engine-verified |
| simple-tempo-drive | Simple's Tempo view moves engine bpm; beat/bar landing |
| keep-share-drive | the transport's two rows, the Save or share panel at both sizes, Record and Save as WAV greyed and ready together with the reason said, the chord box's field styling |
| create-drive | the Create door: two doors (Start, Write), blank slate silences (incl. FX), Strip a layer, seeding, Write → Tap a rhythm, silent-under-Play |
| play-along-drive | musical typing reaches noteOn/noteOff; typing guards; stays armed on close |
| jam-drive | Jam through a fake Web MIDI input: held D F A -> engine degree 1, band plays Dm on the next beat, status "The band is on D minor"; a tapped F minor 7 outside the key; back to its own chords two bars after the last onset; wind mode feature-detected; unplug releases every held note |
| popover-drive | popovers stay on screen at 1280 and 390 |
| latency-drive | desktop output routes DIRECT (no media-element hop); reports the context's latency floor |
| tie-merge-drive | ties render as one wide box; mass edit lands at the engine |
| transport-drive, undo-drive | the transport keys and ⌘Z/⇧⌘Z |
| keep-work-drive | two real tabs on one store: a preset, a layout and a favourite saved in each are in both; the everything file downloads and opens again |
| sharelink-drive, provenance-drive, submit-drive | links, provenance, Submit |
| chordchip-drive, chordlength-drive, progression-drive | the chord loop editors |
| structure-edges-drive | structure/progression/MIDI/typed-melody/words edge inputs, rapid edits while playing, engine parity |
| layout-states-drive | the three measure.sh sweeps over 12 page states × 5 viewports × 2 themes, horizontal scroll, 24px primary targets, and no label far from the control it names (orphan sweep, 2026-11-05) |
| flows-drive | the tour end to end, every popover, Create, shortcuts, pins/layouts, a full Tab-order sweep |
| transport2-drive | pause/resume inside the fade, grid playhead through a pause, mediaSession keys, outro |
| mobile-touch-drive | real touch contexts at 390 and 360: finger-drags reach the engine without scrolling, long-press, popovers, keyboard-height viewport |
| dials-everywhere-drive | every dial in every editor (225) × drag, spread, typed value, reset — engine diffed after each; ~8 min |
| voices-edges-drive | voice drafts and the leave-guard at the engine's patch bank, Save/Revert/Forget, user-track drafts across remove/re-add and reload; ~4 min |
| sound-edges-drive | Reverb/Drive/Tempo typed extremes and rapid drags while sounding, the Timers popover's focus and caps, genre/key/scale while playing, the resolution ladder |
| first-visit-drive | the consent flow from an empty store, No thanks, a later yes, Storage throwing, quota, corrupt stored values, reload while playing, two tabs, ten fresh draws |
| webkit-drive | the page in Playwright's WebKit, desktop and iPhone UA: boot, play, pause fade, dials, popovers, share, storage, fullscreen/pinned stage, record container, layout sweeps |
| ahead-drive | the phone's reserve in WebKit, starved (a held-up render thread, busy cores, the page hidden and shown): what the direct route loses and the reserve does not; the chunks' joins, the move to a new context, Pause, Stop, a played key; ~2 min |
| ahead-null-drive | every voice played through the reserve and in one plain render: the difference at least 80 dB under the note; ~2 min |
| wav-silence-drive | Save as WAV over four seconds of music and four of silence (every track off): both files report their full length — the tap keeps silence |
| firefox-drive | the page in Playwright's Firefox (desktop): boot, play/pause/resume on the no-cancelAndHold fallback, Reverb tail bursts with one convolver left wired, dials, an editor, storage, layout sweeps |
| soak-drive | fifteen minutes playing with an edit every 20 s: post-GC heap, DOM outside the voice editors, listeners, audio-node census, bar starvation, long tasks; ~16 min |
| churn-drive | every repeatable edit (editor, pause, tabs, Create, dial, genre, voice) 18 times after a warm-up, a slope per cycle for heap net of audio buffers, DOM, listeners, intervals, subscriptions, observers |
| keyboard-only-drive | every flow by keyboard alone, asking after each action where focus is NOW: transport, a typed dial value, editors, the chord-loop box, structure, the grid, Create, Add track, presets, the tour, pins and layouts, Timers, full screen — in Chromium, Firefox and WebKit (Option+Tab, Safari's full keyboard access) |
| a11y-drive | names, dial valuetext vs engine, contrast in both themes, focus-visible, duplicate ids, live regions, reduced motion, zoom 2 |
| first-minutes-access-drive | the skip link drawn and landing, both themes; forced colours keep what is chosen visible; the boot modules download beside the page script |
| live-click-drive | the engine's output tapped by an AudioWorklet: largest sample step for every action while sounding; ~100 s |
| finish-outro-render-drive | Finish pressed mid-chord on Far Rain, Ambient and Lofi Beats, Stop on Far Rain, and Play pressed in Far Rain's ending (the outro's notes must fade, not cut), with a meter on EVERY note: no sounding note falls more than 30 dB in 100 ms until the piece has ended (the 50 ms cancel is ~130), the closing bar within a bar of the press, finished 8.6 s after it; ~2 min |
| long-render-drive | the real page and engine rendered OFFLINE for eight minutes (Far Rain, Lofi Beats, Synthwave; Energy 0-100 and Change Never/Often typed into the dials mid-play): no lone step in the output that no track accounts for, none in any track outside a drum's noise burst, and a canary step that must be found; ~50 s |
| genre-measure-drive | every stock genre, 48 bars: notes per bar per track, silence, out-of-scale notes, loudness per bar, chord-loop adherence, and each genre's median within 4 dB of the public genres'; ~12 min |
| turns-lamp-drive | 12-Bar Blues just started: tracks on Auto that wait their turn have "rests" beside their name, within the name's room from 1280 to 320 px wide; the lamp says how much each plays; Stop clears it; ~10 s |
| squelch-render | Squelch and the drum machine, one note at a time, rendered offline: a slide strikes nothing, an accent opens the filter and closes it sooner, accents build up, the filter's slope, an open hat as long as its tie; ~10 s |
| mix-balance-drive | 12-Bar Blues on sixteen seeds and Acid House on eight, rendered offline: each part's loudness beside the whole and how often it stands clear, on models of headphones, a small speaker, a phone and a car; the piece's LUFS, true peak, and how hard the limiter works; ~1 min |
| undo-everywhere-drive | 72 actions, each diffed at the page store and the engine before, after ⌘Z and after ⇧⌘Z; a no-change gesture leaves no entry; ~9 min |
| share-browser-drive, presets-drive | a minted link re-opened and compared at the engine, every path; presets save/overwrite/load/delete/caps/full storage |
| chosen-drive, pitch-drive, section-drive | the grid's engine readouts |
| additive-render-drive, fm-render-drive, modal-render-drive | the Additive, FM and Modal sections measured from real offline renders (promoted from tests/pending 2026-11-05) |
| user-genre-drive, user-voice-drive | a genre and a voice of your own survive closing the tab (promoted from tests/pending 2026-11-05) |
| registry-dial-drive, sound-finder-render-drive | every editor dial draws its registry row and its ends reach the engine; every sound-finder word, rendered, moves the measure it names (promoted 2026-11-05) |
| blank-slate-first-minute-drive, genre-essence-drive, lesson-drive, voice-rule-drive | the Blank slate first minute, a genre's rules reaching the engine, the synthesis lessons, the voice rule (promoted 2026-11-05) |
| reverb-swap-render | a reverb tail swap through real convolvers, offline: the wet level through one swap each way and a tail swapping every 2 s, against the old schedule |
| preset-loudness-drive | every factory preset, 48 bars, two runs, with the two public genres in the same session: each preset's median within 4 dB of theirs, unless its loudest Level is already at 100%; ~15 min |
| instruments-drive, instrument-editor-drive | the modelled instruments played from the browser's worklet (level, onset, end, every dial); their editors laid out at a phone's and a desktop's width, a turned dial reaching the engine |
| loudness-drive, scope-drive, fullscreenbar-drive, driftshape-drive | output level, scope, fullscreen chrome, spread shapes |

Offline render harnesses (browser, `OfflineAudioContext`, measured not
listened to): `long-render-drive` (the whole page over eight minutes of
gestures; its header says how the page is put on an offline clock and what
that cannot see — an audio-thread underrun on a busy Mac, or a context
glitch, exists only on a real device; the nearest measure from here is a
real-time worklet tap like `live-click-drive`'s plus the engine's
`getStats().late`), `onset-render` (onset steps, slur chains, cancels, the mono hand-over crossfade, the steal and key-release fades held to 30 dB per 100 ms, sums), `slur-level-render` (a slur leaves its first note alone and brings the second to its own level in 5 to 60 ms),
`wash-sweep-render` (the wash holds its band), `call-breath-render` (the call
is a rising whistle, alone), `polish-render` (Glue's gain reduction and
held quiet level, Drive's THD, Tone's slope in dB/octave, and no step when
any of the three moves mid-note — it also runs in Node on node-web-audio-api,
`docs/rendering-host.md`). `wash-saw-render` is the Node one — it renders the
shipped wash and coloured-noise voices through its own small offline graph
evaluator, so it runs under `tests/all.mjs` with no bridge — and holds the
Ambient texture to no stroke (the noise never comes round again at a saw's
0.3-3 s rate; it did, every 1.87-2.17 s, off a two-second loop), no sweep, and
the whistle still standing above the noise.

`page-parts-page` holds what the page fetches only once it is usable (the track
editor, the Rules panel, the Create doors, the Recipe sheet, the tour): the first
visit's scripts stay under a compressed size, no part is preloaded with them, a
closed Rules panel builds nothing, and with every fetch failing each door says so
and opens on Try again.

`tutorial-smoke` reads `TUTORIAL_STEPS` out of `src/scripts/page/tour-text.js` and checks
it against the BUILT page: every target resolves to exactly one element (an
ambiguous selector rings whichever came first, so two matches fail as loudly as
none), every `tab` is a tab the page renders, no two steps ring the same control,
the arc runs Simple → Advanced and closes on sharing, and the copy is non-empty,
plain text, UK-spelled and free of brand names. It carries its own mutation
checks — a bogus selector, an ambiguous one, an unknown tab, a duplicate target,
empty copy, a brand name, a US spelling and a step that sends a newcomer back to
Simple all have to be caught, or the gate is not a gate.

Tester: the owner, Mac (Chrome or Safari) + iPhone Safari. URL: https://ambi4.work (deploys from main ~2 min after push — check the commit you expect is live before starting). Start with device volume MODEST — new voices are untested at loud levels.

Worst-first within each section: if a step fails, note it and keep going.

## 1. Core audio — generator at `/`

- [ ] Open `/` — the generator IS the homepage (not the old listing page).
- [ ] Click Play — audio starts within ~1 s.
- [ ] Listen 60 s at defaults — pleasant, no clicks/pops/clipping, no runaway volume.
- [ ] Button now reads "Finish" — click it: current bar completes, resolves to the tonic, fades out over ~8 s, then state returns to stopped. The ~8 s runs from the closing bar, so from the press it is up to one bar longer (about 12 s on Far Rain at 58 bpm). The chord that was sounding gives way to the tonic over about 3 s; no chord cuts out (2026-12-15 fault; measured by tests/finish-outro-render-drive.mjs).
- [ ] Play again; while the key reads Finish, press it once more: it now reads Stop, and pressing it while it reads Stop cuts the outro — fast stop, ~0.5 s fade, no click. (There is no separate Stop button.)
- [ ] Tabs "Simple" and "Advanced" present; arrow keys move between them; visualiser stays visible on both.

## 2. Simple sliders (playing)

- [ ] Tempo dial (Slow/Fast) — tempo audibly changes AND Advanced's Tempo dial moves with it (and vice versa). Click the Tempo readout and type a number: the dial follows. (There is no BPM field.)
- [ ] Energy (Calm/Lively) low → sparse/drone-ish; high → busier, more tracks join; in the top fifth (past 80%) every track gets brighter, the pad gains an octave double above its chord and the melody stops sitting bars out, and at full the whole mix is open (each track's tone filter at 18 kHz); below 9% every track is darker (its tone filter up to an octave lower at 0), while the default sounds as before. (v0.0.316) Moving it does NOT touch the structure, the arp mode or any track's Off/Auto/On: Energy decides how much plays among the tracks on Auto, and a track a preset or you turned Off stays Off (On stays On) — verify on Far Rain: bass and melody stay out at every Energy, and typing the value already shown (22, Enter) changes nothing and does not mark the preset edited.
- [ ] (v0.0.316) Low Energy is calm: on Far Rain and on Synthwave, 0% and 4% are quieter, slower and longer-noted than the default — never a loud or choppy bass, never busier than 22%. A bass below about 9% plays long held notes, and quieter the lower it goes.
- [ ] Change (Never · Now and then · Often) — each end audibly different over ~30 s. (v0.0.316) At Never nothing moves on by itself: over five minutes no instrument drops out or joins, the section does not change and the chord loop stays the same loop (a sparse track such as the rain is held playing, not held silent). From just above Never to 100% it changes more and more, the bass included: at the top it re-draws its groove now and then even when the structure is one long section. (The old Repetition is now Reprise, on Advanced → Sound → more.)
- [ ] Volume dial (Quiet/Loud) — smooth level change, no zipper noise.

## 3. Tracks + voices (playing)

- [ ] Each of the six tracks (pad, bass, melody, texture, arp, percussion) has a lamp (click it to cycle Off / Auto / On) + voice select.
- [ ] Set a quiet track to On — it joins; set a loud one to Off — it drops. No glitch on switch.
- [ ] Switch pad voice Warm → Glass → Strings → Choir mid-play — new notes use the new voice, no click, old notes ring out.
- [ ] Sample at least one alternate voice per track — note any that sound bad/harsh/too loud (per-voice verdicts wanted, see Report back).

## 4. Voice editor (playing, pad easiest to hear)

- [ ] Open the pad voice editor. Drag ADSR attack long — new pad notes swell in obviously slowly. Drag short — percussive onset.
- [ ] Sweep filter cutoff down then up — obvious darkening/brightening of new notes.
- [ ] Turn the filter Type dial to Vowel: Cutoff and Env amount leave the row and a
      Vowel dial (ticks for u o a e i, readout in letters) takes Cutoff's place.
      Sweep it: the sound says u… o… a… e… i. Back to LP: Cutoff returns where it was.
- [ ] Reverb send 0 → 1 — dry vs washed. Delay send similarly.
- [ ] The reset in the editor's head, beside the engine chip, restores the original sound.
- [ ] Edits apply to NEW notes only (no retro-change of ringing notes) — expected, not a bug.

## 5. Arpeggiator + structure (Advanced, playing)

- [ ] Arp track On, arp editor to Manual — pattern up/down/updown/random audibly differ; rate 1/4 vs 1/16 obvious; toggling steps off in the 16-step grid creates matching gaps.
- [ ] (Advanced → Music → more) Structure select → Custom: build A(2 bars, low intensity) B(2 bars, high). Blocks audibly alternate sparse/busy every 2 bars. Add/remove/reorder buttons work.
- [ ] Structure Waves for 1–2 min — slow intensity swell/ebb.

## 6. Visualiser

- [ ] Six labelled lanes in track order pad→percussion.
- [ ] Notes appear in lanes matching what you hear (mute a track — its lane goes quiet); levels move with the audio.
- [ ] Stop — visualiser idles (static frame, no animation).

## 7. Longevity + background tab (start this, do sections 8–10 while it runs)

- [ ] Start playback, switch to another tab/app for 10 min. KNOWN RISK: background-tab throttling may gap the audio — listen for dropouts/stutters and report yes/no + browser. Audio should continue while hidden.
- [ ] After 10 min: still musical, no drift into noise, no memory-pressure stutter.

## 8. Sleep timer + alarm

- [ ] Set sleep timer, custom 1 min, while playing — countdown shows near Play; at expiry a musical Finish (resolve + fade), not a hard cut.
- [ ] Set alarm 2 min ahead (tab open, Mac awake, click Set = the arming gesture) — armed state + countdown show; at target time playback auto-starts. Inline warning about tab-open/device-awake is present.
- [ ] Cancel works for both.

## 9. Consent + storage (fresh private window)

- [ ] Open `/` in a private window. DevTools → Application → Cookies + Local Storage: nothing of ours yet (no `ambi4-consent`, no `ambi4:*`, no `ambi4-generator-settings-v2`).
- [ ] Move a slider (first save-worthy action) — inline ask appears ("Remember your settings…?"), an inline element, not a banner.
- [ ] Click "Save on this device" — devtools now shows ONLY cookie `ambi4-consent` + localStorage keys namespaced `ambi4:*`. No third-party cookies anywhere.
- [ ] Reload — settings persisted.
- [ ] New private window, repeat, click "No thanks" — settings still work for the session (change a slider, it holds), but nothing lands in storage; reload loses them; not re-asked this session.
- [ ] Still under "No thanks", (Advanced → Presets → more) Save a preset: it is listed, and the line under the dials says it is listed for this visit only and that a share link keeps it anywhere (v0.0.286). Reload: gone, as it said.
- [ ] A browser that keeps nothing (Safari with "Block all cookies", or a browser with site data turned off): move a slider. NO "Remember your settings…?" ask appears and no `ambi4-consent` cookie is set; the slot reads "Nothing can be remembered here: this browser is not keeping anything for this site (a private window, or storage turned off), so your settings and presets last this visit only." Save a preset: the line under the dials gives that reason, and never says storage is full (fc-43).
- [ ] Still under "No thanks": the footer reads "· Remember on this device" (it is absent before any answer and after a yes). Click it: the same card opens again. "Save on this device": the footer link goes, and the preset and dials of this visit are in DevTools' Local Storage at once; reload keeps them. Again in a fresh No-thanks window, click it and answer No thanks: the No stands and the link stays (fc-44).

## 10. Presets

- [ ] (Consented window; Advanced → Presets → more) Name + Save a preset; change settings; Load it — settings restored. Delete removes it. (A damaged stored list — `tests/hostile-prefs.mjs` — boots with only its well-formed entries; the list holds 100.)
- [ ] (Advanced → Presets → more) "Submit" opens the contact form with the preset filled in; only a preset too long for a web address goes on the clipboard instead (paste somewhere to check it is valid-looking JSON).
- [ ] Same place: "By submitting, you agree to the preset terms." is always in view beside Submit preset; one press on "preset terms" opens all six paragraphs, and "contact form" in them opens the form. After Submit, a line under the row gives a reference (four groups of four), and the form's subject has the same one. Automated: `tests/submit-preset-page.mjs`; taking a preset down: `tests/takedown-smoke.mjs`.

## 11. Routes

- [ ] Old URLs all redirect: `/generator/` → `/`; `/ambient/eno/`, `/classical/mozart/`, `/instrumental/xander/` → `/`. There is no `/playlists/` page.
- [ ] The nav's Generator link takes you back to `/`.
- [ ] Every page's head has the favicon (`/logo/ambi4-mark.svg`) and Open Graph/Twitter preview tags whose image is `https://ambi4.work/logo/ambi4-card.png`.
- [ ] View source on any page: no `<!-- -->` comments (the templates' notes to editors are stripped at build, `astro.config.mjs`; `tests/site-head-smoke.mjs` holds it).
- [ ] Junk URL (e.g. `/nope/`) → proper 404 page.

## 12. iPhone Safari

- [ ] Open `/`, tap Play — audio starts. Note silent-switch behaviour (audio with switch on silent: yes/no).
- [ ] Sliders/tabs/track controls usable with a thumb; nothing overflows or clips off-screen.
- [ ] Finish works; lock the screen briefly — note whether audio survives (informational, not pass/fail).
- [ ] Record while playing, then stop: the file is `ambi4-<time>.m4a` — Safari writes MP4, not WebM — and the phone opens it. Chrome writes `.webm` and Firefox `.ogg` (v0.0.286).

## Report back

The six most valuable things to tell the orchestrator:

1. Any click/pop/clipping — with exactly what you were doing when it happened.
2. Background-tab 10-min result: gap yes/no, which browser.
3. Alarm fired on time yes/no; sleep-timer Finish musical yes/no.
4. Per-voice verdicts: which voices sound bad/harsh/mislevelled and need tuning.
5. Consent flow: anything persisted before you accepted, or after "No thanks"?
6. iPhone: Play worked? silent-switch result? any layout overflow?

## v6 delta (2026-07-25)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*
- [ ] Sleep timer and "Schedule start" both live behind the one clock icon by Play, in the Timers popover (one popover since v0.0.40; the tab-open warning appears only under Schedule start). Esc closes it, countdown chips show when armed.
- [ ] Melody defaults to Auto and Bass to Off at the engine's defaults (a genre draw overrides defaults anyway, so a fresh visit follows its genre); click a track's lamp to change its state.
- [ ] Tracks list: per-track Level knob (drag it sideways to make a min-max drifting range — a plain click does nothing; double-click resets). A Randomness dial per track; the Random button and Hold toggle are gone.
- [ ] Step sequencers at the top of Melody/Bass/Arp/Percussion editors (no Auto/Manual switch — owner item 79): while the app writes a line only its chosen steps show, outlined; the first edit makes the line yours from the bar it just played, filled, and Undo gives it back. Click cells on/off, drag vertically for the velocity band, [ ] or , . for probability. Percussion has three lanes; the Arp lane length follows its rate.
- [ ] Voice editors open when a track row gains focus; only applicable knobs show per voice (e.g. Wash shows no oscillator section).
- [ ] Heat check: leave it playing 10 min - the machine should run much cooler than the previous build (30 fps visuals, no glow blur).

## v14/v15 delta — big UI pass (2026-07-25)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*

Transport strip
- [ ] Desktop, two rows: Play / Pause / Back / Next with the Processor dial at the right; then Record / Save as WAV / Save or share / Create / one clock icon (Timers). The Timers popover behaves as before.
- [ ] Playing: the button reads "Finish" with a final-barline icon AFTER the word; the triangle is gone. One key does it all: Play → Finish → Stop; pressing it while it reads Stop cuts the outro, and while paused, Finish stops at once. There is no separate Stop button (gone v0.0.41).
- [ ] Record and Save as WAV are there for everyone, on both tabs.
- [ ] All transport buttons show on BOTH tabs this build.

Simple tab
- [ ] FOUR dials: Tempo, Energy, Change, Volume. Repetition (now Reprise) is fused into Change and has its own dial on Advanced → Sound → more.
- [ ] Each dial is labelled ONCE (under the dial), with end-marks at the tick extremes: Slow/Fast, Calm/Lively, Never · Now and then · Often, Quiet/Loud. No duplicated label row above.
- [ ] Change is ONE control for "how much does this change": turning it writes Advanced's Reprise (as its mirror, 1 − x) AND all six tracks' randomness in one go. Check on Advanced → Sound → more that Reprise moves the opposite way as you turn it.
- [ ] Change at the bottom reads "Never": perfect loop, tightest hook — set it to 0 while playing and the material should stop re-rolling. At 1 everything wanders.
- [ ] Hand-set Advanced's Reprise (or one track's own Randomness) to something inconsistent, then look at the Simple Change dial: it shows a blended average and must NOT have overwritten what you just set. Turning it again takes control back.
- [ ] Drag the Change dial sideways to make a drifting min–max range (a plain click does nothing): the range goes to every track's randomness, and Reprise takes the mirror of the range's midpoint (Reprise itself can't drift — the engine only accepts a single number there). Simple's Tempo refuses a range and says why.
- [ ] Processor dial under the transport (Eco/Low/Med/Full) with a readout of the tier and note cap. Set Eco while playing: the machine should quieten down; the voice editor's scope drops to the static OFFLINE trace instead of the live one.
- [ ] (v0.0.249) A fresh Processor dial reads as the span Eco – Full and the status says "Auto (…)": that span IS Auto. Drag it sideways to narrow it (say Low – Med): the status reads "Low–Med (low)" or "(med)", the small live pointer sits on the tier in force, and under load it never leaves the span. Narrow it to nothing (one tier): it pins, exactly as picking a tier always did. Double-click goes back to Eco – Full. Reload: the span you left is still there. Load a share link or preset: your span is NOT replaced — it belongs to this device, not to the piece.
- [ ] (v0.0.249, D10) Open a share link carrying more modulation connections (routing edges) than the tier in force is budgeted for (Eco 4, Low 8, Med 16, Full 32): a sentence under the genre picker says how many, and which tier's budget they exceed — no popup. Pin Full and it goes away if the count is 32 or fewer. (The "What moves each spread" lists reach the same count by hand.)
- [ ] (2026-12-18, the graph's error states) Open a share link carrying a modulation connection this version cannot honour (hand-edit a link's routing to name a source like lfo.2, or a track the piece lacks): the shared-preset note adds one sentence saying how many of the link's connections cannot work here and why, naming the unknown source. A link whose connections all arrive says nothing about them.

Tracks (Advanced)
- [ ] Order everywhere is pad, arp, melody, bass, texture, percussion.
- [ ] ONE row per track: coloured lamp + name, voice select, Level dial, Randomness dial, Edit. The Random button and the Hold toggle are GONE.
- [ ] Each row has its track's colour as a left accent bar and in its lamp.
- [ ] Clicking the lamp cycles off → auto → on and NEVER opens the editor. Turning a track off never expands or keeps open its editor.
- [ ] Close an editor with Edit, then Tab through that row: it must NOT spring open again. Pressing Edit again re-arms that behaviour.
- [ ] The Edit panel header has a small dice button (re-roll that track). (The Off/Auto/On pills that sat beside it went in the 2026-10-03 UI review — the row's lamp is the one state control.)
- [ ] While playing, each row shows a thin cost bar in the track's colour (the level and randomness values are on the dials' live pointers).

Sequencer 2.0 (Edit panel of melody / bass / arp / percussion)
- [ ] Percussion lanes render High at the TOP, Low at the bottom.
- [ ] The sounding step lights white as it plays.
- [ ] There is a fat handle at the top of each velocity band — grab it and only the loud edge moves.
- [ ] Click-drag SIDEWAYS across cells: they merge into one long tied note (a bridge shows between them). Drag back to shorten. Keyboard: T on a focused cell.
- [ ] A row of dots sits below each lane, beside the probability bars. With no groups yet, each step shows ONE empty dot; press it and that step joins group 1 — and a second, empty dot appears on every step. Press group 1's dot on any other steps, gaps allowed, to paint them in; press the dot a step already holds to take it out; press the empty dot to start the next group. Six groups is the cap (one per colour) and the empty dot stops appearing there. Keyboard: G on a focused cell paints into the selected group, or starts the next one.
- [ ] Press Help me start: a question about the feel, then one about the genre, each with "Something else" last. Answering seeds that genre's voices, names the instrument its writers start with, and starts nothing playing. "Something else" twice offers every listed genre plus a no-genre way in; pressing the button again puts the questions away.
- [ ] Every Write row that writes notes has an instrument picker beside it (MIDI file, Melody, Words, Beat — the beat one lists KITS, the note ones list tuned tracks). Choose Write → Words, point it at **Bass** and press Sing it: the bass grid fills, the bass comes on, the melody is untouched, and the line under the buttons starts "Bass sings…". The kit is not in the melody/words pickers — it has no note names to type or sing.
- [ ] Create → Write → **Words**: paste two lines of a lyric and press Sing it. One note per syllable lands on the melody grid, the stressed syllables on the beats, the pitches drawn from the chord sequence (type the chords first to hear that); a poem that scans in threes moves the metre to 6/8 and the line under the buttons says so. Every note is an ordinary pinned step — drag one and it stays where you put it.
- [ ] Words with accents: an accented letter folds to its plain one instead of being dropped, so "café" is read as cafe, not caf (its syllables are still guessed, as for any English word).
- [ ] Create → Write → **Beat**: `K H s H KH H S H` writes eight steps onto the kit — kicks on 1 and 5, hats on the odd steps and on 5 (the KH token), a QUIET snare on 3 and a hard one on 7. A line longer than a bar becomes tabs played In turn; `|` starts a new bar; letters that name no drum are reported and change nothing.
- [ ] Import a MIDI file you have to hand (Create → Write → MIDI file → Import a MIDI file, picking an instrument): its notes appear as pinned steps on that grid, longer files become tabs played In turn, and the line under the buttons says how many notes landed plus anything that could not fit (chords sharing a step, bars past eight, a different time signature).
- [ ] Under a melodic grid, press ÷2: the cells double in number, the readout names the note value (semiquavers → demi-semiquavers), and a step you draw on the fine grid sounds where you drew it. What was already written keeps its place in the bar at every size (a four-on-the-floor kick is still four on the floor at crotchets and back); steps that land together become one, and Undo brings them back. ×2 walks back up; the pair stops at crotchets and at hemi-demi-semiquavers.
- [ ] (Advanced → Music → more) Time signature → **Custom…**: the beat unit offers 2, 4, 8 and 16. Try 2/2 (16 cells at sixteenths, beat marks on beats 1 and 3), 7/16 (7 cells, marks grouped 2+2+3) and 20/16 (20 cells). Ask for 21/16 or 3/2 and the readout snaps back — five quarter-note beats is what a lane can hold.
- [ ] A long note under the dials (drag Simple's Tempo sideways) stays up long enough to read to the end, and clicking it dismisses it.
- [ ] Press **Triplets**: the readout keeps the note value and adds "triplets" (semiquavers → semiquaver triplets), the bar's cell count goes to three where two sat (8 → 12 at quavers in 4/4), the beat marks still land on the beats, and a step drawn there sounds where you drew it. ×2 / ÷2 now walk the triplet values; pressing Triplets again returns to straight time at the same value.
- [ ] Untie a tied note (T on its head), then confirm the two steps really play separately — the untie must reach the engine, not just split the boxes.
- [ ] On a melody or bass step: P, type C#5, Enter — the cell shows a small C#5 tag and that step plays exactly C#5 every bar (never re-pitched by the chords). Alt+drag the cell up/down nudges the pin by semitones; P then Enter on an empty box clears it.
- [ ] "+" adds a second sequencer (a copy). Tabs 1 / 2 appear, plus a Weight box — how likely the others are to hand over to this one at loop end.
- [ ] The long key legend has moved behind the small ⓘ next to "Step sequencer".

New dials
- [ ] (Advanced → Sound → more) Reprise lives on Advanced and still works on its own.
- [ ] (Advanced → Sound → more) Swing appears on Advanced (global, Straight → Swung). Set it high with percussion on: an audible shuffle, and in an open step grid the columns lean with it (long, short), each step drawn where it plays. In 6/8 the two dotted beats stay exactly where they were (only the eighth after each beat shifts), and a mono melody's notes still join end to end. Draw two neighbouring eighths on the bass at Swing 100%: the long one reaches the short one, and the short one stops at the next beat.
- [ ] Every tuned track's Edit panel has a Dissonance dial (0 = strict to the chord). Push melody's up and it should stray.

Everything else
- [ ] Shape 1 / Shape 2 readouts show a LIVE mini-waveform of the exact morphed shape, redrawn as you turn. Hovering a waveform mark on the tick ring shows what that shape sounds like. (The short text name stays beside it — it is what screen readers announce.)
- [ ] Hovering or Tab-focusing a compact control shows a themed tooltip (not a native title); Escape dismisses it.
- [ ] The "?" button in the site header opens a docked guided tour on the right; Next/Back walk fourteen steps, each highlighting the control it describes and switching tabs as needed. The open state survives a reload.
- [ ] Click the Tempo readout: it becomes a text box (there is no BPM field). Enter commits, Escape cancels.
- [ ] Factory presets row (12 of them) on Simple. Load one — everything changes and stays fully editable. Your own presets sit below, unchanged.
- [ ] Melody now DEFAULTS TO AUTO (it used to be off); bass is still off by default.
- [ ] Regression sweep: consent ask still appears on the first save-worthy change in a private window; save/load/delete/submit presets still work; sleep + alarm popovers unchanged; lock-screen transport keys still work; settings still persist across a reload.

## v15 delta — front scope, share links, kit editor (2026-07-25)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*

Front-page oscilloscope (above the piano roll; it keeps drawing on Advanced)
- [ ] The oscilloscope sits above the piano roll, with a legend (one key per
      track, in that track's colour) under the trace.
- [ ] Press Play: one trace per selected track, each in that track's colour,
      sharing one grid. A silent track draws nothing (not a flat line).
- [ ] Legend keys toggle: click Percussion off — its trace goes; click it back on — it
      returns. Default selection is every track that isn't switched off, so a
      track you set to Off drops out of the scope by itself.
- [ ] Click the twisty to collapse the panel; reload — it stays collapsed (and
      your legend selection survives too).
- [ ] Switch to Advanced: the scope keeps drawing. Set Processor to Eco while
      playing: the trace stops (the note beside the twisty says why). A higher
      tier restarts it.
- [ ] Scroll the panel off screen while playing: no frames are drawn while it's
      out of view (heat check — the machine should not warm up with it scrolled
      away).
- [ ] If this build ships against an older scope.js, the whole panel is absent
      rather than dead — expected, not a bug.

Save or share (the transport, on both tabs)
- [ ] Press Save or share: a panel opens with a name, Save and Copy link. Save
      says "Saved as … It is under Presets, on the Advanced tab", and it is.
      Copy link does what Share does, below, and says so in the panel.
- [ ] Save again under the same name after moving a dial: it says the new one is
      in place of the one there before, with Undo. Delete a preset: "Deleted: …",
      with Undo, and ⌘Z does the same.
- [ ] Press more in that panel: Save everything to a file, and Open a file. Save
      one, delete a preset, open the file: only the deleted one is added. On
      iPhone, check the file lands in Files and can be chosen from there.
- [ ] Two tabs: save a preset in each, then look at both lists: each has both.

Share links (Save or share, or Advanced → Presets → more)
- [ ] "Share" copies a link to the clipboard and confirms on the button. Paste it
      somewhere: it starts `https://ambi4.work/#p=` and is short — a base plus
      a diff plus the base's pinned draws (v0.0.319), around three hundred
      characters off a genre (sharelink-drive measured 296–330; 116–150 before
      the pins); only a link that falls back to the whole setup runs long.
- [ ] v29 link name: the "Link name" line under the Share row fills with three
      words (`misty-harbour-lantern`), the note names the same three words, and
      the Preset name box — if you left it empty — is filled with them too. A
      name you had TYPED is left alone. Share the same setup twice: same name.
      Change a dial and share again: a different name. Nothing above the line
      moves when the name appears.
- [ ] Open the link in a fresh window: the shared settings are live BEFORE
      anything is drawn (dials, tracks, sequencers, voice patches all match), a
      note reads "Loaded misty-harbour-lantern, this link's name. Nothing from
      it is stored on this device until you press Save (under Save or share);
      your own setup is kept as it was and comes back on your next visit,
      unless you choose another piece here" with the SAME three words the
      sender saw, and the `#p=…` has been stripped from the address bar.
      Switch to Advanced and move a dial, then reload: your own stored
      settings are back (on the tab you left), not the link's: a shared link
      is a visit, not a takeover, until you Save it (fc-37/52). Open it again
      and Save it as a preset, then reload: now the link's setup is yours.
- [ ] Open the link again and choose another piece (a genre, Next, a factory
      or saved preset, Blank slate): the note says "This piece is yours now,
      and is kept on this device", and a reload plays it. Back or ⌘Z to the
      link's piece: it is a visit again, and a reload plays the piece you chose.
- [ ] Mangle the fragment (delete or change a character) and open it: the page
      boots normally on your own settings and the note says the link was cut
      short or changed on its way, so nothing from it was loaded
      (tests/link-damage-page).
- [ ] Paste a share link into the address bar of a tab already on the site: the
      page reloads on it.
- [ ] The link never carries code — only params (per the v10 boundary). If the
      clipboard is refused, the link is printed in the note to copy by hand.
- [ ] Nor does it carry this device's bookkeeping: the last capture take, or
      voice edits parked under Edited (2026-12-18). Park an edit (edit a voice,
      pick another, leave), Share, open the link in a fresh window: the Edited
      heading in that voice picker is empty. Your own parked edit is still
      there in the sending window (tests/share-drafts-page).

Kit editor (Percussion → Edit)
- [ ] Above the dials: Common | High | Mid | Low. Common is the whole kit's
      sound and behaves exactly as the voice editor always has.
- [ ] Pick High: the same dial set appears, each dial carrying a small
      "common …" read-out beneath it (that is the ghost — knob.js draws only one
      pointer, so the common value shows as a coloured-dot read-out rather than
      a second pointer on the face).
- [ ] Move a dial on High: it takes the track accent ring and a "follow" button
      appears. Mid and Low are untouched — check by switching tabs.
- [ ] Press "follow" on that dial: the override goes and the dial returns to the
      common value. The reset in the editor's head reads "Clear High overrides" on an
      instrument tab (it clears only that instrument) and "↺ Back to factory" on
      Common.
- [ ] Overrides persist across reload and travel in presets and share links.
- [ ] The engine applies per-instrument overrides: an override on High is
      heard on the high drum and Mid and Low sound as before.

Dials
- [ ] Simple reads Tempo / Energy / Change / Volume (was Speed and
      Master volume). Each name appears ONCE, under its dial — nothing repeated
      above it.
- [ ] The same four dials, as Tempo / Complexity / Variation / Volume, are
      the first row in Advanced → Sound (no "Main dials" heading, no BPM
      field). They are views, not copies: turn one, its twin follows.
      Double-click resets on either.
- [ ] Percussion lanes still render High at the top, Low at the bottom.
- [ ] Transport is TWO rows: Play / Pause / Back / Next, then Record / Save
      as WAV / Save or share / Create / the clock icon. The Processor dial is
      level with Play and reads "Processor" ABOVE the dial with its
      status ("Auto (med) · 22 notes · 30 fps") in small secondary text BELOW
      it, and no repeated caption on the knob itself.
- [ ] Narrow the window to ~360 px: the transport wraps gracefully — the
      Processor dial may drop to a second line, but nothing overlaps or clips.

## v16 delta — presets below the dials, preset URLs, block editor (2026-07-25)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*

Presets gallery (Simple tab)
- [ ] The factory presets sit on SIMPLE now, directly BELOW the four dials —
      not on Advanced. Hovering (or Tab-focusing) a card shows a tooltip
      explaining WHY that preset is shaped the way it is.
- [ ] Advanced, where the gallery used to be: a line above "Presets"
      reading "Factory presets are on the Simple tab — show them". Click it:
      it switches to Simple and puts the focus on the first preset card.
- [ ] Load a card — everything changes and stays fully editable, exactly as
      before. Your own presets are unchanged.

Preset URLs
- [ ] Every factory preset has its own address: open `https://ambi4.work/deep-focus`
      (any card's name, lower case, hyphenated). It flashes a "Loading the …
      preset" line and lands on the generator WITH that preset applied — dials,
      tracks and voice editors all match — plus a note reading "Loaded the … preset.
      Nothing from it is stored on this device until you press Save…".
- [ ] The address bar reads `/` afterwards, not `/deep-focus`, and Back leaves
      the site rather than bouncing through the redirect.
- [ ] Reload: your own stored settings are back. A preset link is a visit, not a
      takeover, until you Save it (same rule as a `#p=` share link).
- [ ] A junk slug (e.g. `/not-a-preset`) → the normal 404 page.

Min-max dials
- [ ] The feel row of a track's Edit panel leads with its per-track
      randomness dials (v0.0.275, D8): Pan and Timing take a sideways spread —
      each note lands somewhere inside it — and Dynamics, Octave wander and
      Passing notes take a single amount or a drifting min–max range. Only
      the dials that act are there: the bass has Timing and Dynamics, no Pan.
      A dial reading Auto follows the track's Randomness; turn it to set your
      own, double-click to hand it back (it reads Auto again); the first turn
      already reads the new value, not Auto. No editor has a separate row of
      randomness knobs. An old share link from before v0.0.275 still arrives
      with its settings on these dials.
- [ ] Spread a track's Level (v0.0.319, D4): a tiny dial appears at its
      lower left, dim on the bar icon (inherited). Drag it up: Every chord,
      then Every section, drawn bright, and the walk now moves only on a new
      chord (or section). One more is Never: it stands where it is until the next
      Play, or longer if the track's Path is the same each Play. Every bar is the
      bottom; nothing below it. A tap on it goes back to dim. Collapse
      the spread and reopen it: the setting is still there. Set the track's
      "between" shape to Step (hold): a second tiny dial appears at the lower
      right (Anywhere, Random walk, Walk up, Walk down, Ping-pong, Cycle); on
      any other shape it hides. A double-click on either tiny dial never
      resets the big one. Load a factory preset: both go back to inherit.
- [ ] Change (Simple) and Variation (Advanced), dragged sideways, grow the same
      tiny dial: it sets every track's Randomness at once. A kit sound's own tab
      has it too, shared by every sound with its own value on that dial.
- [ ] A track's own drift: Edit → more. Under the rows, Path reads "A new path
      each Play". Pick The same path each Play: a number appears, and two Plays
      start its spreads in the same places. Set "between" to Rise: a Spread
      length dial appears in the same place (8 bars). On Drift it is gone.
- [ ] Arp editor: write a few steps, change Rate from 1/8 to 1/16. The steps
      stay on the same beats. `tests/spread-controls-drive.mjs`.
- [ ] What moves each spread (27.0 beta): spread the pad's Level, then Edit →
      more. A row "Level" reads "Its own drift". Pick Complexity (Energy): from
      the next bar the Level's live pointer sits where Complexity stands, and
      turning Complexity moves it. Pick LFO 1: an LFO 1 length dial appears under
      the rows; Macro 1 likewise. Pick Its own drift: back to wandering. With the
      pad following Bass · Level, spread the bass's Level and open its list: Pad ·
      Level is greyed, "would go round in a loop". Patch a dial to one on a track
      of your own and remove that track: the line under the dials names what it
      was moving, and undo brings both back. Advanced → Sound → more shows the
      same list once Complexity, Reprise, Tempo, Volume, Swing or Reverb tail is
      spread, and nothing before. `tests/patching-drive.mjs` walks all of it.
- [ ] A dial that cannot take a range (Simple's Tempo, Drive, a block's
      intensity, a few chance dials) refuses a sideways drag and says why in
      the line under the dials; every other dial — Advanced's Tempo,
      Complexity, Reprise, Volume, Swing and the Processor among them —
      spreads into a range. (A plain click does nothing on any dial.)

The version
- [ ] The top of the screen reads "Ambi4" and the number, with a Beta label
      beside it while this is a beta; the footer repeats it, with the build
      date, commit and (on mcdev) "dev" under it. See `docs/deploying.md`.

Unreleased features hidden until launch
- [ ] Sequencer panels show no `>_` JS-editor icon. Nothing anywhere is greyed with a "coming soon" caption.

Block editor (sequencer panels) (not in this build: blocks.js is not in the repo)
- [ ] Melody / Bass / Arp / Percussion Edit panels: one small button to the
      right of the sequencer's title — the blocks icon.
- [ ] Click the blocks icon: the step grid is replaced by the block canvas
      (palette on the left, one row per lane). Percussion shows High at the TOP,
      as everywhere else.
- [ ] Place a Rest on beat 1, then click the icon again to go back to the grid:
      step 1 is now off. The two editors are two views of one pattern — whichever
      you use, the sound follows.
- [ ] Keyboard: Tab into the palette, arrows to choose a block, Tab into the
      canvas, arrows to move, Enter/Space to place, Delete to clear.
- [ ] If this build ships without blocks.js the icon is absent rather than dead
      — expected, not a bug.

## v12 delta — UI round (2026-07-25)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*
- [ ] Double-click ANY knob resets it to its declared default — a voice-editor knob resets to that VOICE's own factory value (not just whatever value it happened to load with, e.g. from a saved preset); a track's Level knob resets to 80% and its Randomness knob to the range 35–65 %.
- [ ] Voice editor Octave runs from -2 to +2 in whole stops, and End then Play is heard two octaves up. Resonance turns on a log curve: straight up is about 1.4, the whistling end is the last quarter.
- [ ] Track rows: the track name is now a lamp button — click it (or Tab to it + Enter/Space) to cycle Off -> Auto -> On; the dot goes dark/grey/lit to match. (The Off/Auto/On pills in the editor head were removed in the 2026-10-03 UI review; the lamp is the one state control.)
- [ ] Pick ABAB (or Journey) in Structure: its blocks show bar by bar under it; turn one block's intensity dial and Structure flips to Custom with the same blocks and the music carries on from the same bar. Waves / Drone / Build say they are curves, not blocks.
- [ ] Structure block labels in the custom builder now read "Section A", "Section B" etc, not a bare letter.
- [ ] Voice editor Shape 1 / Shape 2 dials show sine/triangle/saw/square waveform icons at the four marks, and the readout shows the icon(s) too (one icon on a canonical shape, two either side of "~" mid-morph).
- [ ] Simple tab is four dials: Tempo, Energy, Change, Volume. Turning Change sets ALL SIX tracks' randomness at once; if tracks disagree (e.g. you'd tweaked one individually) the dial shows their average and a sideways drag makes a drifting min-max range (per-track randomness supports that; Tempo and Energy don't — the engine only takes a single number for those). Interlinks still work: dragging Tempo moves Advanced's Tempo dial and vice versa; dragging Energy moves Advanced's Complexity and leaves structure/arp/track-states as they are (v0.0.316).

## v18 delta — design polish: alignment, colour, scope, honesty (2026-07-25)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*

Panel rule (applies everywhere — report ANY breach as a bug)
- [ ] Nothing moves or resizes when text changes. Press Play and watch the
      transport: the key reads Play → Finish → Stop without changing
      width, and the Processor dial beside it never jumps to a second line.
- [ ] Start recording: "Recording 0:07" appears in the status line without
      shifting the transport status beside it, and stops without shifting it
      back. Same for the sleep/alarm countdown badges on their icons.
- [ ] The Processor status ("Auto (med) · 22 notes · 30 fps") is now its own
      full-width line at the foot of the transport panel, right-aligned. Change
      the tier while playing: the text changes length; nothing above it moves.
- [ ] Track rows keep their height when Play starts (the cost meter's space is
      reserved whether or not it is drawn).

Alignment
- [ ] TRANSPORT and PROCESSOR are titles on ONE line at the top of the transport
      panel — same size, same baseline.
- [ ] Every dial in a row lines up: the four Simple dials, the same four at the
      top of Advanced → Sound, the Level/Randomness pair in a track row, and every row
      of dials inside a voice editor. Faces on one baseline, names under them on
      one baseline, read-outs under those on one baseline.
- [ ] The Change dial's marks (Never · Now and then · Often) read on the
      caption line UNDER the dial — not above the face.
- [ ] Turn a voice-editor dial into a range (drag it
      sideways) so it reads e.g. "2.0 kHz–8.0 kHz": the long read-out does
      not wrap, and the dials either side of it do not move.
- [ ] On the kit tabs (Percussion → Edit → High), an overridden dial takes a
      coloured ring WITHOUT shifting down relative to its neighbours.
- [ ] Open a voice editor: Cutoff, Reverb, Delay and Randomness read ONE
      value ("1900 Hz"), never "1900 Hz – 1900 Hz" (open question 38). Click
      Cutoff's number, type 220, Enter: it reads 220 Hz, one value, not a
      220–1900 sweep (open question 40). Drag it sideways and both ends show.
- [ ] Focus Tempo (Simple, then Advanced) and press ArrowUp once: the readout
      moves one bpm at once; Page Up ten; one wheel notch one (open question 42).
      page-boot asserts the same at the ENGINE for both dials.
- [ ] Pick a genre that draws a tempo other than 60, turn Tempo, then
      Backspace (or double-click): it goes back to the genre's bpm, not 60,
      and the line under the dials says "Tempo back to the genre's N bpm".
      Same for Swing and Reverb tail; on Blank it is the app default
      (open question 39).

Track colour on dials
- [ ] Every dial belonging to a track wears that track's colour on its ring —
      the Level/Randomness dials in the row, and every dial inside that track's
      editor. Open two editors in turn: the ring colour follows the track.
- [ ] The four main dials and the Processor dial keep the brass ring (they
      belong to no track). Dial pointers stay brass everywhere — only the ring
      is tinted, so the pointer keeps its contrast on the dark face.

Oscilloscope
- [ ] It sits between the transport panel and the piano roll, full width (same
      width as the piano roll), with NO title — just a twisty at the top right.
- [ ] Switch to Advanced: the scope and the piano roll stay put. Only the
      controls below the tabs change. Both keep drawing.
- [ ] Click the twisty: the body collapses and the word "Oscilloscope" appears
      beside it. Reload — it is still collapsed. Click again to reopen.
- [ ] The legend is right-aligned under the trace, one key per track in that
      track's colour. Single-click a key: that trace toggles off/on.
      Alt-click (Option-click) a key, or press and hold it half a second (touch
      too): it solos (every other trace off); the click that ends a hold does
      not also toggle it. Double-click still solos. Solo the soloed key again:
      the previous selection comes back. Hover a key: the tip says all of this.
- [ ] Your legend selection survives a reload.
- [ ] The old chip row above the legend is gone.

Factory, edited and user (v0.0.206)
- [ ] Pick Synthwave fresh: no track picker shows "· edited", no ↺ Factory on any row, none beside the genre.
- [ ] Each picker reads in headings: Edited (only when something is), User (saved voices), Stock.
- [ ] Move any dial: the picker reads "<voice> · edited" under Edited, the row shows ↺ Factory, the genre reads "Synthwave · edited" with ↺ Back to factory beside it.
- [ ] ↺ Factory on the row puts that voice back at once (two changes or fewer); with three or more it asks, counts them, and "Show them" lists each.
- [ ] On a User voice (one you saved), edit a dial: the row's button reads ↺ Last save and the editor's head ↺ Back to last save, and both put back your save, not the genre's sound.
- [ ] Pick another genre, or pick the same voice under Stock: the leave-guard asks first (below); Move on plays the factory sound, and your edit waits under Edited — pick it to hear it again.
- [ ] ↺ Back to factory beside the genre: the same genre, same seed, every voice and rule as shipped.

The leave-guard (TODO "Factory, edited and your own", step 2)
- [ ] With nothing edited, picking another voice, closing the editor, Next and a genre pick all happen at once — no dialog.
- [ ] Edit a stock voice, then pick another voice on that track: one small dialog titled "<Track>: <voice> · edited" offers Save as…, Reset to default, Move on and Keep editing — no Save changes, no Revert.
- [ ] Keep editing (and Esc) closes it: the picker goes back to the edited voice and the edit keeps sounding.
- [ ] Closing the editor on an edited voice asks the same; Reset to default puts the factory sound back and the editor closes.
- [ ] Save as… opens a name box in the dialog; Save adds the voice under User and the pick goes ahead — nothing extra is parked under Edited.
- [ ] Edit a User voice: the dialog offers Save changes (overwrites it), Save as…, and Revert to last save (when the save differs from stock) — never Reset to default.
- [ ] Revert to last save or Reset to default with three or more changes asks with the Back-to-factory confirmation, worded Revert / Reset.
- [ ] Move on goes ahead and parks the edit under Edited.
- [ ] Edit two tracks and press Next: ONE dialog lists both, a row each; answering every row (or Move on) goes ahead.
- [ ] Booting, opening a share link and loading a factory preset never ask.
New… (Factory, edited and your own, step 3)
- [ ] Every track's voice picker ends with New…. Choosing it leaves the picker on what plays and opens a small dialog titled "New — <track>" with four doors: Instrument, Synth, Noise, Sample.
- [ ] Sample is greyed and says you cannot play your own recordings here yet, naming Match a sample. On the melody, Noise is greyed ("Noise plays on the Texture track"); on the kit, Synth is greyed.
- [ ] Instrument lists the track's voices under headings by kind (Keys, Wind, Plucked, Mallets and bells…); picking one plays it exactly as picking it in the picker does.
- [ ] Synth on the melody: Subtractive, FM, Additive, Modal — Modal greyed and naming the tracks it plays on. Subtractive plays a plain bright sawtooth; the picker reads "New subtractive · edited" under Edited, the editor opens on its dials, and ↺ Factory brings Pluck back.
- [ ] Noise on the texture: White, Pink, Brown, then Grains, Wash and Grain cloud. Brown is a low rumble, White a flat hiss, Pink between.
- [ ] Esc or Close shuts the dialog; ‹ Back returns to the four doors.

Factory presets: edited and back (ui-review 2026-10-03 fix 1)
- [ ] Load any factory preset card on Simple: the genre picker reads "<preset> (preset)", the card has a border, and nothing says "· edited" — no ↺ Factory on any row either (a preset's own voices are its factory).
- [ ] Turn one track's Level: the picker reads "<preset> (preset) · edited", the card's name says "· edited ↺", and ↺ Back to factory shows beside the picker.
- [ ] (v0.0.316) Press the edited card itself: it is the way back too — the preset as it ships, through the same confirmation (it asks when more than two things changed). Pressing a card that is not edited just loads it.
- [ ] Change two more things (another Level, the Tempo): ↺ Back to factory asks first, says "This undoes 3 changes", and "Show them" lists each by name ("Pad · Level: 0.72 → 0.4").
- [ ] Confirm: every dial, track and voice is the preset as shipped, and the marks are gone. Two changes or fewer go back without asking.
- [ ] Open the preset's own address (/deep-focus), change a Level: the same mark and button.
- [ ] Advanced → Presets → the provenance line names the preset ("Built on our Deep Focus preset, with N settings changed by you"), not a blank slate.

Voice selector honesty (Advanced → track rows)
- [ ] With everything at defaults, each row's voice select reads the voice you
      chose, as before.
- [ ] Open a voice editor and move any dial: the row's select now reads
      "<voice> · edited" (since v0.0.205; it read "Custom (…)" before) and
      its tooltip names the synthesis class (Subtractive / FM / Noise / Physical / Hybrid). Press "↺ Back to factory"
      in the editor: it goes back to the voice name.
- [ ] Choosing a voice from the list still works and is still what gets saved:
      reload after a Custom reading and your chosen voice is intact.
- [ ] While playing with randomness up, a track whose voice wanders shows the
      voice you are HEARING in the select. Stop and reload: your own choice is
      back.

Percussion Pitch + Noise (Percussion → Edit)
- [ ] The Source section has a Pitch dial (±24 semitones, reads e.g. "+7 st")
      where the Octave switch used to be, and a new Noise dial (0–100%).
- [ ] Turn Pitch up: the kit's tuned parts rise in pitch. Turn Noise down: the
      hats/clicks recede and the drum body dominates.
- [ ] Acoustic kit: Noise opens at 50%, the real drum. At 0% only the pitched
      skin is left; at 100% the kick and snare are noise with no pitch. The
      loudness hardly changes from 50% up.
- [ ] Acoustic kit: the snare is low, full and short, with no metal in it, on
      headphones and on a phone's own speaker.
- [ ] Double bass: no click at the front of a pluck with Attack as it opens.
      Finger at 100% is a dark scrape and thud, not a hiss; at 0% it is gone.
- [ ] Every kit has a Noise type: White, Pink, Brown. Hats and snares get
      darker, at about the same loudness.
- [ ] Both are per-instrument-overridable on the High/Mid/Low tabs like every
      other dial.
- [ ] If this build ships against an engine that does not know the fields, the
      old Octave switch is still there instead — expected, not a bug.

## v19/v20/v21 delta — sculpting dials, mono/glide, reverb tail (2026-07-25)

Voice editors are dials again (regression fix — check this first)
- [ ] Open ANY track's Edit panel: its Source/Filter/Envelope/Sends controls are
      knobs, not the plain sliders-and-dropdowns fallback. The last build lost a
      binding inside the knob builder, and because that builder is wrapped in a
      try/catch the page quietly served the fallback editor instead. Sliders
      anywhere in a voice editor now mean the same fault has returned.

Sculpting surface (Advanced → Texture)
- [ ] Texture's voice list now offers "Coloured noise", "Grain cloud" and
      "Call" alongside the old four; Melody's offers "Call".
- [ ] Pick Coloured noise and press Edit. The Source row holds only Octave (this
      voice has no oscillator to shape), and below it are three new labelled
      rows: Spectral (Tilt, Band, Width), Motion (Sweep, Depth, Gust, Gust rate,
      Swell) and Bursts (Density, Sharpness).
- [ ] Every one of those dials has a tooltip on hover AND on keyboard focus, and
      its read-out carries the unit it is in: Hz for Band, octaves for Width,
      Hz for the two rates, % for the rest.
- [ ] Play. Tilt left is a brown rumble, right is white hiss. Band moves the
      pitch you hear in the bed; Width opens it from a whistle to open weather.
- [ ] Sweep at 0 holds the band still whatever Depth says. Turn Sweep to ~0.1 Hz
      and Depth up: the band walks up and down over a few seconds.
- [ ] Gust up: the bed breathes in and out, and never gets LOUDER than it was at
      Gust 0 (gusts only duck).
- [ ] Grain cloud: Density from nothing to a downpour, Sharpness from soft damp
      drops to a dry bright crackle.
- [ ] Call (Texture or Melody): Sweep sets how far each call slides in semitones
      (negative falls, positive rises), the two Formants place its vowel, and
      Cadence/Irregular set how many calls a bar and how evenly spaced.
- [ ] Drag any of these dials sideways to split it into a min–max range: the value
      drifts between the two ends as it plays. None of them OPENS as a range —
      only Cutoff and the two Sends do that.
- [ ] Double-click any of them: back to that voice's own factory value.

Mono + Glide (Advanced → any tuned track → Edit)
- [ ] Every tuned track's editor (not Percussion) has a Poly | Mono pair and a
      Glide dial; the editor head carries no state lamp. Melody and Bass ship
      Mono ON.
- [ ] Melody, Mono on, Glide up: the line slurs from note to note instead of
      re-striking each one. Glide at Off: clean steps.
- [ ] Mono off on Melody with Randomness up: overlapping notes are audible again
      (a wash rather than a line).
- [ ] Both survive a reload, and both travel in a saved preset.
- [ ] (2026-12-18) The Texture's editor also has a Drifts | Continuous pair. Far
      Rain opens on Continuous: its rain never stops, at Energy 0 as at 22 %, and
      is quieter at 0. Switch it to Drifts at Energy 0: the rain comes and goes.
      Load another preset after Far Rain: its texture is back on Drifts.

Reverb tail (Advanced) — only if this build's engine ships it
- [ ] (Advanced → Sound → more) A "Reverb tail" dial appears beside Swing, reading in seconds (Room →
      Cathedral). Turn it up while playing: the tail lengthens within a second
      or two, without a click or a gap.
- [ ] Set it long, then set Processor to Eco: the tail shortens (the tier caps
      it). Set Processor back to Full: your full length comes back, all the
      way to 6 s — the dial never moved, because the cap is applied on the way
      to the engine only. Med caps it at 4 s, Low at 2 s, Eco at 1 s, and the
      dial's hint says so.
- [ ] If this build's engine has no reverb-tail hook, the dial is simply absent.
      Same for the Fold dial (oscillator voices) and the per-track Drift rate
      dial — absent until the engine accepts them. Not a bug.

Kit ghost pointers (Advanced → Percussion → Edit → High)
- [ ] Each dial shows a second, muted pointer where the Common tab has that
      value — a thin arc instead when Common holds a min–max range.
- [ ] Move a dial: it takes the track colour ring and a "follow" link appears.
      Click "follow": the override goes and the dial returns to the ghost.
- [ ] On an older knob build the ghost shows as "common 2.0 kHz" text under the
      dial instead. Either is correct; a dial with NEITHER is a bug.

Guided tour
- [ ] Open the "?" tour: it now has steps for the sculpting voices, for the
      oscilloscope legend (click to toggle a trace, Alt-click or press-and-hold to solo), for
      the preset gallery under the Simple dials, and a last step explaining that
      nothing here is AI or a recording — every note is worked out in the tab.

## v21 delta — kit lanes, per-track feel, note length (2026-07-25)

Everything in this section is engine-gated: if this build ships against an
engine that does not take the param, the control is simply absent. Absent is
correct; present-but-does-nothing is the bug.

Kit lanes (Advanced → Percussion → Edit)
- [ ] The lanes still read High at the TOP, Low at the bottom, and each lane
      now has a header: a grip, its name, a Low/Mid/High picker, ▲/▼ and (user
      lanes only) ×.
- [ ] "Add lane" above the grid: a new lane appears under Mid called "Lane 4",
      already carrying a COPY of Mid's pattern rather than an empty row.
- [ ] Click its name: it becomes a text box. Type "Rim", press Enter — the lane,
      the kit editor tab below and the block editor all read Rim. Escape
      cancels instead.
- [ ] Its Low/Mid/High picker sets which of the kit's sounds it strikes. On the
      three built-in lanes that picker is fixed (a built-in lane IS its sound) —
      rename or move them instead.
- [ ] ▲/▼ move a lane; so does Alt+↑/↓ with the name focused, and so does
      dragging the grip and releasing over another lane. The three built-ins
      have no × — they cannot be removed. Removing a user lane takes its pattern
      with it.
- [ ] Each lane's velocity bars are a different shade of the percussion colour,
      strongest at the top — one instrument, its lanes told apart by shade.
- [ ] Kit editor tabs (below the grid) follow the lanes: Common | High | Mid |
      Rim | Low, and an override you set on Rim survives a reload and travels in
      a preset. Remove Rim and the editor drops back to Common.
- [ ] Eight lanes is the ceiling — "Add lane" greys out at eight.

Per-track feel (Advanced → any track → Edit)
- [ ] Melody / Bass / Arp / Percussion have a Swing dial in their edit panel;
      Pad / Arp / Melody / Bass / Texture have a Density dial. Percussion has no
      Density (it is a tuned-track control) and Pad no Swing. Texture has one, and it moves only steps you write on its
      own grid.
- [ ] Both open at the left detent reading "Auto": Swing follows the global
      Swing dial, Density lets Complexity decide. Turn one and only THAT track
      changes — set the global Swing high and one track's Swing low, and that
      track alone stays straight.
- [ ] Double-click either: back to Auto.

Per-step note length (Melody / Bass / Arp → Edit → step grid)
- [ ] Drag vertically in the LOWER half of a step: the bar narrows and widens
      across the step — that is the note's length. The upper half still shapes
      the velocity band, and the fat handle at the band top is unchanged.
- [ ] Keyboard: − and = (or +) on a focused step shorten and lengthen it; the
      screen reader announcement includes "length".
- [ ] Past a full step the note runs into the next one and a small › appears at
      the step's right edge. Playing: a long note audibly slurs into its
      neighbour on Melody (which ships Mono), a short one sounds clipped.
- [ ] Percussion has no length axis — a kit hit has no length to shape.

Detune (any voice editor → Source)
- [ ] Detune is now ±50 cents with a centre detent: turning left detunes flat,
      right sharp, and the middle reads "In tune" and is findable by feel. (The
      v12 delta's "stays 0–50, unipolar" line is superseded — the engine has
      accepted negative cents since v18.)

## Iteration 4 delta — three more modes, chord length, pad breath

Everything below is engine-gated, same discipline as the v21 delta above: if
this build ships against an engine that has not landed the param yet, the
control is simply absent — check the boot gate's "iteration 4 probe-gated
surfaces" block passed before assuming a missing control is a bug here.

Scale (Advanced → Scale select)
- [ ] Ionian (Major), Mixolydian and Phrygian are selectable alongside the
      original six. Each audibly plays a normal 7-note scale, not a silent or
      broken one.

Chord length (Advanced → Music → more, near Structure)
- [ ] A "Chord length" select sits directly under Structure: Auto / 1 / 2 / 4 /
      8 bars.
- [ ] A preset or link carrying a chord length of 4 to 8 beats shows it in the
      select ("5 beats (from a preset or link)"), never a bar setting it is
      not playing; picking a listed length takes that option away again.
- [ ] Auto behaves as today (the hook picks its own pass length). Setting 1
      bar audibly changes chord every bar; 8 bars holds one chord for a long
      stretch. Changing it while playing takes effect without a glitch.

Pad breath (Advanced → Pad → Edit)
- [ ] A "Breath" knob (0–1) sits in the pad's own editor — nowhere else.
      Tooltip/hover text: "How much the pad swells with each bar."
- [ ] At 0 the pad's bar-to-bar swell is much shallower than the current
      default sound; turned up it swells more obviously in time with the bar.
- [ ] Persists in a saved preset and across a reload like every other pad
      setting.

Live readouts (Advanced → any pulsed/tuned track's row, playing)
- [ ] If this engine build reports resolved swing/density (Live readouts
      already show `level`/`random` next to each track), the same small text
      now also shows the track's actual sounding `swing`/`density` value —
      only on tracks where that field applies (swing on Melody/Bass/Arp/
      Percussion, density on the tuned tracks), and only once the engine
      actually reports it. Absence here on an engine that doesn't report it
      yet is correct.

## v26 delta — OSC 2 linkage, packed dial rows, bare scope, fullscreen

Osc 2 and Mix (Advanced → any track with a second oscillator → Edit)
- [ ] Hovering the "Osc 2" switch reads "Adds a second oscillator; Mix
      balances the two."
- [ ] Switching Osc 2 OFF takes the Mix dial away with it (Mix is the balance
      between the two oscillators — with one source it did nothing, which read
      as a broken control).
- [ ] Switching Osc 2 back ON brings Mix back at the value it had before, not
      at a default. Save a preset with Osc 2 off, reload, switch it on: the
      balance you set is still there.
- [ ] The same on a voice that ships with Osc 2 already off — the editor opens
      with no Mix dial at all, and grows one the moment you switch Osc 2 on.

Dials pack horizontally (Advanced)
- [ ] Tempo, Complexity, Variation and Volume are the first row in Advanced →
      Sound; Reprise, Swing, Reverb tail and Polish (Glue, Drive, Tone) sit behind its closed "more"
      at the default Rules show level — not seven controls on seven lines. Narrow the window: they re-wrap into two or
      three rows, still with their faces on a shared baseline and their names
      and read-outs below the faces.
- [ ] Swing and Reverb tail are absent on an engine that doesn't take them,
      and the row simply gets shorter — no gap where they would have been.
- [ ] Percussion → Edit: Drift rate and Swing sit side by side on ONE row.
      This was the named offender — they used to be on separate lines.
- [ ] Melody → Edit: Dissonance, Drift rate, Swing and Density are all on one
      aligned row. Pad → Edit: Dissonance, Drift rate and Breath likewise.

Oscilloscope chrome
- [ ] The oscilloscope has no faceplate/panel around it any more — it is a
      bare display with one hairline edge, the same look as the piano roll
      below it.
- [ ] The track legend and the twisty sit ON the display's top edge, over the
      trace, not in a strip above or below it. The traces are still readable
      underneath (there is a soft fade behind the chrome).
- [ ] Collapsing it still shows the word "Oscilloscope" beside the twisty, and
      the legend goes away with the display. Re-expanding restores both.

Fullscreen (both displays)
- [ ] A small ⛶ sits on the oscilloscope and on the piano roll. Pressing
      either takes that display fullscreen on its own.
- [ ] In fullscreen, a "+ piano roll" (or "+ oscilloscope") control stacks the
      other one below it, both filling half the height. Both keep drawing, and
      both look sharp rather than upscaled — they resize to the new size and
      screen density.
- [ ] Esc, the browser's own exit affordance and the "Exit (Esc)" button all
      restore the page with both displays back where they were, still running.
- [ ] Pressing ⛶ again while fullscreen exits it.

Oscilloscope options (in the overlay, while playing)
- [ ] A "Spread" toggle appears once the trace is live. On, each track gets its
      own flat line to wobble on, stacked up the display; off, they share one.
      The setting survives a reload.
- [ ] A white "Total" toggle is in the overlay and draws the master mix when
      on. It is OFF by default. Its absence would be a bug.
- [ ] Neither toggle shows on a build whose scope module has no `setSpread` /
      `setTotalVisible`, for the same reason.

## v26 delta — genre transport (picker, favourites, Pause, Next)
*(Superseded in parts by later sections; the items below are corrected to today's app, 2026-11-06.)*

Fresh load opens on a genre (private window, or clear this site's data first)
- [ ] Open `/` with nothing stored: the genre picker under the Play button
      already names a genre, and the tempo/scale/tracks are that genre's, not
      the old defaults. Close the window and open a fresh one two or three
      times — a different piece each time. (The opening draw is from the public
      genres only: Synthwave or Techno Tools.)
- [ ] A reload of a session where you HAVE changed something restores your own
      setup instead — the opening draw only ever runs when there is nothing
      stored, no share link and no preset route.

The genre picker (directly under Play/Finish)
- [ ] The picker's groups are No genre, Stock (2), User, Favourite moods and
      More — no action entries among the genres. Keyboard only: tab to it, open with the keyboard,
      arrow through it, choose with Enter.
- [ ] Choosing a genre while STOPPED loads its setup — tempo, scale, metre,
      structure, which tracks play, the kit. Press Play: it sounds like that
      genre.
- [ ] Choosing a genre while PLAYING switches on a bar line rather than
      cutting a bar off.
- [ ] The same genre chosen twice is a different piece both times (different
      tempo/chord loop within the genre's own rules) — genres are rules, not
      presets.
- [ ] Your master Volume does NOT jump when you change genre. Everything else
      is allowed to.
- [ ] "Surprise me" never lands on the genre already playing.
- [ ] "Surprise me" draws from EVERY genre, the ten not yet on the list
      included (2026-10-09); a drawn unlisted genre shows in the picker while
      it plays and leaves the list once another is picked. With "hide the
      rest" on and favourites set, it draws only from your favourites. A genre you hid yourself is never drawn.
- [ ] "No genre" clears the tag and leaves the music alone (the params are
      still whatever the genre compiled — clearing the tag is not an undo).
- [ ] Loading a factory preset clears the genre back to "No genre", and the
      preset card's tooltip says so. Presets are fixed snapshots.
- [ ] Reload: the genre you chose is still named in the picker.

Favourites
- [ ] The ☆ beside the genre picker opens a checkbox list of the genres,
      grouped by mood, without changing the genre
      playing. Once any genre is a favourite the button reads ★.
- [ ] Tick the one mood (Drive): its group appears in the picker under
      "Favourite moods", showing how many favourites it holds. Choosing it plays
      a random favourite from that mood. (Two moods at once needs more public
      genres.)
- [ ] "Hide the rest of the genres from the list" prunes the main list to your
      favourites (the genre currently playing stays listed either way, or the
      picker could not show its own value). Surprise me never gets pruned.
- [ ] With the hide toggle on, a fresh load opens on one of your favourites.
- [ ] Esc closes the editor and focus returns to the ☆; clicking outside
      closes it too. Favourites survive a reload (consent granted).

Pause
- [ ] Play, then Pause: the sound stops immediately and the button reads
      Resume. the main key still reads Finish, because the piece has not
      ended (while paused, Finish stops it at once).
- [ ] Resume: the piece continues from where it was — the same bar, the same
      chord loop, not a fresh build. (On an engine without a real pause the
      button says so in its tooltip and Resume starts it building again; that
      is the fallback, not the shipped behaviour.)
- [ ] Pause, then leave the tab for a minute and come back: it is still
      paused, not quietly resumed.
- [ ] Pause then Finish: stopped at once, and the button reads Pause again.
- [ ] On an iPhone, by its own speaker, at Full and at Low: play for five minutes
  and swipe between apps often. No crackles or skips. The ⓘ beside Processor says
  **ran out 0 times**. Then the same with `?sound=direct` in the address, which is
  the old way, to compare. A crackle while it says 0 is in the phone's own audio
  process, and worth reporting.
- [ ] On an iPhone: turn a dial (heard within half a second), then play a key
  (heard at once, after a short fade), then Stop and Play.
- [ ] On an iPhone with the screen locked: Pause on the lock screen stops the
      sound without a crackle and the page then says Resume; Play brings it back.
- [ ] On an iPhone, pause from the Dynamic Island, from Control Center and from
      the lock screen, each after a few seconds and after five minutes in another
      app. Come back each way: Play in the same place, Resume on the page, Stop
      then Play on the page. One press on the page always gives sound within about
      a second, from the bar it was paused in (Stop then Play, from the top). Play
      in the Island may do nothing after a long pause; the page then still says
      Paused. The ⓘ beside Processor counts the **Fresh starts**.
- [ ] Headphone/lock-screen pause key holds the piece as the button does. A
      second press on a piece already held does nothing — it never stops it
      or throws the position away (v0.0.285) — and the play key resumes it.

Next (fast-forward)
- [ ] With a genre set, Next skips to a completely different setup inside that
      genre — different tempo/chords/kit, same genre in the picker.
- [ ] With no genre, Next re-rolls the material of the current setup: the
      dials do not move, but the music changes within a bar or two.
- [ ] Next while playing does not click, drop out or restart the piece from
      silence.

Automated: the page-boot gate additions
- [ ] `npm run build && node tests/page-boot.mjs` asserts the picker holds
      every genre FILE plus Surprise me, with the ☆ beside it (a glob that
      resolved to nothing, or a new genre file the page never picked up, fails
      here); that a fresh boot opened on a genre whose compiled params are
      inside that genre's own declared ranges and are not the engine defaults;
      that picking a genre lands inside its declared bpm/scale; that a factory
      preset clears the tag; that favouriting adds a mood group and the hide
      toggle prunes the list; and that the Pause button's own explanation
      matches whether this engine build actually ships `pause()`.

## v0.0.172–187 delta — the synthesis programme (2026-09-25)

The ruling and the sequence are in `docs/synthesis-programme.md`. Every item
below was gated in Node (page-boot, voices-smoke, genre-smoke, the new
patch-words, sound-finder and registry suites); the browser drives for each are
written and parked in `tests/pending/` until the Mac bridge key is restored
(open question 13). Nothing here changes a stock voice's sound at its defaults —
the maths says bit-identical, and your ear is the check the maths cannot be.

Every dial says what you will hear (v0.0.172)
- [ ] Advanced → any track's Edit: hover or keyboard-focus ANY dial. A tooltip
      says what changes when you turn it, in plain words (Cutoff: "How much of
      the top end gets through…"). No dial anywhere is a bare label.
- [ ] The chip beside the track name in the editor header names the engine
      (Subtractive, FM, Additive, Modal, Noise, Hybrid) and a sentence under
      the header says what that engine does. The picker's "· edited" tooltip
      uses the same word.

What makes this sound (v0.0.173)
- [ ] Under the dials of every editor a line describes the sound from its own
      patch: "Two saws 6 cents apart. Low-pass at 3520 Hz, ringing…". Move a
      dial: the number in the line changes to what the dial reads, and only
      that number. Open a spread on a dial: the line prints both ends.

The three engine sections (v0.0.175–177)
- [ ] Melody → Bell, Keys; Texture → Sparkle; Arp → Crystal: the editor
      has an FM row (Ratio, Depth, Bite). Pluck, Warm and every other voice has
      none. At the defaults the voice sounds exactly as before; Depth to 0 is a
      bare sine, Ratio between whole numbers rings like a bell.
- [ ] Pad → Glass: an Additive row with P1–P5 and Stretch, never a P6.
      A bar to zero removes that partial
      without a click; Stretch to the right goes bell-like.
- [ ] Texture → Chimes; Arp → Marimba: a Modal row (Material, Hardness,
      Damping). Material steps metal → wood → glass → bell and the same note
      rings with a different object's overtones; Hardness up sharpens the
      click and brightens; Damping up chokes the ring.
- [ ] A patch saved before these rows existed sounds the same after: the
      defaults are the literals the voices always used.

The Rules panel holds the whole essence (v0.0.178–179)
- [ ] Open Rules, change Tempo and press outside the panel: it closes and the
      piece is re-drawn at the new tempo. Undo brings the old one back. Open it,
      change nothing and close it: nothing is re-drawn.
- [ ] While it plays, open Rules and change Tempo, a chord and a voice: each is
      heard within a bar or so, with the panel still open and nothing you are
      typing in losing its place. Undo steps back through them.
- [ ] Done is in view at the panel's foot wherever you scroll, and closes it.
- [ ] In a private window open `/#genre=blues`: the picker reads 12-Bar Blues.
- [ ] In a private window open `/#new-genre=Test`: Rules is open on a blank genre,
      its name box says Test, and answering the cookie question leaves it open.
- [ ] Give a track two voices, set both weights to 0 and close the panel: a
      line under the dials says why it was not applied, and Rules opens on the
      same two voices.
- [ ] Pick Synthwave, open Rules: it now leads with Tempo and Swing as spread
      dials (drag sideways to widen the draw span; click the readout and type
      "84-104"), then Time signatures, Modes and Chord changes as weighted
      rows (value, weight, ×, +), then Shape (structures), Colour, Dissonance,
      Density, Hall, and the Line-up (each track's Off/Auto/On, its voices,
      and its dials side by side).
- [ ] In the Line-up press + voice on the pad and pick a second voice: each
      voice shows a weight and its odds, which add up to 100%. Set the first
      to 3: the odds read 75% and 25%. Press Next a few times: about
      one piece in four opens on the second voice. Set "drawn each section":
      the pad may change voice at a new section. Remove one: the
      weight goes and the menu reads "always this one". Set "others now and
      then" and the pad may slip to a voice you did not list.
- [ ] Set Tempo to 200–200: the piece is at 200 bpm, the button reads
      "Rules · edited", nothing else about the piece changed (same dice).
      Back to the genre's rules: the genre's own tempo returns.
- [ ] Set a metre row to 3/4: the piece is in 3/4. Empty the Modes
      rows: the engine's default mode (the section stopped ruling).
- [ ] In the Line-up set the pad to Off: the pad stops. Tracks you
      did not rule keep your own voice and level as before.
- [ ] Share with a re-ruling in place, then paste the link into an older
      build if you have one: it plays with only the chord rules (the link is
      stamped at least 2). Without a re-ruling the stamp is whatever else the
      setup needs (1 when nothing newer is in play) and an older build that
      knows that stamp reads it in full.

A genre of your own (v0.0.180–181)
- [ ] With rules edited, type a name in the Rules panel's save row and Save genre:
      it appears in the picker under "User", selected; the
      Rules button reads plain again (the rules are baked in); the piece
      playing did not change.
- [ ] Rules shows its name in the name box. Change a rule and Save genre: the change
      is saved into it, with no second entry in the picker. Another name makes one.
- [ ] On a first visit, before answering the question about remembering things: Save
      genre brings it in under the button. Save on this device keeps the genre.
- [ ] Next draws a fresh piece from it — with your ruled pad still Off, your
      ruled tempo still 200. Favourite it: it joins the mood groups.
- [ ] Reload (consent granted): it is still in the picker and still draws.
      Forget this genre removes it and returns you to the genre it came from;
      what is playing keeps playing. With Rules edited on it first, the
      edits go with it: the button reads plain Rules again, and the panel
      shows the genre it came from (tests/forget-genre-rules-page.mjs).
- [ ] Share while it is the current genre, open the link in a private window:
      the piece rebuilds, the genre is under User for that visit, and Save
      genre keeps it there.

A genre rebuilt by hand (the rebuild rule, owner 2026-12-15)
- [ ] Pick Synthwave, open Rules: each chord progression row has a weight box
      (2, 2, 1, 1, 1 — the first two are its anchor loops, written as weights in its file). Modes' "more"
      shows the stand-ins (none on Synthwave; Techno Tools shows "in aeolian,
      II plays as iv" and "in phrygian, v plays as vii"). Progressions' "more"
      names the loop rule. Syncopation cells' "more" shows the bass
      articulation (even) and the Pocket dial (0–6 ms).
- [ ] Pick Lofi Beats, open Rules, change its one mode to dorian: under the
      modes it says "In dorian, vi falls on a diminished chord, so it plays as
      IV." The chord strip shows no m7b5 (no Am7b5 in C). Add a stand-in
      "in dorian, vi plays as ii": the line goes and ii plays there.
- [ ] Pick "New genre, from blank" (under More in the genre list): nothing
      that plays changes, the panel opens titled "a new genre, from blank",
      holding one I IV V I loop, ionian, 4/4, one kit pattern, the bass even
      with no pocket. With No genre picked the Rules button is there too.
- [ ] Chords as written: above the progressions choose "Chords: as written".
      Each chord becomes three menus (accidental, numeral, colour). Set ii 7,
      flat II 7, I maj7, VI 7b9: it plays as you go, and the chord cards read Dm7
      C#7 Cmaj7 A7b9 (in C), bass, melody and arp moving with them. An arrow on
      a card moves it a semitone. Back at "from the scale", bII7 is refused in
      words. Gated by `tests/chords-as-written-smoke.mjs` and
      `tests/chords-as-written-page.mjs`.
- [ ] A song form: with "Chords: as written" chosen, pick "A song form" beside
      it. The loops give way to a 12-bar blues: the chords of part A with their
      bars, the order, "12 bars in all", six dials, and the chords last made bar by
      bar, the one sounding in bold. Play: the chords change each time the twelve
      bars come round and never before. Every dial at 0 plays the blues as written.
      Make new chords says they start when the form comes round. "More": half a bar
      gives two chords in some bars. Start from a 32-bar AABA: the three As match
      within one time round. On a phone two chords of a part sit on a line. Gated by
      `tests/chord-changes-smoke.mjs` and `tests/chord-changes-page.mjs`.
- [ ] Walking bass: on any genre, Rules, the bass's Line-up row, turn Walk to
      100. From the next bar the bass plays every beat and steps into each new
      chord. "More" under the Line-up, Walking bass: Slide in at 100 makes every
      last beat a semitone from the next root, Skips adds short notes between
      beats, Holds makes some pairs of beats one long note, Ghosts adds damped
      plucks, Triplets quick pairs. Hover a bass note's step in its editor: it says it is the walking
      line. Walk back at 0 is the old bass.
- [ ] 12-Bar Blues: choose it in the genre picker. Twelve bars, one chord a bar,
      all sevenths; short strummed chords on the first beat and after the second;
      a walking double bass, an acoustic kit and an electric piano lead. The bass stays low, and
      repeats of one note differ; the kick is deep, not a tom. Surprise me on it again: some pieces go to
      IV in the second bar, some stay on I. In Rules, Line-up "more", Melody
      scale: Follows the chords makes the lead follow each chord, another name
      changes its notes, and cents of your own are kept. Removing the rows of
      Chord rhythm makes the chords hold; Strum, on the pad's own row, spreads or gathers
      each chord's notes.
- [ ] Phase Music: a steady run of notes on two marimbas that slip out of step
      and back. In Rules, Line-up "more", Arp process: change a step of the figure
      and both copies change; remove the figure and the arp makes up its own.
      Phase and Gate there, and in the arp's own editor, sit side by side and
      take a spread. Turn percussion on: hand drums join in the same pulse.
- [ ] Slow Blues is not in the genre picker.
- [ ] 12-Bar Blues, bass alone: no brush on each note. Percussion on as well:
      the snare rattles softly under the loud bass notes, and Buzz on the kit
      editor's Mid tab sets how much. Kicks, snares and hats differ from hit to
      hit (Vary, on every tab), and some kicks are short and dry (Bury, on Low).
- [ ] 12-Bar Blues: press Finish. The band plays two bars of turnaround, slows,
      and lands on one chord together, which rings and fades. In Rules, clear
      Ending: Finish now closes on a plain chord at the next bar.
- [ ] 12-Bar Blues, the first sixteen bars: the bass plays a tune you could hum,
      the same shape on each chord, and the lead's idea sounds like it. The drums
      hold one pattern, then everyone loosens up. In Rules, Figure at 0 (more,
      Walking bass) and Opens at 100 bring back the old wandering start. Everyone is in
      by the thirteenth bar, in every piece.
- [ ] 12-Bar Blues, the next few minutes: drums, lead, arp and chords come and
      go, a phrase or more at a time and never in the middle of one. The arp plays
      most of the time, the lead about half. A track waiting its turn has
      "rests" beside its name, and On brings it in at the next bar. In Rules,
      Plays on each row and Turns beside Intro and ending set it.
- [ ] 12-Bar Blues, the lead: it says a short line, says it again over the next
      chord, then answers it and comes home. In Rules, clear the phrases (AAB) on
      the melody's row and it wanders as it used to; Leans in at 0 takes out the
      blue notes on the way.
- [ ] 12-Bar Blues: the lead and the bass sound like one band. In Rules, Listens
      on the melody and bass rows at 0 lets each play its own part; at 100 the
      lead lands with the bass, and the bass fills where the lead rests.
- [ ] Acid House: choose it, or open `/#genre=acid-house`. One bar of squelching bass
      repeats, sliding between some notes and harder on others; its filter opens over
      sixteen bars and drops back. Drum machine under it, a fill every eighth bar, the
      kick gone in every second one. A short chord comes and goes. No tune.
- [ ] Acid House, Rules: under the Line-up, Bass pattern, move each dial and Apply. In Kit
      patterns a step on the High row goes rest, hit, open. Spreads sweep set to Drift
      makes the filter wander in place of climbing.
- [ ] Squelch, in the bass's voice editor: Accent and Steep at 0 is the old sound.
- [ ] In Rules, change the pad's voice and Apply, change it back and Apply: it
      sounds as it did.
- [ ] On any genre, choose Double bass and
      Acoustic kit in the voice lists. The first note is already the instrument.
- [ ] Choose Electric piano for the pads, then the melody. It is mellow
      when soft and barks when loud (turn Bark up); chords ring and thin out. In
      its editor the Electric piano dials each say what you will hear; Tremolo
      swings it slowly from side to side, the whole chord together.
- [ ] Choose Drawbar organ for the pads: a held, breathing organ. On the melody it has a struck front. In its editor pull the
      nine drawbars in and out, and set Rotating speaker to fast.
- [ ] No voice picker, New… list or Rules row offers Upright (bass), Organ stab or
      Tines (melody), or Electric guitar. Open a saved piece or link that uses
      one: it plays, its name shows, and the picker's tooltip calls it an older
      sound (and for Upright and Tines, what to use instead). Pick another voice: the old one leaves the list.
- [ ] (With "Chords: from the scale" chosen on the blank genre.) Enter two
      loops (one at weight 0), a stand-in, a bass articulation and
      a pocket: "New genre" appears under User and plays only the
      weighted loop, with the stand-in's chord. Save genre with a name:
      the draft becomes the named genre, Next keeps every rule.
- [ ] Share it and decode the link's genre (page-boot does): no madeFrom,
      no defiance, no motif list — only what the panel held, and patches
      only for the voices playing.
- [ ] (Rebuild gaps, v0.0.317) Reach Deep House (Surprise me, or a link):
      its Line-up melody row has a Share dial reading 0.2× (the arp and the
      texture have one too; the pad, bass and kit do not), the Line-up's
      "more" lists six melody opening cells (the first: your own, steps
      4 4 2 at beats 0.5 1.5 3.5 lasting 0.25 0.25 0.5), and Mood beside Save
      genre reads Drive. Minimalism's "Arp process" more shows Phase 1.5%.
- [ ] Reach Lofi Beats: its Line-up kit row has an Enters dial reading "after
      2 bars", and the beat comes in there. Set it to 0, then Play
      from the start: the kit is in from the first bar.
- [ ] On a blank genre set the melody Share, add an opening cell, set Phase,
      Additive and its Shape, pick a Mood: the melody opens on the
      cell, the arp editor shows the Phase and Additive. Save genre and Next:
      the same. A cell whose beats or lengths do not match its steps is
      refused in words, not clamped. (page-boot reads all of it off the
      engine and off the saved genre; Deep House saved untouched compiles
      seed for seed as the stock file does.)
- [ ] The whole rebuild, scripted (`npm run build && node tests/rebuild-drive.mjs`):
      Synthdrive and Machine Tools read off one browser through the UI and
      typed into a blank one, every value; it prints each field that could
      not be read or entered, and whether the saved genre compiles and plays
      the same. By hand, the same is true of these, which it found broken:
      a Rules percent dial (Swing, Colour, Level…) takes the number its box
      shows ("5" is 5%, not 100%); a seconds dial reading "8 ms" offers
      "8 ms" in its box and takes "10" as 10 ms, "0.2 s" as 0.2 s; "5-20"
      typed into a dial that is not spread spreads it; "1" on a percent dial
      is 1%; and on a new genre each voice its line-up names reads
      as itself, not "· edited" (the sound playing before is parked under
      Edited, not carried into the new genre).

A voice of your own (v0.0.182–183)
- [ ] Edit a track, move a dial, press "more" under the dials, type a name in
      the save row under the words line and Save voice: it appears in that track's picker under
      "User", selected, and in every track's picker that plays the same voice
      set. Pick a stock voice, pick it back: the dials return exactly.
- [ ] Move a dial while it plays: the picker reads "<name> · edited". Forget
      this voice removes it; what is playing keeps playing.
- [ ] Reload (consent granted): still listed, still plays its dials.
- [ ] Share while it plays, open the link in a private window: the sound
      arrives (it always did) and the NAME is under User for the visit.

The engine lessons (v0.0.184)
- [ ] Press the engine chip in Bell's editor: the tour panel opens "FM in three
      moves", the Ratio dial is highlighted, and the text says what to drag
      and what to listen for. Next moves the highlight to Depth, then Bite.
      Close: the highlight goes; the "?" tour opens under its own title.
- [ ] The same on Warm (Subtractive), Glass (Additive), Marimba (Modal),
      Coloured noise (Noise). Every highlighted dial is a dial that editor has.

The plucked string (AudioWorklet)
- [ ] Melody → voice → Plucked string. Play a phrase that climbs above F4 (up to
      E6): every note is in tune with the chord, and a high note rings as a
      string, not a buzz. The editor chip says String, and its sentence talks
      about a loop, not a struck object.
- [ ] The Plucked string section has Damping, Brightness and Position. Damping
      right: notes stop like a palm mute; left: they ring on. Brightness left:
      a thumb; right: a pick. Position right (the middle): rounder and hollow.
- [ ] The very first note after Play may sound slightly different (the
      subtractive stand-in plays while the worklet loads); from the second
      note on it is the string. On a browser with no AudioWorklet the stand-in
      plays every note and nothing errors.
- [ ] The same voice on the Arp. No stock genre or preset ever lands on it,
      even with the voice wander up.

Pulse width and hard sync (AudioWorklet)
- [ ] Bass → voice → Pulse bass. Width from left to right: thin and nasal,
      hollow and square in the middle, thin again at the right. No zipper,
      no click at any note's start or end, and a slurred line glides.
- [ ] Melody → voice → Sync lead. Sync ratio from 1 (a plain saw) upward: the
      pitch stays the note while a bright, vocal peak climbs through it. Synced
      wave Pulse: hollower, and now Width changes it; on Saw, Width does nothing
      (its hint says so). A phrase up to C7 stays clean, no whistling aliases.
- [ ] The first note after Play may sound slightly different (the
      subtractive stand-in plays while the worklet loads). On a browser with
      no AudioWorklet every note is the stand-in and nothing errors.
- [ ] No stock genre or preset ever lands on either, even with the voice
      wander up.

A sound in mind (v0.0.185)
- [ ] Under any tuned track's dials, behind "more", "A sound in mind?": press "bright" and
      "glassy" on the melody — Bell is on the track at once, the named dials moved a third
      of the way, and the line reads "Set: Bell (FM): …" with the moves and why;
      ⌘Z takes it back. Press "dark": "bright" is
      released (a pair is one or the other).
- [ ] On the kit, every word answers plainly that nothing here is honestly
      that word, and nothing changes.

Chord length in beats (v0.0.241)
- [ ] Advanced → Music → more → Chord length: 2 beats. Play: two chords a
      bar, the bass and melody moving with each, the pad changing on beat 3
      with no cut-off. 3 beats in 4/4: a long chord then a short one. Back to
      1 bar: one chord a bar again.

Touch keys and pads (v0.0.240)
- [ ] On a phone or tablet, open Create: under the Keys row, thirteen keys.
      Touch one: Keys arms and the note plays; three fingers play a chord;
      striking low on a key is louder than striking high. Pick the kit in
      the track list: the keys become one pad per sound. The strip fits the
      screen with no sideways scroll.

Key-to-ear delay (v0.0.238)
- [ ] Open Create, press Keys: the line under the row reads about 45-60 ms
      on a Mac, split into the browser's share and the voice's. Pick Flute
      on the melody and press Keys again: the voice's share is about 60 ms
      and named a softer attack, not lag.

ⓘ hover (v0.0.235)
- [ ] Rest the mouse on any ⓘ: its box opens; move away: it closes. Click
      the ⓘ: it stays open after the mouse leaves; click again or Esc: it
      closes. On a phone a tap opens and a second tap closes.

ⓘ in the tutorial panel (wide screens)
- [ ] In a window wider than 1100px, with the "?" tour closed, click the ⓘ
      beside Processor: its text opens in the panel docked on the right,
      under "About the Processor", with a × Close — not under the ⓘ. Click
      the tracks ⓘ: the panel now shows that one instead. Esc or × closes it
      and focus is back on the ⓘ. Hover still peeks inline.
- [ ] Open the "?" tour, then click any ⓘ: the box opens inline under the ⓘ
      and the tour's step is untouched. With an ⓘ docked, "?" opens the tour
      in its place.
- [ ] Narrow the window to 1100px or less: every ⓘ opens inline, as before.
      page-boot holds all of this with a stubbed viewport (1400px / 900px).

Pins and saved layouts (v0.0.233, UI review fix 19's second half)
- [ ] Right-click any dial (Advanced, a voice editor): a one-item menu, Pin to
      Simple. On Simple a Pinned strip appears with a live copy: turn the copy
      and the original's readout follows, and the reverse. P on a focused dial
      pins and unpins it. Unpin the last copy: the strip goes.
- [ ] On a phone, press and hold a dial for the same menu; the page's own
      long-press callout does not appear.
- [ ] Pin a voice editor's dial, close the editor: its pin shows dimmed and
      pressing it opens the editor.
- [ ] Save a layout under a name (pins, tab, open editor), change the pins,
      pick the layout from the strip's picker: it comes back. Forget removes it.
- [ ] Any name is a name: a layout called __proto__ or constructor saves and
      recalls like any other, and the thirteenth layout is refused whatever
      it is called.

Advanced in three sections (v0.0.232, UI review fix 18)
- [ ] Open Advanced on a fresh visit: three headings, Sound, Music and
      Presets, each showing its essentials with one "more" beside it. Press a
      "more": the rest of that section opens in place and the button reads
      "less". Set Rules show to "+ pool": every "more" opens; set it back:
      they fold again.
- [ ] Start the guided tour and step to Share: the step it points at is
      visible (its fold opened first). In Create, Chords opens the Music
      section before it scrolls there.
- [ ] Phone width (390 × 844): no heading or "more" overlaps the controls
      under it, open or folded.

Match a sample (v0.0.229)
- [ ] Under the melody's dials, behind "more", "Match a sample": Choose a sound
      file…, pick a recording of one note (a plucked string, a bell, a flute).
      The line says what it heard ("Heard G4") and counts up while it tries
      the voices; then a voice is on the track with its dials moved and the
      line names it, how alike it measured, the dials that moved most, and the
      runner-up. Play: the track sounds like the sample's synth cousin, not
      the recording — nothing of the file plays. ⌘Z takes it back.
- [ ] Press Stop part-way: the best so far lands and the line says it stopped
      early. A silent file says so; a file that is not audio says which
      formats work.
- [ ] Start a match and close the editor: the match keeps going. Reopen the
      editor while it runs: the line shows its progress and Stop is there and
      stops it; Choose a sound file and Record a note wait until it ends, so a
      second match cannot start on the same track.
- [ ] (v0.0.234) The kit: behind "more", Match a sample on the Common tab asks
      for a sound's tab. Open Low, choose a kick sample: Low's own dials move
      (Pitch, Noise, the filter, its envelope) and the line ends "Only Low
      changed"; Mid and High sound as before.
- [ ] (v0.0.230) Record a note: the browser asks for the microphone; allow it,
      play or sing one note, and the take is matched like a file (the button
      reads Stop recording while it listens and stops itself after four
      seconds). Refuse the prompt: a plain sentence, nothing left recording.

Automated
- [ ] `npm run build && node tests/all.mjs` — 65 suites, including
      patch-words-smoke (the number law on all 36 voices), sound-finder-smoke
      (the table's integrity), registry-contract (every row has a hint; the
      page keeps no hint literal), and page-boot (every dial's accessible
      description, the chips, the sections' disclosure, the Rules panel typed
      and applied at the engine, save/next/forget of a genre and a voice, both
      ends of the links, the lessons on their dials, the finder, and the
      pinned dial layout of every stock voice in
      `tests/fixtures/editor-dials.json`).
- [ ] When the bridge key returns: `tests/sweep-drives.sh`, both
      `.vibe/measure.sh local overlaps` runs with an editor open (desktop and
      390×844), and each drive in `tests/pending/` moved back into `tests/` —
      the FM, additive and modal render proofs, the genre-essence and lesson
      gestures, the user-genre and user-voice reloads, the finder's claims by
      measurement (one row broken on purpose must go red).

## v0.0.194 delta — the Blank slate first minute (2026-09-25)

He tried Blank slate, typed a melody, and got nothing. The bass-walk harness
found four reasons, all of them now closed on the Node gate
(`tests/blank-slate-sounds.mjs`); the browser drive is owed to the bridge key
(open question 13).

- [ ] Create → Blank slate. Every track reads Off. Edit the Bass row and tap
      four steps: the row flips to On by itself, the tip says "Bass switched
      on: a step you tap plays", and — once Play is pressed — the bass sounds
      from the first bar, not after a silent one.
- [ ] Blank slate again. In "Type a melody" the picker beside the box now has
      a visible "onto" label. Point it at Bass, type C2 - G2 A2, press Write
      it: the piece STARTS (no separate Play) and the bass plays those notes
      from the first bar. Hover Write it: its tooltip names the bass grid, not
      the melody grid.
- [ ] On laptop speakers the blank bass is audible: one triangle oscillator,
      filter open, instead of a bare 65 Hz sine.
- [ ] Pick Synthwave and press Play: the transport line reads "Bass enters in
      1 bar · Melody enters in 2 bars …" and the entries drop off as each track
      comes in. A hand-written track is never listed.
- [ ] Automated: `npm run build && node tests/all.mjs` — blank-slate-sounds is
      the gate; the browser drive is `tests/blank-slate-first-minute-drive.mjs` (promoted 2026-11-05). Stock genres and every stored piece are unchanged:
      a sequencer only carries `hand` when a person wrote it.

## v0.0.195 delta — the voice rule, the first Now / Chance / Pool (2026-09-25)

His report: "when I try to stop Melody's Organ Stab – there is no way – it
just picks an instrument from that dropdown and plays it then picks another".
Gated at the engine by `tests/voice-rule-smoke.mjs`; the browser drive is
owed to the bridge key (open question 13).

- [ ] Synthwave, Advanced, open the Melody editor: the Voice rule's Chance
      slot holds the Voice chance knob, with an "each bar / each section / each
      piece" selector and a Pool… button beside it. Turn Voice chance one step up from
      the bottom (the very bottom reads Auto): it reads Hold, the melody stays on Keys for the rest of the piece, and
      the picker shows plain Keys (no "· wandering").
- [ ] Press Next: a fresh Synthwave piece, and the melody is STILL Keys, still
      held. Raise Voice chance: the picker reads "Keys · drawn" and the voice
      moves at the rate you set, at the moment you chose.
- [ ] Pool…: remove Call (×), reorder with ▲▼, add a voice from the
      list, choose In turn, Done. (By weight, always a change never draws the
      voice already playing.) The melody now steps through your list in
      order; Call never sounds. No pool sets Hold. (v0.0.316: the pool opens
      WITHOUT Plucked string, Sync lead, Electric piano and Drawbar organ — opt-in voices the
      wander never draws — unless the melody is on one of them.)
- [ ] Pool… is the pool's only door (ui-review fix 13): no voice picker lists
      a "Pool of voices…" entry among its voices any more.
- [ ] Pick any voice in the picker while a rule is drawing: it holds (Chance
      reads Hold); the pool is kept for when you raise Chance again.
- [ ] A piece saved before v0.0.195, or any stock genre at its defaults, sounds
      exactly as before — the maths says byte-identical (the engine suites
      hold the streams); your ear is the check the maths cannot be.
- [ ] Blank slate: every track's Voice chance reads Hold and its pool is empty.
- [ ] Automated: `npm run build && node tests/all.mjs` — 27 suites, including
      voice-rule-smoke (the engine: 8 checks, 6 red on the old engine) and
      voice-rule-page (the built page in jsdom: the knob to Hold, 8 bars on
      Keys, Next keeps it, the Pool editor, When, "· drawn", a pick holds,
      Blank slate zeroes). Browser drives: blank-slate-first-minute-drive
      and voice-rule-drive (parked for open question 13, promoted to `tests/`
      on 2026-11-05).

## v0.0.196 delta — the rule primitive (2026-09-25)

- [ ] Advanced: a "Rules show" select sits above the dials — what plays / +
      chance / + pool. Open the Melody editor: above the feel row's dials there
      is one block, Voice, in three layers: Now (the voice playing, press it to go to
      the picker), Chance (the knob, Hold at 0, with each bar / section /
      piece), Pool (one line naming the voices in order and by weight or in
      turn, with Edit…). At "what plays" only Now shows; "more" opens Chance,
      then Pool, in place; "less" folds back. At "+ pool" everything is open.
- [ ] The knob, the When and Edit… behave exactly as in v0.0.195 (hold, Next
      keeps it, the Pool editor); only where they sit changed.
- [ ] Automated: rule-control-smoke and page-boot's primitive block.

## v0.0.198–199 delta — live numbers and the recipe (2026-09-25)

- [ ] Spread any dial (drag sideways) and press Play: under its label a small
      "now 0.42" follows the walk each bar; a screen reader hears "from X to
      Y, now Z". Collapse the spread: the line goes.
- [ ] Automated: `node tests/recipe-roundtrip.mjs` prints the secret-layers
      table — what the recipe names and what the engine still decides in
      secret; `node tests/all.mjs` 29 suites.

## Create rebuild — two doors (2026-10-03)

His "indecipherably complex", rebuilt on the one-model, progressive rule.

- [ ] Open Create on a fresh visit: the panel shows the title and its ⓘ, ONE
      Start row (Blank slate, Help me start, Voices from…, Strip a
      layer… with a Strip button greyed until a layer is chosen), ONE Write…
      picker, and Musical typing below. No text boxes, no Zero buttons, no
      Fit chords, no Re-fit.
- [ ] Strip a layer → Notes → Strip: the melodic grids empty and become yours (filled, nothing lit),
      the drums and chords keep playing (what Zero notes did). Voices,
      Chords, Rhythms and FX strip their one layer each.
- [ ] Write → Melody: exactly the melody row opens (box, "onto", picker,
      Write it). Each other choice swaps it for its own row; Write… closes it.
- [ ] Write → Chords on a blank slate shows the chords box, Write it and
      Chord editor. Type I vi IV V, Write it: the pad switches itself on and
      the loop plays (Blank slate had the pad off). Write a melody, come back
      to Chords: Fit chords to the tune is now beside it, pointed at the
      track that carries the tune, and it too switches the pad on.
- [ ] Write → Chords, type I vi IV V, Write it, then Write a tune over these
      chords onto the melody (after Blank slate, so the melody starts off):
      the melody switches on and plays a four-bar line — each bar's first
      note a tone of its chord, steps between, rising to the middle and
      falling back, the last note held. Press again: a different tune over
      the same chords. Turn Complexity to Calm and press: fewer notes; to
      Complex: busier. Onto the bass: the same kind of line, low (E1–G3).
      Open the melody's grid: every note is a step that drags.
      Chord length (Advanced → Music → more) 4 bars, then press again: it becomes 2 bars (eight bars of
      tune, four chords) and the tip says so; the same from Auto (to 1 bar)
      and One per section.
- [ ] Write → MIDI file onto any instrument after Blank slate: it plays at
      once and starts the piece, like a typed line (no staged wait).
- [ ] Write → Tap a rhythm, tap a few beats, stop: Re-fit the last take
      appears. Switch Write to another row while tapping: tap mode stands
      down (Space is a plain key again).
- [ ] Add a percussive track of your own, then Write → Tap a rhythm onto it
      (the picker beside the button; the built-in kit is the default): your
      taps sound and land on YOUR kit's grid, the built-in kit is untouched,
      and Re-fit re-lands the take on your kit.
- [ ] Blank slate, then Write → Melody onto Texture, C6 E6 G6: the texture
      switches on, plays exactly those three notes from the next bar, and its
      editor shows the grid, filled. A texture with no grid shows Add a step
      grid instead, and adding one changes nothing heard until a step is set.
- [ ] Reload: Create reopens on the last Write choice.
- [ ] Automated: page-boot's Create block (visible-control count at first
      open, Melody shows exactly its row, Strip → Notes at the ENGINE) and
      its Start-with-any-track block (typed chords and Fit chords switch the
      pad on; an imported file is hand-written and enters at bar 0), and its
      tune-over-chords block (the line reaches the melody's stored
      sequencers at the ENGINE, one bar per chord, chord tones on every
      downbeat, ending home, the melody switched on, a second press a new
      tune), and the v0.0.262 leftovers block (Tap onto a user kit writes that kit's
      stored grid at the engine and Re-fit follows it; Write → Melody onto
      texture stores a manual C6 E6 G6 grid that enters at bar 0);
      `node tests/tune-from-chords-smoke.mjs` pins the derivation.
      Layout unmeasured until `.vibe/measure.sh local overlaps` runs on it,
      at desktop and 390×844.

## UI review fixes 8–12 — the voice editor's layers (2026-10-03)

- [ ] Rules show at "+ chance" (the default). Open any voice editor: the head
      reads track name, engine chip, then the reset button (↺ Back to factory), then Rules show, then the dice and Randomness. There are NO Off/Auto/On
      pills in the head; the row's lamp just above still cycles the state.
- [ ] Under the patch dials there is one underlined "more". Words, the save
      row and "A sound in mind?" are hidden until you press it; it then reads
      "less" and folds them away again. Press a finder word with it
      open: the editor rebuilds and "more" stays open.
- [ ] Set Rules show to "+ pool": an open editor's "more" opens at once, and
      every editor opened after that starts open. Back to "+ chance": they
      fold.
- [ ] Arp editor: Octaves and Gate are dials beside each other under Pattern
      and Rate (Gate reads as a percentage). In Auto the Octaves dial is dimmed
      and its label reads "Octaves · auto"; turn it and the arp drops to
      Manual, seeded from what Auto just played. Double-click each: Octaves 2,
      Gate 60 %.
- [ ] (Advanced → Music → more) Structure → Custom (or a preset's blocks): each block's intensity is a
      dial; turning it on a preset's block takes the structure over as Custom.
- [ ] LAYOUT UNMEASURED in the worktree that built this: run
      `.vibe/measure.sh local overlaps` and the 390×844 pass — the editor head
      now carries the reset button and may wrap on a phone; the arp and block
      dials are taller than the ranges they replace.
- [ ] Automated: page-boot's "editor layers" block — first-open controls fall
      from 80 to 64 on the melody (Pluck) and from 75 to 59 on the arp (Soft
      pluck), the reset is in the head beside the chip, "more" reveals Save as
      my voice (open by default only at expert, and a level change reaches an
      open editor), and the arp's Octaves and Gate dials reach the ENGINE.
      Red on v0.0.206 (eleven failures).

## Motif rule delta — the melody's cell as Now / Chance / Pool

- [ ] Advanced, open the Melody editor: under the Voice rule there is a second
      rule block, Motif. Now names the cell playing ("rising · 0 1 2 4" — its shape,
      then its steps from the chord's root) and follows it while it plays.
      Press it: it reads "yours · …", Chance drops to Hold, and the melody keeps
      that idea for the rest of the piece — through every section change.
- [ ] Chance at the left detent reads Auto: the old law (a new section brings
      a new or remembered cell). Raise it with When "each phrase": the idea
      changes at phrase ends, as often as the dial says.
- [ ] Pool Edit… opens in place: five developments (Repeat, Transpose,
      Displace, Invert, Backwards) with weights; 0 leaves one out, ▲▼ order
      them, By weight / In turn, "Engine's own mix" hands it back. Set every
      weight but Repeat to 0: each bar states the cell plain.
- [ ] Press Next with the motif held: the new piece keeps your cell.
      Blank slate: Motif Chance reads Hold and its pool is empty.
- [ ] A piece without a motif rule, and every stock genre, sounds exactly as
      before (audio-reference holds the streams).
- [ ] Automated: motif-rule-smoke (the engine: 12 checks, 11 red on the old
      engine — the twelfth pins that an Auto / Auto rule is the old law to the
      byte), recipe-roundtrip (the secret-layers table names `motif`), page-boot.

## v0.0.217 delta — Minimalism's phase process

- [ ] Pick Minimalism and let it play two or three minutes with the arp on:
      the marimba figure is doubled, the second copy on the other side of the
      field, first in unison, then a flam that widens bar by bar, then an
      echo one note behind, then two, then back in unison. Nothing clicks.
- [ ] Open the Arp editor: the line under the dials reads "Phase: 1.5% slower
      copy · n of 3 notes behind" and the n climbs while it plays. Drag Phase to 0: the copy stops
      at the next bar, readout "off". Pick Synthwave: Phase reads off.
- [ ] Automated: `node tests/arp-phase-smoke.mjs` (8 checks; the downbeat
      gap and notes-behind columns it prints are the process, measured).

## v0.0.219 delta — one form of help, Rules show where it acts, solo without double-click

- [ ] Scope legend: Alt/Option-click a key solos it at once (no 250 ms wait);
      press and hold a key about half a second (touch or mouse) solos it and
      letting go does not toggle it; a quick tap still toggles; a double-click
      still solos. Total: Alt-click or hold shows the mix alone.
- [ ] Advanced → Presets → more: no explanatory paragraphs under the buttons. The
      Share link name, Submit preset and Genre rules (the Rules popover's top
      and the line beside Save genre) each have an i button instead, and it
      opens and closes (Esc too).
- [ ] Genre rules chips, buttons and step cells still tell you what they do on
      hover and focus (the same tooltip as everywhere else), and still carry
      their aria-label.
- [ ] Open any voice editor: its head has "Rules show" with the same three
      choices as the Advanced tab. Change it there: the Advanced select, and
      any other open editor's, change with it; the rules re-open at the new
      level; reload keeps it.
- [ ] Automated: page-boot (Presets i buttons, no leftover paragraphs, the
      two Rules show copies stay one setting) and knobscope-smoke (Alt-click
      and long-press solo, a hold's release click swallowed).
## UI review fix 19 delta — keyboard shortcuts

- [ ] With focus on the page (not a field), press `?`: the Keyboard shortcuts
      sheet opens, listing 1–9 by name. Esc closes it, focus returns. The tour
      (the header's ?) has a Keyboard shortcuts button that opens it too.
- [ ] No favourites: `1`…`9` load the factory presets in gallery order; `]`
      and `[` step through them. Star two genres with the ☆: `1` and `2` are
      now those genres (picker order), `3` onward the presets; with a genre
      playing, `]` moves to the next genre in the picker.
- [ ] `A` opens Advanced, `S` Simple.
- [ ] Type in the preset name box, a dial's typed number, the melody box: the
      keys type, nothing loads. Ctrl/⌘-2 is the browser's, not ours.
- [ ] Create → Musical typing on: `2`, `3`, `5` play notes and load nothing;
      `A` does not switch tabs. Turn it off and the shortcuts are back.
- [ ] After Enter or Esc in a dial's typed box, in the chord-loop box, on Let
      the app choose, on Forget (layouts) and on full screen's Exit, focus is
      on the control you were using (or the one that replaced it), never on
      the page: type `1` straight after and no favourite loads. Esc in the
      Add track form closes it onto Add track; Enter in the preset-name and
      layout-name boxes saves.
- [ ] Automated: `node tests/page-boot.mjs` (the keybindings block) and
      `tests/keyboard-only-drive.mjs` in the browser sweep.

## Factory, edited and your own — step 3: Hide

- [ ] Open a track's editor, "more" under the dials: "Hide this voice". Press
      it: the voice keeps playing and stays in the picker while it plays; the
      picker now ends with "Hidden: 1 preset…". Pick another voice: the hidden
      one is gone from that picker — and from every track that plays the same
      voices.
- [ ] Play your own saved voice and hide it the same way: the entry reads
      "Hidden: 1 preset, 1 of yours…".
- [ ] Choose "Hidden…": nothing changes in the sound; a small view lists each
      hidden voice with "· Stock" or "· User" and a tick-box. Tick a Stock one:
      Delete is greyed (its tip says presets can only be hidden). Tick only
      your own: Delete is live. Unhide puts a voice back in its place in the
      list; Delete removes your own for good; the view closes when empty.
- [ ] Load a preset or a share link whose voices include a hidden one: it plays
      exactly, and the picker shows it while it plays.
- [ ] Genres: the ☆ beside the genre picker → "Hide <genre>" for the genre
      playing. It keeps playing; once another genre plays it is gone from the
      list, `]` / `[` skip it, a starred one loses its number key, and a fresh
      visit's opening draw never lands on it (hide Synthwave, clear the saved
      setup but keep the prefs, reload a few times: always Techno Tools). "Hidden: 1 genre…" at the foot of the genre list brings it back; a
      genre of your own can be deleted there too.
- [ ] Reload (consent granted): everything hidden stays hidden.
- [ ] Automated: `node tests/page-boot.mjs` (the hide block).
## v0.0.228 delta — the additive process (Glass)

- [ ] Open the Arp editor on any piece with the arp on: Additive reads off
      and no Shape select shows. Type 2 into Additive: Shape appears, and the
      arp narrows to two notes, then three, then four, two repetitions each,
      up to the whole figure, then starts again from two. The line under the
      dials reads "Additive: a note every 2 repetitions · n of N notes" and n
      climbs while it plays. Nothing clicks; the rhythm does not change.
- [ ] Shape → Grow, then shrink: at the top the notes come away again one at
      a time. Additive to 0: the whole figure is back at the next bar, Shape
      hides, the line reads "Additive: off".
- [ ] Minimalism still phases and does NOT grow (it ships phase alone).
- [ ] Automated: `node tests/arp-additive-smoke.mjs` (10 checks; the
      cell-length-per-downbeat column it prints is the process, measured) and
      page-boot (the Additive dial and Shape reach the engine).

## Musical typing delta — held notes

- [ ] Hold an on-screen key and turn Keys off (or switch window): the note
      stops AND the key goes dark at once, not when the finger lifts.
- [ ] Keys on a STOPPED piece (review of v0.0.312; nobody in the test
      container can hear these): press Stop, wait a few seconds, play a pad
      note with a long release and let go. It rings out; about four seconds
      later what is left FADES (half a second) rather than cutting off, and
      the next key sounds at once.
- [ ] Stopped, hold a key and turn any dial (Complexity, a voice's Cutoff):
      the held note keeps sounding at the same level. Volume still moves it.
- [ ] Hold a key that is also an on-screen key (`,` and the top C): press and
      lift the on-screen key while the computer key is down. The note goes on
      until the computer key lifts too, and the other way round.
- [ ] Playing, hold a chord on the Pad track with the keys and change the key
      of the piece (or let a repeat come round, or press Finish): the piece's
      own pad changes; the chord under your fingers is not cut.
- [ ] Pause, then turn Keys on (or press an on-screen key): nothing sounds,
      and Resume carries on from the beat it left, not from a new bar.

## Jam delta — the band follows you

- [ ] Create → Musical typing: "Jam" sits under the keys, greyed until Keys is
      on, with its ⓘ and a status line; "more" under it is folded.
- [ ] Keys on, set the piece to C major, Play, Jam on: the line says "Play a
      chord" (a screen reader announces it: it is a status line).
- [ ] A slow piece (60 bpm, Chord length 4 bars). Play F minor 7 (F Ab C Eb),
      which is not in the key: the line says "You: F minor 7" at once, and on
      the NEXT BEAT pad, bass, arp and melody move to it and the line says
      "The band is on F minor 7". The old chord fades, nothing clicks.
- [ ] Tap a chord and let go at once: the band still goes, and stays. Hold one
      for ten bars: it stays all ten.
- [ ] Roll a chord finger by finger: one chord, not three. Play the chord
      again: the band does not strike again. Press four neighbouring keys:
      "No chord recognised", and the band stays put.
- [ ] Stop playing: two bars later the band returns to its own chord loop and
      the line says "Back to the band's own chords".
- [ ] The same with Chord length in beats, and in a pentatonic, blues or whole
      tone scale.
- [ ] Play loud and busy (MIDI at full velocity, eighth notes) for a few
      bars: the band builds (tracks come in, the arp and drums get busier) and
      the Energy dial's live mark rises above its pointer, a little each bar.
      Play soft single notes: it thins, and the mark sits below. Stop: it eases
      back.
- [ ] Works the same from the computer keys and the on-screen keys, with no
      MIDI device plugged in (the computer keys play at a fixed velocity, so
      only how much you play moves the energy there).
- [ ] Keys off: Jam goes off with it, the line clears, the band carries on
      with its own chords and its own energy (the lift eases out over a few
      bars, it does not drop).
- [ ] Jam off is the piece exactly as it was: `node tests/audio-reference.mjs`
      is unmoved.
- [ ] Automated: `node tests/jam-any-chord-smoke.mjs` (every chord quality on
      every root and inversion; pad, bass, melody, arp, texture and an added
      track on the player's chord from the next beat, held ten bars, tapped,
      rolled, in three short scales and under chords in beats),
      `node tests/jam-timing-smoke.mjs` (the same in a hidden tab; released,
      never cut), `node tests/jam-smoke.mjs` (the lift; Jam off and Jam on with
      nothing played are byte-identical), `node tests/jam-any-chord-page.mjs`
      (the panel, from the computer keys to the engine) and page-boot.

## Jam with a wind controller delta (Roland Aerophone AE-20)

- [ ] Connect the AE-20 over USB (or Bluetooth MIDI) in Chrome or Edge; it
      shows as two ports (IN1, IN2) carrying the same notes. Keys on, Jam on:
      under "more", Listens for is on Auto.
- [ ] Choose A melody, refresh, turn Keys and Jam back on: it is still
      A melody.
- [ ] Blow: the Energy dial's live mark moves with your breath, and the line
      says the band is following your breath. Breath arrives as CC2, CC11 or
      aftertouch, whichever the instrument is set to; CC7 is ignored (the
      AE-20 sends one on a scene change). Change scene: no breath jump.
- [ ] Play a line in A melody: the line reads "Harmonising you: D minor 7" (or the
      chord it heard), and the chord changes only when the line asks. Each
      note sounds once, not twice (IN1 and IN2 are one instrument).
- [ ] Bend with the bite or thumb sensor: the band hears the bend. Unplug
      the instrument mid-breath: breath and bend go back to rest.
- [ ] Automated: page-boot ("Jam wind": CC2 127 is breath 1, CC11 and
      aftertouch arrive, CC7 and CC1 do not; bend centre 0, top +2, RPN 0
      sets the range per channel; a burst lands its last value; SysEx changes
      nothing; one note on two ports sounds once; velocity 0 lets go; nothing
      goes with Jam off; Listens for calls the engine and comes back from the
      last visit; a melody jam event reads Harmonising you; Stop or a rebuild
      puts the line back to "Play a chord").
- [ ] With a screen reader on, Jam on and a held chord: the line is spoken
      when the chord changes, not every bar. Press Stop: it no longer says
      the band is on your chord.
- [ ] Under "more": "Follow my tempo" and "Follow my key" are off, "Match how
      busily I play" is on; changed, they are still changed after a refresh. Follow my tempo on, play steadily faster than the piece: the
      Tempo dial and its readout creep toward your pace a little each bar.
      Turn the Tempo dial yourself: the band takes your tempo and follows
      you from there. Cmd/Ctrl-Z undoes a Jam-made tempo change in one step.
- [ ] Follow my key on, play a line clearly in G major for several bars over
      a C piece: at the next section the key and scale pickers read G and
      Major, and the line says once "The band moved to G major". Cmd/Ctrl-Z puts
      the key back.
- [ ] Automated: page-boot ("Jam follow": off by
      default, call setJamTempo / setJamKey, kept; a jam event's bpm moves
      both Tempo readouts and the engine agrees, the page does not send it
      back, one undo puts it back; a key event moves the pickers and says
      "The band moved to G major").

## Save as WAV delta — the music as an uncompressed file

Visible and free for everyone, like Record.

- [ ] The transport row has Save as WAV (a download arrow) beside Record. Its
      tooltip says: 16-bit stereo, nothing uploaded, stops by itself at 10
      minutes, the music only, after the Volume dial and the limiter (your
      listening level), a pause left out, records from the press onwards.
- [ ] Stopped or paused, it and Record are greyed alike. Press either: the
      line beside the transport status says "Press Play first" (Resume, when
      paused) and nothing is pressed. Nothing else in the row moves, and Play
      clears the line.
- [ ] Play, press it: it reads Stop and save, highlighted like Record, and
      the line counts "WAV 0:07 of 10:00". Press again: a file named
      ambi4-<date>T<time>.wav downloads and the line says "Saved 0:12 as …".
- [ ] Open the file in a player (QuickTime, Audacity): stereo, the length
      the line said, the same music, and as loud as you heard it. Turn Volume
      down and save again: the second file is quieter. That is on purpose.
- [ ] Pause halfway through a take, wait ten seconds, resume, save: the file
      is ten seconds shorter than the wall clock and has no gap of silence.
- [ ] Stop (or let Finish end the piece) while saving: the take saves by
      itself.
- [ ] Pause during a take, then press Stop and save while still paused: the
      file ends exactly where the pause began (nothing cut from the end). A
      ten-minute take: the tab's memory (Task Manager) rises by about the
      file's size, 115 MB, not twice that.
- [ ] Network tab during the whole thing: no request.
- [ ] Automated: `node tests/wav-export-smoke.mjs` (header field by field,
      byte length, ±1 and beyond-range clamp, round trip, the tap's cap and
      mono-to-stereo, the writer sealing Blobs a segment at a time, and the
      worklet's real source keeping every frame of a take stopped while
      suspended) and page-boot (the button exists,
      and in a browser with nothing to tap says "neither AudioWorklet nor
      ScriptProcessor" rather than throwing). That a real AudioWorklet hands
      over the same samples is the manual pass above: nothing in Node or jsdom
      runs an audio thread.

## v0.0.253 delta – each step says what its note is, and why

- [ ] Playing, open the melody's step grid and hover a lit step: the tooltip
      names the note, its role against the chord and its source, for example
      "E4 (its third — from the motif, transposed)". The same words are the
      step's screen-reader label. Try the bass and the arp too.
- [ ] The grid's legend says that hovering tells you what each note is.
- [ ] Automated: page-boot (every engine source has words; a driven note's
      title and label carry role and source) and tutorial-smoke.

## v0.0.254 delta — opt-in saturation (Drive, master and track)

- [ ] Any piece, playing: Advanced → Sound → more shows a Drive dial beside
      Reverb tail, reading "Off". Every voice editor's feel row has its own
      Drive dial, also "Off". At Off nothing about the sound has changed.
- [ ] Turn the master Drive up slowly from Off while it plays: the mix warms
      and thickens; there is no click, thump or jump in level as it engages
      (it fades in over ~0.15 s), and the overall level stays roughly where
      it was as it rises. Back to Off fades it out the same way.
- [ ] One track's Drive (the bass is easiest to hear): only that track
      changes; the others are untouched. Back to Off, same fade.
- [ ] Drag either Drive dial sideways: it does not spread, and the line under
      the dials says why (a wandering drive would pump the tone).
- [ ] Share a link with a Drive set, open it in a fresh tab: both Drive
      values arrive. Load a preset afterwards: its Drives read Off again.
- [ ] Recipe: with a Drive set the recipe names "Master drive" / "<Track>
      drive"; at Off it names neither.
- [ ] Automated: `node tests/saturation-smoke.mjs` (the whole graph is
      identical at 0; a 4x/2x waveshaper beside the original wire above 0;
      the compensation law re-measured off the curve the node holds; every
      move a setTargetAtTime with no step or disconnect) and page-boot (both
      dials reach the ENGINE, and 0 clears). The level and harmonics table in
      docs/engine-v2-contract.md § Opt-in saturation is measured on real Web
      Audio.

## v0.0.257 delta — the Vowel filter

- [ ] Pad → Warm editor → Type to Vowel. The row shows Type, Vowel, Resonance —
      no Cutoff, no Env amount. The Vowel readout prints letters ('a', 'a~e').
- [ ] Sweep Vowel u → i on a held chord: the vowel moves; nothing clicks; nothing
      gets LOUDER than Low-pass was (it is quieter — the formants remove energy).
- [ ] Resonance up: the vowel sharpens and whistles; down: it blurs.
- [ ] The words under the dials say "A vowel filter on ‘a’", no Hz.
- [ ] Spread the Vowel dial (o–e): the vowel walks bar by bar.
- [ ] Type back to Low-pass: Cutoff and Env amount come back with their values.
- [ ] Automated: `node tests/vowel-filter-smoke.mjs` (registry, bank built at the
      table, position law, unity law, automation order, words), voices-smoke's
      two vowel extremes, automation-order-smoke's vowel pass, and page-boot's
      dial fixtures (a hidden Vowel cell beside every Type dial).

## v0.0.285–286 delta — the first real-browser sweep (2026-10-30)

Thirty-odd faults found by driving every area in a headless Chromium (and
WebKit) on the Mac test account; each has a drive in `tests/` that was red
before its fix (the table under "The browser drives" lists them). The manual
pass only needs the ones a person would notice:

Transport and timers
- [ ] Playing, open a track's step grid and Pause mid-bar: the lit step stays
      where it is (it used to run on to the end of the bar). Resume: it moves
      on from that step, not from the next barline.
- [ ] Earbud or keyboard pause key on a piece already held: nothing happens —
      it stays held and keeps its place. The play key resumes it.
- [ ] Timers: press 15 min, then Esc — the popover closes (focus stayed inside
      it). The same after Set alarm and after either Cancel.
- [ ] Custom sleep: type 99999 and Start — the chip counts down from 12:00:00.
      The field says 1–720 and the ⓘ says a larger number is held to 720.

Phone (390 wide or narrower; an iPhone SE/8 height too)
- [ ] Nothing pans sideways: the processor readout ("Auto (med) · …") takes a
      line of its own under 560px, and with an editor open the step grid's
      ×2 / ÷2 / Triplets row wraps rather than hanging past the edge.
- [ ] Create popover on a 640px-high screen: it scrolls itself — the Write
      rows and the Words button are reachable — and the page under it stays
      put.
- [ ] An ⓘ inside that popover opens its box on screen, under the ⓘ and inset
      like the popover; the ⓘ is still there to close it.
- [ ] Every ⓘ and the step grid's lane move/remove buttons are at least 24px
      square (WCAG 2.5.8).
- [ ] Melody or Texture editor: "Octave wander" and "Passing notes" no longer
      draw over each other (those two cells are wider; the row wraps).
- [ ] iPhone Safari: Record while playing, stop — the file is
      `ambi4-<time>.m4a` and the phone opens it (section 12).

Tour and help
- [ ] The header's ? button opens the tour; Esc with focus still on it closes it (it used to
      need focus inside the panel). The ? KEY opens Keyboard shortcuts, not the tour.
- [ ] The tour's Create step rings the orange piano ICON, not an invisible
      box.

Storage and links
- [ ] Private window, "No thanks", then Save a preset: listed, and the line
      under the dials says it is for this visit only and that a share link
      keeps it anywhere (section 9). Save voice and Save genre say it is for
      this visit only and that a link made while it is in use carries it; Save
      layout says only that it is for this visit (no link holds a layout;
      v0.0.303).
- [ ] Consented window, fill the store (DevTools console:
      `for (let i = 0; ; i++) localStorage.setItem('x' + i, 'y'.repeat(1e6))`
      until it throws), then move a dial: the line under the dials says the
      change lasts this visit only and why (full, or a private window). Save a
      preset: it says the preset is listed for this visit only. Save a voice:
      the line says Not saved on this device. Pin a dial: the same Not saved
      on this device wording. Move the dial again: no second line (one per streak).
      Reload with the store still full and touch nothing: no line at all.
      Remove the junk keys afterwards.
- [ ] Consented window with a setup of your own: open someone's share link in
      the same browser, do not Save, then open `/` plain — your own setup is
      back. The link's setup reaches the store only when you Save.
- [ ] A share link whose origin is a factory preset (load Deep Focus, move a
      dial, Share, open the link): boots with no console error.

Voices
- [ ] Edit Warm on the pad, pick Glass, Move on, then raise the pad's Voice
      chance until it wanders back onto Warm: it plays the FACTORY Warm; the
      edit waits under Edited until you pick it.
- [ ] Add track "Bass", then "Lead" twice: Bass and the second Lead are refused under
      the box (a built-in track has it / you already have it), and no row is added.
- [ ] Add track "Lead", edit its voice, remove the track, Add track "Lead"
      again: its picker shows no "· edited" draft.
- [ ] Pick a genre, then "No genre", then another genre: no leave-guard for
      voices nobody edited.
- [ ] Voice chance: drag it to a span, then double-click it back: it reads
      Auto (not 0%), and the engine holds Auto.

Structure, chords, Write
- [ ] Custom structure: change a block's letter — the instrument buttons'
      tooltips name the new section at once.
- [ ] Block title: type 30 characters and leave the box — it shows the 24 the
      engine kept.
- [ ] Chords box: type "i xyz III" — the loop stays as it was and the hint
      names xyz as not a chord this scale can play; in a five-note scale "vii"
      is refused with the scale's reach named; sixteen chords say only the
      first eight were kept.
- [ ] Write → Melody: "C4 X E4" reports X as not understood (with note-name
      examples), not as past the eight-bar cap. With the grid at ×2 (quavers)
      "C4 D4 E4 F4" lands one note per beat in ONE bar.
- [ ] Write → MIDI file with two tracks of notes: the report says both landed
      on this one grid; the ⓘ says every track's notes are merged.

## Accessibility delta — focus returns, quiet clocks (2026-11-06)

- [ ] Screen reader on. Back to factory with three or more changes: Cancel,
      Esc and Go each close the confirmation with focus on the button that
      opened it — or, when Go hid that button, on the genre picker; never on
      the page.
- [ ] A voice picker's New…: Close, Esc and picking a voice put focus back on
      that picker. Edit → Pool…: Cancel, No pool, Done and Esc put it back on
      Pool…. The leave-guard's Move on and Keep editing put it back on the
      voice picker.
- [ ] Start a 15-minute sleep timer: the reader says "Sleep timer set: 15
      minutes" once, not the countdown every second. Record and Save as WAV
      say "Recording" / "Saving as WAV" once and then the result; the clocks
      still tick on screen.
- [ ] Tab to a dial's readout: it is read as "<dial>: 68%, type a value".
- [ ] VoiceOver, moving with VO+arrows and not Tab: each dial is a group
      with its name, holding a slider, then its number button, then (on a
      spread dial) its tiny dials. All of them are reached.
- [ ] Set the browser's text size to 200%: every label and number on the
      page doubles, nothing overlaps at 1280 wide or on a phone.
- [ ] While playing, focus a spread dial whose walk moves: its value is read
      as "from X to Y, drifting" and is not re-read as "now" changes; Tab
      away and back, the line under it still shows "now".
- [ ] Automated: `node tests/page-boot.mjs` (the 2026-11-06 a11y block).

## The Recipe sheet (2026-12-23)

- [ ] Play Synthdrive and press Recipe, beside Rules: the sheet names Tempo,
      Root, Scale and the chords, then each instrument, with what plays first
      and "more" beside each heading.
- [ ] Press a line under Bass's more, Filter Cutoff say: the sheet closes, the
      Bass editor opens, and that dial is centred, flashing and focused. The
      music does not change.
- [ ] Copy as text, then paste into a note: the whole sheet, folded or not.
- [ ] Follow the tour's chapter "Rebuild Synthdrive by hand" as far as the pad
      and the bass: each line's name is the name on the control it sends you to.
- [ ] On a phone the sheet fills the width, scrolls by itself, and long lines
      (the kit's steps) wrap inside it.
- [ ] Automated: `node tests/recipe-sheet-page.mjs`, `tests/recipe-sheet-drive.mjs`.

## Polish delta — Glue, Drive and Tone on the master

- [ ] Any piece, playing: Advanced → Sound → more ends on three dials side by
      side — Glue ("Off"), Drive ("Off") and Tone ("Flat"). At those values
      nothing about the sound has changed.
- [ ] Glue up slowly from Off on a busy piece: the loud moments come down and
      the mix sits closer together; quiet passages keep their level. No
      click, thump or level jump as it engages (it fades in over ~0.15 s).
- [ ] Tone left: darker and fuller; right: brighter and lighter; back to the
      middle reads "Flat" and sounds as it did. No click while sweeping.
- [ ] Drag Glue or Tone sideways: neither spreads, and the line under the
      dials says why (a wandering squeeze or tilt would pump the tone).
- [ ] Share a link with Glue and Tone set, open it in a fresh tab: both
      arrive. Load a preset afterwards: Glue reads Off and Tone Flat again.
- [ ] Recipe: with them set it names "Master glue" / "Master tone"; unset,
      neither.
- [ ] Automated: `node tests/polish-smoke.mjs`, `tests/polish-render.mjs`
      (the table in docs/engine-v2-contract.md § Polish), page-boot (both
      dials reach the ENGINE, a link carries them under schema 6 and an
      arriving one sets both dials, 0 clears, a spread is refused out loud),
      and `tests/audio-reference.mjs` unmoved.

## First two minutes delta — by ear, by keyboard, on a slow phone

- [ ] Keyboard, a fresh page: the first Tab draws "Skip to the dials" at the
      top left; Enter lands on the Simple tab, and the next Tabs are the dials.
- [ ] iPhone, VoiceOver on (Settings → Accessibility → VoiceOver). Swipe right
      through the page: each button and dial is spoken once, its explanation as
      a hint after it, not again as a paragraph of its own.
- [ ] Same, rotor on Headings: Ambi4, Transport, Oscilloscope and piano roll,
      Dials, Factory presets.
- [ ] Same, double-tap Play: "Playing" once, then only the music. Leave it for
      two minutes: it says nothing more by itself.
- [ ] Same, double-tap ?: the tour's first step is read, and swiping right
      reaches Next. Next reads the new step.
- [ ] Same, a dial: swipe up and down moves it. Whether swiping reaches the
      number beside it ("type a value") is worth noting either way: it sits
      inside the dial, and VoiceOver may treat the two as one.
- [ ] Windows, Settings → Accessibility → Contrast themes → any: the open tab,
      a pressed switch and lit steps are still told apart.
- [ ] A phone on mobile data, a private window: "Loading the generator…" shows
      until Play appears. Load it a second time: near instant.
- [ ] Automated: `tests/first-minutes-a11y-page.mjs`, `tests/site-head-smoke.mjs`
      (preloads and caching), `tests/first-minutes-access-drive.mjs`.
