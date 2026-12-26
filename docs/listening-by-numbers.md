# A listening review by numbers

Nobody who builds Ambi4 inside its test container can hear it. This is the nearest a machine gets: every genre and
every factory preset is played by the real engine, and what it plays is counted. It finds things that are plainly
wrong (an instrument nobody can hear, a silence, a clash). It cannot say whether the music is any good.

Measured on 27.0 beta 3, December 2026, with the fixes below shown as before → after.

## Running it

```
node scripts/listening-by-numbers.mjs --seeds 1 --minutes 3     # the notes: about a minute on an idle machine
node scripts/listening-by-numbers.mjs --tracks --json out.json  # three seeds, five minutes each, every track
node scripts/listening-by-numbers.mjs --audio --only lofi-beats --seconds 45
```

- **The notes pass** needs only Node. The engine runs against a silent stand-in for Web Audio, and its own note, chord
  and bar events are read.
- **The sound pass** (`--audio`) renders real audio through the npm package `node-web-audio-api`, which is not a
  dependency of this repo. Install it anywhere and put its folder in `AMBI4_WEB_AUDIO`. Allow ten to thirty seconds
  of processor time per piece. It was checked against headless Chromium on Acid Jazz: every band agreed within 2 dB.

## What is measured

- **Events a second**: every note and drum hit.
- **Likeness**: how close a bar in the second half comes to its nearest earlier bar (1 is an exact copy), texture left out.
- **Chord changes a minute**.
- **Rub**: seconds in each minute that two notes a semitone or minor ninth apart sound together. A major seventh chord
  in an inversion that puts the seventh beside the root counts, so some is normal.
- **Own voice**: the share of notes each track plays on the instrument the genre or preset names, averaged over tracks.
- **LUFS, LRA**: integrated loudness (ITU-R BS.1770) and loudness range (EBU Tech 3342).
- **Crest**: peak over RMS, dB. **Tilt**: the slope of the spectrum from 100 Hz to 4 kHz, dB per octave.
- **Phone**: how much quieter the piece is once everything under about 300 Hz is taken away, LU. The 300 Hz is our
  assumption about a small speaker.
- **Under bass**: how far the loudest of the chords, tune and arp sits below the bass, LU, dry.

The script also prints first notes, gaps, pitch ranges, repeated bars, six frequency bands, stereo width and the
loudness of the first thirty seconds.

## The numbers

Acid Jazz's sound is beta 5's. Notes: three seeds of five minutes. Sound: the first 45 seconds of one seed, so a single LRA or LUFS figure can move
by a few units with the draw. For Breathe and Far Rain only the chord count has a before. Compare the sound columns between pieces only when they differ a lot.

