# Ambi4.work
## Ambience for Work
Customisable endless music generated just for you, to help you work — the generator lives at `/`.

## What the generator does
Everything runs in your own browser: the engine, the voices and the analysis. Some of what you can do with it:

- **Every track works the same way.** Pad, bass, melody, arp, texture, the kit and tracks of your own (tuned or kit): each with a voice, a level and an editor of dials. Drag a dial sideways and it spreads into a range the music wanders inside, with a live pointer showing where it is now. A spread dial grows a tiny dial in its corner saying when it moves: every bar, chord or section, or never. Under an editor's **more**, hand that movement to a slow wave, a macro or any other dial: Reverb opening as Complexity rises, say.
- **Play along.** Musical typing, a MIDI keyboard, or the on-screen keys and drum pads on a phone or tablet. Turn on **Jam** and the band follows you like a live band would: play any chord, in the key or not, and the whole band moves to it on the next beat, building or thinning with how hard and how much you play. Stop for two bars and it goes back to its own chords. A wind controller such as a Roland Aerophone works too: Jam follows your breath and bends, and under **more**, set **Listens for** to **A melody** and the band harmonises your line. **Follow my tempo** and **Follow my key** (both off until you turn them on) let the band drift toward your pace a little each bar, and change key at the next section when your line sits clearly in another one.
- **Write it yourself.** Type a chord loop, then **Write a tune over these chords** onto any tuned track. **Tap a rhythm** onto the built-in kit or a kit track of your own. Texture has an opt-in step grid too.
- **Every genre can be rebuilt by hand.** A genre's Rules show everything it draws from: tempo, metres, modes and their stand-ins, weighted chord loops (from the scale, or as written, so VI7b9 and bII7 sound as they say) or a song form such as a 12-bar blues whose chords a few rules make afresh each time round, kit patterns, the bass's syncopation, articulation and pocket, how often it walks, or one bar it repeats as an acid line does, and each track's line-up, with the voices it may play and how often each. **New genre, from blank** (in the genre list) opens those Rules on an empty genre; each change plays as you make it and Save genre keeps exactly what you entered. To send someone a blank one, add `#new-genre=Their name` to the address. **Recipe**, beside Rules, does the same for the piece in play: every rule and dial in order, each line a link to its control, with Copy as text.
- **See why each note was chosen.** Hover a lit step in a grid and its tooltip says what the note is against the chord and where it came from (the motif, a passing tone, leaning into the next chord).
- **Keep what you hear.** **Record** saves a compressed audio file and **Save as WAV** an uncompressed one (up to 10 minutes), both on your device: press to start, press again to stop and save. **Save or share** keeps the setup itself on your device, or copies a link that opens it anywhere; its **more** puts every preset, voice, genre and layout you have saved into one file, and opens that file here or on another device, adding what is missing and replacing nothing.
- **Match a sample.** Choose a sound file or record a note from the microphone, and the editor sets the closest synth voice on that track (or one drum on the kit). The sample is measured in the browser and then dropped: never kept, played back or uploaded.
- **Opt-in voices and tone.** Plucked string (a modelled string), Electric piano (modelled, with a dial for each of its parts), Drawbar organ (nine drawbars, percussion and a rotating speaker), Electric guitar, Pulse bass and Sync lead run on an AudioWorklet; a Vowel filter type sweeps u–o–a–e–i; **Drive** adds gentle saturation on the master and on any track, and **Polish** adds **Glue** (a gentle bus compressor) and **Tone** (a tilt from dark to bright) on the whole mix. No genre or preset turns these on for you.
- **Help where you look.** Every section has an ⓘ: hover to peek, click to keep it open. On wide screens it opens in the tutorial panel beside the controls.

## Get involved
1. Install Node.js 22.12 or newer (Astro 7 refuses to build on anything older; `.nvmrc` and `.node-version` both pin the major)
2. Fork this
3. `npm install` then `npm run dev` to open your local development server
4. See changes you make live in your local development server
5. Send a pull request

## License
[AGPL-3.0](LICENSE) — © 2024–2026 andeye Ltd. Run it, read it, fork it; if you serve a modified version, share your changes. The audio you make with Ambi4 is not covered by the AGPL: see the additional permission in [LICENSE-AUDIO.md](LICENSE-AUDIO.md).