| Piece | Events/s | Likeness | Chords/min | Rub s/min | Own voice | LUFS | LRA | Crest | Tilt | Phone | Under bass |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Acid Jazz | 15.4 → 15.6 | 0.70 → 0.69 | 15.5 → 15.2 | 4 | 34% → 100% | -25 | 5 | 12 → 14 | -11 → -10 | -15 → -13 | 10 → 11 |
| Ambient | 1.0 → 1.1 | 0.79 → 0.78 | 1.1 | 1 | 23% → 100% | -25 | 3 | 15 → 13 | -7 | -5 → -4 | - |
| Bossa | 17.4 → 18.7 | 0.85 | 14.0 → 14.4 | 10 → 11 | 44% → 100% | -24 → -27 | 3 → 2 | 20 → 21 | -10 → -9 | -10 → -16 | 4 → 13 |
| Cinematic | 2.2 → 2.1 | 0.66 | 2.5 | 3 → 2 | 55% → 100% | -26 → -25 | 6 → 3 | 12 → 10 | -7 → -3 | -18 → -11 | 12 → 10 |
| Deep House | 12.4 → 12.1 | 0.88 → 0.86 | 17.7 → 17.8 | 0 | 41% → 100% | -26 | 2 → 3 | 16 | -10 → -12 | -15 → -17 | 12 → 13 |
| Downtempo | 8.6 | 0.76 | 12.0 → 11.0 | 6 → 7 | 47% → 100% | -24 → -27 | 6 → 4 | 12 | -10 | -22 → -15 | 17 → 10 |
| Lofi Beats | 7.0 | 0.79 → 0.81 | 9.3 | 10 → 11 | 36% → 100% | -24 → -25 | 6 → 5 | 12 → 13 | -10 → -11 | -24 → -17 | 21 → 13 |
| Minimalism | 7.8 → 7.0 | 0.62 → 0.63 | 2.3 | 5 | 36% → 100% | -25 | 4 | 11 → 13 | -11 → -10 | -20 → -14 | 17 → 12 |
| New Age | 3.4 → 3.1 | 0.73 → 0.71 | 6.9 → 6.6 | 3 | 43% → 100% | -23 → -24 | 7 → 4 | 11 | -9 → -8 | -23 → -15 | 18 → 12 |
| Soul Groove | 12.8 → 12.5 | 0.67 → 0.69 | 10.8 → 14.2 | 11 → 12 | 28% → 100% | -23 → -24 | 5 → 6 | 12 → 13 | -10 | -16 → -17 | 16 → 14 |
| Synthdrive | 9.8 | 0.80 | 12.2 | 5 | 45% | -24 | 5 | 20 | -9 | -9 | 12 |
| Machine Tools | 9.0 | 0.86 | 2.6 | 0 | 41% | -25 | 5 | 21 | -9 | -8 | 14 |
| Deep Focus | 3.5 | 0.98 | 10.8 | 0 | 90% | -23 | 4 | 15 | -11 | -16 | 9 |
| Open Plan | 0.7 | 0.55 | 9.6 | 0 | 100% | -26 | 15 | 16 | -2 | -3 | - |
| Glass Office | 2.2 | 0.60 | 11.1 | 0 | 68% | -26 | 8 | 18 | -1 | -2 | - |
| Long Read | 1.4 | 0.91 | 12.9 | 0 | 55% | -31 | 10 | 18 | -7 | -2 | - |
| First Light | 9.7 | 0.52 | 11.3 | 0 | 70% | -23 | 7 | 11 | -10 | -21 | 21 |
| Push | 15.2 | 0.70 | 16.4 | 1 | 82% | -23 | 2 | 18 | -8 | -10 | 7 |
| Sketchbook | 7.7 | 0.35 | 10.1 | 20 | 32% | -25 | 4 | 13 | -11 | -12 | 9 |
| Night Shift | 2.4 | 0.67 | 8.9 | 0 | 71% | -24 → -22 | 4 → 11 | 12 → 10 | -10 → -13 | -16 → -18 | 13 → 16 |
| Wind Down | 1.3 | 0.82 | 10.7 | 0 | 61% | -23 | 6 | 9 | -10 | -18 | 13 |
| Breathe | 0.4 | 0.50 | 6.6 → 0.2 | 0 | 79% | -29 | 10 | 17 | -7 | -7 | - |
| Far Rain | 0.8 | 0.54 | 7.5 → 0.2 | 0 | 100% | -42 | 8 | 18 | -9 | -4 | - |
| Dawn Song | 0.7 | 0.55 | 9.2 | 0 | 100% | -37 | 22 | 19 | 8 | -0 | - |

## What stood out, worst first

1. **Hidden genres lost their own instruments** (fixed). With no Voice rule, a track's Randomness swaps its voice for
   any other in the bank, one draw a bar. Over five minutes the average hidden genre spent under half its notes on the
   instruments it names; Lofi Beats' worn-tape tune was on tape for 4-19% of its notes. Each of those tracks now has a
   Voice rule whose Pool holds its one voice. Synthdrive (45%) and Machine Tools (41%) do the same and are untouched.
2. **Chords and tunes buried under the bass** (fixed in seven genres). In Lofi Beats the soft-key chords were 22 to 25 LU
   under the sub bass, so on a phone the piece almost vanished. Levels of the buried tracks went up in Lofi Beats,
   Downtempo, New Age, Cinematic, Minimalism and Soul Groove; the bass was not touched. Acid Jazz followed
   in beta 5: over three seeds its chords and tune went from 19-21 LU under the bass to 11-13, and the whole piece is
   as loud as it was (within 0.1 LU). The preset First Light (21 LU) remains.
3. **Silence after Play** (fixed in the engine). The pad could rest on a piece's first chord, when it is the only track
   allowed in. That was 40 of 576 starts (7%), lasting 1.7 to 9 seconds, in any piece whose pad has some Randomness.
4. **Presets that did not do what they say** (fixed). Breathe ("One chord") and Far Rain ("one low held chord") walked
   three or four chords. Breathe also skipped a whole nine-second breath now and then.
5. **A track that could not be heard** (partly fixed). Night Shift's tick measured about 60 dB under its bass. Its
   steps are now struck harder and use a lower tick; that brings it to about 40 dB under, still faint, because its
   Level is low.
6. **Beat-led genres opened without a beat** (fixed in five genres, beta 5). The kit was the last track in, at bar five:
   14 to 20 seconds in Lofi Beats. A track's Enters rule now says when it may come in. First beat over three seeds: Lofi
   Beats 5.5-7.8 s and Downtempo 5.1-6.8 s (after two bars), Soul Groove and Acid Jazz 2.1-2.8 s (after one), Deep House
   at once. Machine Tools still waits about 10 seconds; it is untouched.
7. **Everything is dark and bass-heavy.** Tilt is -9 to -12 dB an octave in most pieces, Synthdrive included, against
   about -5 in published records.
8. **Sketchbook rubs most**, 20 seconds a minute, and drifts furthest from its own instruments. It is meant to be
   unsettled, so it is reported, not changed.
9. **Machine Tools' arp, which is on, played nothing for three minutes in one seed of eight.** Reported, not changed.

Nothing repeats itself to death: apart from the presets built to stay still, few whole bars come back exactly. The
kit is steady: hits on the beat stay within 6 ms of their usual place, except in Sketchbook (12 ms).

## Which numbers have a reference

These have a published one:

- **Tilt**: 772 number-one singles average about -5 dB an octave from 100 Hz to 4 kHz
  ([Pestana and others, AES 2013](https://joshreiss.github.io/documents/2013/Pestana%20Ma%20Reiss%20-%20AES135.pdf)).
  A second study gives about -6 from 100 Hz to 10 kHz ([DAGA 2014](https://pub.dega-akustik.de/DAGA_2014/data/articles/000365.pdf)).
- **Loudness**: chart releases sit near -8 LUFS ([iZotope](https://www.izotope.com/en/learn/dance-electronic-analysis)).
  Ambi4 plays about 16 LU quieter on purpose, as something to work beside.
- **Loudness range**: rules of thumb, not a study: pop and rock 5 to 7 LU, EDM near 4
  ([Yamaha](https://hub.yamaha.com/proaudio/recording/what-is-loudness)); electronic songs measured from 3.7 to 15.2
  ([Auphonic](https://us.auphonic.com/blog/2019/08/19/dynamic-range-processing/)).
- **Tempo**: production guides, not measurements. Every genre with a source overlaps it.
  - Lofi Beats 58-88, against 70-90 ([MasterClass](https://www.masterclass.com/articles/what-is-lofi-explained)) and
    60-80 ([ModeAudio](https://modeaudio.com/magazine/lofi-hip-hop-5-production-essentials)). Its seventh chords, late
    swung drums and constant hiss are what those guides describe.
  - Deep House 116-124, inside house's 115-130, and Machine Tools 122-132, inside techno's 120-160
    ([Soundtrap](https://soundtrap.com/content/blog/everything-about-song-bpm)).
  - Bossa 112-140, inside 100-160 ([Soundbrenner](https://www.soundbrenner.com/blogs/articles/bossa-nova-rhythm)), and
    nearly unswung, as [MusicRadar](https://www.musicradar.com/how-to/how-to-program-and-transfer-authentic-bossa-nova-beats)
    has it.
  - Downtempo 68-95, against 70-100 ([MixGraph](https://www.mixgraph.io/bpm-for/downtempo)).

- **When the beat enters**: a deep house template opens on the kick and bass
  ([Everand](https://www.everand.com/article/570171374/Track-Template-For-Deep-House), read as a search summary, not in
  full). We found no page worth citing for the other four; their one or two bars are our own choice.

Everything else in the table is only a comparison between our own pieces: events, likeness, chord changes, rub, own
voice, phone and under-bass. So are all the tempos of Acid Jazz, Ambient, Cinematic, Minimalism, New Age and Soul
Groove, for which we found no source worth citing.

## What numbers cannot judge

Whether a tune is worth hearing twice, whether a groove feels good, whether a piece sounds like its name, whether a
clash is a mistake or the point, and whether the rebalanced genres are now better or only louder in the middle. A
person has to listen.
