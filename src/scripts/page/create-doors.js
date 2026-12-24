/**
 * The Create doors: blank slate, help me start, strip a layer, and every way of
 * writing notes in (typed, sung, tapped, fitted, imported). A part of the generator
 * page (src/pages/index.astro), fetched after the page is usable; `page` is what the
 * page lends it.
 */

export function createCreateDoors(page) {
  // Never reassigned on the page, so taken once. What the page can reassign is
  // read as page.<name> each time.
  const {
    isPercussiveTrack, pitchName, voiceSetOf, laneSlotsForBeats, OPT_GRID_TRACKS, PUBLIC_GENRES, genreBySlug,
    MOODS, moodOf, DEFAULTS, rangeMid, clamp, engine, engineCaps, compileGenreParams, persistSettings,
    releaseLinkHold, timeSignatureSelect, chordLengthSelect, activateTab, syncTrackStateUI, revealFoldFor,
    describe, infoButton, PROGRESSION_MAX, currentScale, progressionSeedSlots, NUMERALS, slotToNumeral,
    commitProgression, parseNoteNameToMidi, trackStepBeats, stepsPerBarFor, pulseStartsFor, openEditors,
    renderVoiceEditor, startPlayback, clearGenreTag, playAlongTrack, captureButton, playAlongTarget,
    canCapture, captureState, playAlongOpen, setPlayAlongUI, adoptEngineSequencers, endCapture, setPlayAlong,
    presetName, loadParamsSnapshot, clearEnginePatches, buildBlankParams, syncUIFromSettings,
  } = page;

  // ---- v0.0.85: the Create doors (owner item 96) -----------------------
  const createBlank = document.getElementById('create-blank');
  const createSeed = document.getElementById('create-seed');
  const guidedTip = document.getElementById('guided-tip');
  const composeChords = document.getElementById('compose-chords');
  // His guided-start: name what a genre's composers usually start with.
  const GENRE_START_WITH = {
    synthwave: 'Start with the chords, then the bassline against them.',
    'techno-tools': 'Start with the drums — a kick pattern first, then the bassline locked to it.',
    'deep-house': 'Deep house starts with the drums and the bassline, chords after.',
    'lofi-beats': 'Lofi starts with the chords, drums brushed in after.',
    downtempo: 'Downtempo usually starts with the drums and the bass together.',
    minimalism: 'Minimalism starts with one small repeating cell — the arp is the natural first instrument.',
    ambient: 'Ambient starts with the pad or the texture — the air before any note.',
    'soul-groove': 'Soul starts with the chords, and the bass answers them.',
    bossa: 'Bossa starts with the chords and their rhythm.',
    'acid-jazz': 'Acid jazz starts with the bassline.',
    cinematic: 'Cinematic writing starts with the pad — the bed everything else sits on.',
    'new-age': 'New age starts with the pad.',
  };
  if (createSeed) {
    for (const genre of PUBLIC_GENRES) {
      const option = document.createElement('option');
      option.value = genre.slug;
      option.textContent = genre.name;
      createSeed.appendChild(option);
    }
  }
  // The REAL blank (his 103: "blank slate isn't working… still have
  // massive reverb and delay"): the same full snapshot the Advanced
  // Blank-slate button loads — tracks off, grids cleared, no genre, FX
  // zeroed — not a stub that only switched states off.
  createBlank?.addEventListener('click', () => {
    clearEnginePatches();
    loadParamsSnapshot(buildBlankParams());
    clearGenreTag();
    releaseLinkHold();
    presetName.value = '';
    if (guidedTip) {
      guidedTip.textContent =
        'Silence, genuinely: instruments off, grids cleared, FX zeroed, one chord, and every '
        + 'tuned instrument on a plain single-oscillator sound with the filter open. Build up from here.';
    }
  });

  // Zero one layer at a time, so ANY preset can be the source.
  // AUDIT FIX (critical 1): the snapshot base is the PAGE's settings —
  // the user's own ask-values — never engine.getParams(). The engine's
  // tree holds what we SENT it: power-scaled texture/arp levels, the
  // tier-capped reverb tail, walked positions for every spread global.
  // Round-tripping that baked the Eco tier's half-level into stored
  // settings (halving again on every press) and collapsed spans to
  // wherever the walk happened to sit. settings also already carries
  // origin/genreRules/genreKitClean, so no provenance rescue is needed.
  const zeroWith = (mutate, said) => () => {
    const p = structuredClone(page.settings);
    mutate(p);
    loadParamsSnapshot(p);
    if (guidedTip) guidedTip.textContent = said;
  };
  // Every sequencer of a track, not just the first: `t.sequencer` is an
  // ALIAS of `t.sequencers[0]`, so clearing it alone left bars 2+ of a
  // multi-bar (typed/chained) track playing under a tip that said the
  // grids were cleared.
  const eachSequencer = (t, act) => {
    const list = Array.isArray(t.sequencers) && t.sequencers.length ? t.sequencers : [t.sequencer];
    for (const seq of list) { if (seq) act(seq); }
  };
  const clearSequencerSteps = (seq) => {
    const clearLane = (lane) => lane.forEach((step) => { step.on = false; });
    if (Array.isArray(seq.steps)) clearLane(seq.steps);
    else Object.values(seq.steps).forEach(clearLane);
  };
  document.getElementById('zero-voices')?.addEventListener('click', () => {
    // v0.0.143: the delete below is on the PAGE's settings, and the engine
    // MERGES patches — so before this version "patches cleared" cleared
    // them on screen while the engine went on playing what it already had.
    // The engine now takes null as "drop it", and this is the button whose
    // whole job that is.
    clearEnginePatches();
    zeroWith((p) => {
      for (const [id, t] of Object.entries(p.tracks || {})) {
        if (DEFAULTS.tracks[id]?.voice) t.voice = DEFAULTS.tracks[id].voice;
        if (p.patches && p.patches[id]) delete p.patches[id];
      }
    }, 'Voices back to stock, patches cleared. Everything else kept.')();
  });
  document.getElementById('zero-chords')?.addEventListener('click', zeroWith((p) => {
    // An array, not a string: the engine's seed sanitiser rejects a
    // bare string whole (audit major #5), which made this button a no-op.
    p.harmony = { ...(p.harmony || {}), seed: ['I'] };
  }, 'One chord: the loop is just I now. Everything else kept.'));
  document.getElementById('zero-notes')?.addEventListener('click', zeroWith((p) => {
    if (p.arp && Array.isArray(p.arp.steps)) p.arp.steps = p.arp.steps.map(() => false);
    for (const [id, t] of Object.entries(p.tracks || {})) {
      // A kit is a kit by its family, not its id: a user percussive
      // track is a Rhythm, and Strip notes must leave it alone.
      if (isPercussiveTrack(id) || !t.sequencer) continue;
      eachSequencer(t, (seq) => {
        seq.mode = 'manual';
        clearSequencerSteps(seq);
      });
    }
  }, 'Melodic grids cleared and set to Manual. Rhythms and chords kept.'));
  document.getElementById('zero-rhythms')?.addEventListener('click', zeroWith((p) => {
    p.swing = 0;
    // Every kit, the user's own as well as the built-in one.
    for (const [id, t] of Object.entries(p.tracks || {})) {
      if (!isPercussiveTrack(id) || !t || !t.sequencer) continue;
      eachSequencer(t, (seq) => {
        seq.mode = 'manual';
        clearSequencerSteps(seq);
      });
    }
  }, 'Drum grids cleared, swing straight. Notes and chords kept.'));
  document.getElementById('zero-fx')?.addEventListener('click', zeroWith((p) => {
    p.reverbTail = 0.5;
    p.patches = p.patches && typeof p.patches === 'object' ? p.patches : {};
    for (const [id, t] of Object.entries(p.tracks || {})) {
      if (typeof t.voice !== 'string') continue;
      p.patches[id] = {
        ...(p.patches[id] || {}),
        [t.voice]: {
          ...((p.patches[id] || {})[t.voice] || {}),
          sends: { reverb: 0, delay: 0 },
        },
      };
    }
  }, 'Dry: room to its smallest, every send to zero. Notes untouched.'));

  // The instructions live in the ⓘ, not the panel (his rule).
  {
    const createInfo = document.getElementById('create-info');
    if (createInfo) {
      infoButton(
        createInfo,
        'Create',
        'Two doors. START: Blank slate silences and empties everything \u2014 instruments off, grids cleared, no genre, FX zeroed \u2014 so what follows is entirely yours (a step you tap on a silent instrument switches it on, and a line, a beat or words you type start the piece if nothing is playing). Help me start asks what you want to make and names what that genre\u2019s composers usually start with. Voices from\u2026 borrows a genre\u2019s instruments without playing a note. Strip a layer takes ONE layer away \u2014 voices back to stock, chords to one, melodic notes, the drum pattern, or the FX \u2014 and keeps the rest, so any preset or genre can be your starting material. WRITE: choose what to write and only that row opens. Melody writes note names straight onto any tuned instrument\u2019s grid \u2014 each plays exactly the note you name (C4 E4 G4, dash holds, dot rests). The texture has no grid until you write one: a line written onto it gives it one, and it plays your notes instead of drifting. Chords takes roman numerals typed straight in (I vi IV V) \u2014 Write it makes them the chord loop and switches the pad on \u2014 and Chord editor opens the editor; once an instrument carries a tune \u2014 typed, sung, imported or drawn \u2014 Fit chords to the tune appears beside it and writes the chord loop that fits, notes on the beat deciding each bar\u2019s chord and notes between passing. The other way round, Write a tune over these chords writes a melody over whatever chord loop is set \u2014 typed, edited or a genre\u2019s \u2014 onto the instrument you pick, in its own register: chord tones on the beats, a step at a time between them, rising and falling over each four-bar phrase, ending on the home note when the last chord holds it, as busy as Complexity says. Press it again for another tune over the same chords; every note is an ordinary step you can drag. Beat writes drums onto the kit grid, one token per step (K kick, S snare, H hat, two letters together for both at once, . a rest, | a bar break; CAPITALS hit hard and lower case is a ghost note). Words \u2014 lyrics, a line at a time, like a poem \u2014 and the app reads the METRE out of them and writes a melody on whichever instrument you point it at: one note per syllable, the stressed syllables on the beat, the pitches from your chords. English stress is guessed at, not looked up, so it is sometimes wrong \u2014 every note it writes is an ordinary step you can drag. Tap a rhythm turns Space into a drum and writes your taps into the grid of the kit you pick \u2014 the built-in one or one of your own; the raw timing is kept, so once there is a take Re-fit the last take appears and lands the same performance on a new time signature or tempo. MIDI file brings in a phrase composed elsewhere. The panel remembers your last Write choice.'
      );
    }
    const followInfo = document.getElementById('follow-chords-info');
    if (followInfo) {
      infoButton(
        followInfo,
        'Follow my chords',
        'Follow my chords lets you choose the harmony with your hands. While it is on, the notes you hold down \u2014 on the computer keys, the on-screen keys or a MIDI keyboard \u2014 pick the chord of the piece\u2019s key that fits them best, and the band moves to it at the next bar line where a chord starts \u2014 never in the middle of a chord. Hold C E G in C major and you get C major; one note on its own gives the chord built on that note; notes that fit no chord leave the current one playing. Let go of every key and the piece carries on with its own chords. It only works while Keys is on, and not on the drum kit.'
      );
    }
    const jamInfo = document.getElementById('jam-info');
    if (jamInfo) {
      infoButton(
        jamInfo,
        'Jam',
        'Jam makes the band play along with you, the way bandmates would. While it is on, it listens to what you play \u2014 on the computer keys, the on-screen keys or a MIDI keyboard \u2014 chords or single notes: the notes you hold and the ones you played in the last bar name a chord of the piece\u2019s key, and pad, bass, arpeggio and melody play that chord from the next bar line. Change chord in the middle of a bar and the bass goes with you on the next beat, as a bassist would; the pad and the rest wait for the bar line. A chord played a moment before the bar line still counts for that bar: if the band had already planned it, the chord changes on the next beat, the old one fading out rather than stopping (listening for a melody, a bar already playing keeps its chord, and the change waits for the next bar line). Notes outside the key count against a chord rather than forcing one. How hard and how much you play moves the band too: loud, busy playing builds it up, soft and sparse playing thins it out, a little each bar and never far; the Energy dial\u2019s live mark shows where it has gone. Stop for two bars and the band goes back to its own chords. The line beside the button says what it heard, such as Following you: Dm7. Once Jam is on, Listens for chooses what it hears: Auto tells chords from a single line by itself; Chords waits for chords; A melody suits a wind or solo instrument, where the band harmonises your line, changes chord only when the line asks, and the line reads Harmonising you: Dm7. A wind controller such as an Aerophone also sends breath (as breath, expression or aftertouch: whichever it sends; a keyboard\u2019s expression pedal counts too): the band follows your breath, swelling as you blow harder, and a bent note is heard as well. Two more switches appear under it, both off until you turn them on: Follow my tempo moves the band toward your pace, a little each bar, and the Tempo dial shows where it has got to; it also leans the band\u2019s beat toward where you play it, if you sit a touch behind or ahead, by at most a fiftieth of a second a bar; Follow my key changes key at the next section when your line sits clearly in another key for several bars, and the line says so once, such as Jam: moved to G major. Turning the Tempo dial or the key yourself still works, and the band follows you from there; Undo takes back a change Jam made. It only works while Keys is on; Follow my chords, if it is also on, wins while you hold notes.'
      );
    }
    const typingInfo = document.getElementById('musical-typing-info');
    if (typingInfo) {
      infoButton(
        typingInfo,
        'Musical typing',
        'Your computer keyboard plays the selected track: z x c v b n m are one octave and q w e r t y u the next, black keys on the rows above, - and = shift octave. While Keys is on, a MIDI keyboard plays the same track the moment it is connected \u2014 nothing else to set up (Chrome and Edge; iOS Safari has no MIDI). On a touch screen the keys under the row play the same track \u2014 one note per finger, louder the lower you strike (or by pressure, where the screen or pen reports one); on the kit they are one pad per sound. Capture records the rhythm, velocity and note length you play into that track\u2019s step grid \u2014 pitches follow the piece\u2019s own harmony \u2014 and Undo puts the old grid back. Follow my chords turns it round: the notes you hold choose the piece\u2019s chords (its own \u24d8 says how). Jam goes further: the band follows what you play, chord and energy, as a live band would, and a wind controller\u2019s breath and bend reach it too (an Aerophone over USB or Bluetooth MIDI works as it comes).'
      );
    }
  }
  createSeed?.addEventListener('change', () => {
    const genre = genreBySlug(createSeed.value);
    if (!genre) return;
    const compiled = compileGenreParams(genre, (Math.random() * 0x7fffffff) | 0);
    const tracks = {};
    for (const [id, cfg] of Object.entries((compiled && compiled.tracks) || {})) {
      if (page.settings.tracks[id] && typeof cfg.voice === 'string') {
        tracks[id] = { voice: cfg.voice };
        page.settings.tracks[id].voice = cfg.voice;
      }
    }
    if (Object.keys(tracks).length) {
      engine.setParams({ tracks });
      persistSettings();
      syncUIFromSettings();
    }
    if (guidedTip) {
      guidedTip.textContent = (GENRE_START_WITH[genre.slug] ||
        'Start with whichever instrument pulls you.') +
        ' Voices are seeded; nothing plays until you switch an instrument on.';
    }
  });
  // Guided start, the fuller flow (owner item 96): "ask if people want to
  // produce a certain genre (possibly giving them a genre tree, with
  // other as final answer with most) then let them know which
  // instruments composers in that genre most commonly start with. That
  // would help the many people who simply don't know where to start."
  //
  // Two questions, never more: the MOOD (the grouping the genre list
  // already uses, so nothing new has to be learned) and then the genre
  // inside it, with "Something else" at the end of each level exactly as
  // he asked. Answering seeds that genre's voices and names the
  // instrument its writers start with — the same seed path the picker
  // uses, so the guided route is not a second implementation.
  const guidedTree = document.getElementById('guided-tree');
  const guidedQuestion = document.getElementById('guided-question');
  const guidedChoices = document.getElementById('guided-choices');

  function closeGuidedTree() {
    if (!guidedTree) return;
    guidedTree.hidden = true;
    if (guidedChoices) guidedChoices.innerHTML = '';
  }

  function askGuided(question, choices) {
    if (!guidedTree || !guidedChoices || !guidedQuestion) return;
    guidedTree.hidden = false;
    guidedQuestion.textContent = question;
    guidedChoices.innerHTML = '';
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary-button guided-choice';
      button.textContent = choice.label;
      button.addEventListener('click', choice.onPick);
      guidedChoices.append(button);
    }
    const first = guidedChoices.querySelector('button');
    try {
      first?.focus();
    } catch {}
  }

  /** Seed a genre's voices and say what its writers start with. */
  function guidedSeed(genre) {
    closeGuidedTree();
    if (!createSeed) return;
    createSeed.value = genre.slug;
    createSeed.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function askGuidedGenre(mood) {
    const inMood = PUBLIC_GENRES.filter((genre) => moodOf(genre).id === mood.id);
    const choices = inMood.map((genre) => ({
      label: genre.name,
      onPick: () => guidedSeed(genre),
    }));
    choices.push({
      label: 'Something else',
      onPick: () => askGuidedMood(),
    });
    askGuided(
      inMood.length
        ? `${mood.label}: which of these is nearest?`
        : 'Nothing is listed under that yet — pick another feel:',
      inMood.length ? choices : [{ label: 'Back', onPick: () => askGuidedMood() }]
    );
  }

  function askGuidedMood() {
    const moods = MOODS.filter((mood) =>
      PUBLIC_GENRES.some((genre) => moodOf(genre).id === mood.id));
    const choices = moods.map((mood) => ({
      label: mood.label,
      onPick: () => askGuidedGenre(mood),
    }));
    // His "other as final answer with most": the last choice does not
    // dead-end — it offers every listed genre at once, then the ways in
    // that need no genre at all.
    choices.push({
      label: 'Something else',
      onPick: () => askGuided('Any of these, or start from nothing:', [
        ...PUBLIC_GENRES.map((genre) => ({
          label: genre.name,
          onPick: () => guidedSeed(genre),
        })),
        {
          label: 'No genre — I will just play',
          onPick: () => {
            closeGuidedTree();
            if (guidedTip) {
              guidedTip.textContent =
                'Nothing seeded. Three ways in with no genre at all: Write \u2192 Tap a rhythm for a groove, '
                + 'Write \u2192 Chords for harmony, or the keys below for a tune.';
            }
          },
        },
      ]),
    });
    askGuided('What do you want to make? Pick the nearest feel:', choices);
  }

  document.getElementById('guided-start')?.addEventListener('click', () => {
    if (guidedTree && !guidedTree.hidden) {
      closeGuidedTree();
      return;
    }
    if (guidedTip) guidedTip.textContent = '';
    askGuidedMood();
  });

  // v0.0.110 — typed melody (his compose list: "type in notes/chords/
  // words"). One token per BEAT: a note name writes a PINNED step (the
  // v0.0.109 schema), a dash holds the note through the next beat, a
  // dot rests it. One bar per write — the grid's own span — and the
  // writer says what it wrote and what it dropped.
  // v0.0.134 (owner item 96: "MIDI file import is a compose option IMHO,
  // the assumption is that the user composed the MIDI in another app").
  // The file's notes land as PINNED steps on the chosen track's grid, at
  // the track's own resolution, chained bar by bar — the same machinery
  // typed melody uses, so an imported piece is as editable as a typed
  // one. Everything the import could not fit is REPORTED: a chord
  // collapsing to one note per slot is a fact about a step grid, not
  // something to hide.
  const midiInput = document.getElementById('compose-midi');
  const midiTrackSelect = document.getElementById('compose-midi-track');
  let midiModule = null;

  // v0.0.152 (his open item: "Start with ANY track, not a privileged few —
  // chords=pad, melody=melody, drums=percussion, bass, arp, or even texture
  // if they like"): every compose tool that writes notes now says WHICH
  // instrument it is writing onto, through one populator so the three
  // pickers cannot drift apart. Typed melody and words offer the TUNED
  // tracks (a kit has no note names to type or sing); MIDI import keeps the
  // whole sequenced set, since a file can carry a drum part.
  const melodyTrackSelect = document.getElementById('compose-melody-track');
  const wordsTrackSelect = document.getElementById('compose-words-track');
  const fillTrackPicker = (select, ids, fallback) => {
    if (!select) return;
    const wanted = select.value;
    select.innerHTML = '';
    for (const id of ids) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = page.TRACK_LABELS[id] || id;
      select.append(option);
    }
    select.value = ids.includes(wanted) ? wanted : (ids.includes(fallback) ? fallback : ids[0]);
  };
  // Which set a track belongs to is decided by its VOICE SET, not by its id:
  // a user track built as a kit is a kit, and offering it as somewhere to
  // type note names would be offering a control that cannot work.
  const isKitTrack = (id) => voiceSetOf(id) === 'percussion';
  const tunedSequenced = () => page.SEQ_TRACKS.filter((id) => !isKitTrack(id));
  const kitSequenced = () => page.SEQ_TRACKS.filter(isKitTrack);
  const beatTrackSelect = document.getElementById('compose-beat-track');
  const tapTrackSelect = document.getElementById('create-tap-track');
  const harmoniseTrackSelect = document.getElementById('compose-harmonise-track');
  const tuneTrackSelect = document.getElementById('compose-tune-track');
  // v0.0.262: Write: Melody also reaches the texture, whose grid is
  // OPT-IN — writing a line onto it is what creates the grid and starts
  // it. Offered only where the engine keeps that grid.
  const melodyTargets = () => [
    ...tunedSequenced(),
    ...OPT_GRID_TRACKS.filter((id) => engineCaps.textureGrid && page.TRACK_IDS.includes(id)
      && !page.SEQ_TRACKS.includes(id)),
  ];
  function renderMidiTracks() {
    fillTrackPicker(midiTrackSelect, page.SEQ_TRACKS, 'melody');
    fillTrackPicker(melodyTrackSelect, melodyTargets(), 'melody');
    fillTrackPicker(wordsTrackSelect, tunedSequenced(), 'melody');
    fillTrackPicker(beatTrackSelect, kitSequenced(), 'percussion');
    // v0.0.262: Tap a rhythm writes onto ANY kit, a user's own included,
    // through the same picker the Beat row has; the built-in kit first.
    fillTrackPicker(tapTrackSelect, kitSequenced(), 'percussion');
    fillTrackPicker(harmoniseTrackSelect, tunedSequenced(), 'melody');
    fillTrackPicker(tuneTrackSelect, tunedSequenced(), 'melody');
  }
  renderMidiTracks();
  if (typeof engine.on === 'function') engine.on('tracks', renderMidiTracks);
  describe(midiTrackSelect, 'Which instrument the file is imported onto.');
  describe(melodyTrackSelect, 'Which instrument the typed notes are written onto — any of them, not just the melody.');
  describe(wordsTrackSelect, 'Which instrument sings the words — any tuned track, not just the melody.');
  describe(beatTrackSelect, 'Which kit the typed beat is written onto.');
  describe(tapTrackSelect, 'Which kit your taps are written onto \u2014 the built-in one or a kit of your own.');
  describe(harmoniseTrackSelect, 'Which instrument’s tune the chords are fitted to.');
  describe(tuneTrackSelect, 'Which instrument the tune over the chords is written onto — any tuned track, each in its own register.');

  /** The track a compose tool is pointed at, defaulting to the melody. */
  const composeTarget = (select) => {
    const id = select && typeof select.value === 'string' ? select.value : 'melody';
    return page.settings.tracks[id] ? id : 'melody';
  };

  async function importMidiFile(file) {
    const say = (text) => { if (guidedTip) guidedTip.textContent = text; };
    if (!file) return;
    if (!midiModule) {
      try {
        midiModule = await import('../midi-file.js');
      } catch {
        say('The MIDI reader could not load — reload the page and try again.');
        return;
      }
    }
    let parsed;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      parsed = midiModule.parseMidiFile(bytes);
    } catch (error) {
      // The reader refuses two file kinds with a reason a musician can
      // act on (format 2, SMPTE timing); anything else is a bad file.
      say(`That file could not be read: ${error && error.message ? error.message : 'unknown format'}.`);
      return;
    }
    if (!parsed.notes.length) {
      // Only a TRACK the reader lost (cut short, bad bytes) makes the
      // file unreadable; a vendor chunk it stepped over (XFIH, …) is
      // harmless, and a file with nothing else has no notes
      // (2026-11-06 review). midi-file.js names a lost track 'track N (…)'.
      const lostTracks = (parsed.skipped || []).filter((entry) => /^track \d/.test(entry));
      say(lostTracks.length
        ? `That file could not be read: ${lostTracks.join('; ')}.`
        : 'That file has no notes in it.');
      return;
    }
    const track = page.SEQ_TRACKS.includes(midiTrackSelect.value) ? midiTrackSelect.value : 'melody';
    const stepBeats = trackStepBeats(track);
    const slotsPerBar = stepsPerBarFor(track);
    // Inside a try (2026-11-06): a throw here used to be an unhandled
    // rejection, and the person was told nothing at all.
    let fitted;
    try {
      fitted = midiModule.notesToBars(parsed.notes, {
        stepBeats,
        slotsPerBar,
        maxBars: 8,
      });
    } catch (error) {
      say(`That file could not be fitted to the grid: ${error && error.message ? error.message : 'unknown error'}.`);
      return;
    }
    if (!fitted.bars.length) {
      say('Nothing in that file fitted the grid.');
      return;
    }
    const blank = () => ({ on: false, prob: 1, vmin: 0.6, vmax: 0.8 });
    const laneLength = page.engineModule && typeof page.engineModule.laneSlotsFor === 'function'
      ? page.engineModule.laneSlotsFor(stepBeats)
      : 20;
    const list = fitted.bars.map((barSteps) => {
      const steps = Array.from({ length: laneLength }, blank);
      for (const record of barSteps) {
        if (record.slot >= steps.length) continue;
        steps[record.slot] = {
          on: true,
          prob: 1,
          vmin: clamp(record.velocity, 0.05, 1),
          vmax: clamp(record.velocity, 0.05, 1),
          midi: record.midi,
          ...(Math.abs(record.gate - 1) > 0.01 ? { gate: record.gate } : {}),
        };
      }
      // "Start with ANY track": the file is the person's own composition
      // (his 96 — "the user composed the MIDI in another app"), so it is
      // HAND-written, exactly as a typed line is (v0.0.194). Without the
      // flag an imported drum part waited the kit's staged turn — five
      // silent bars after Blank slate — and the import never started the
      // piece, where every other Write row does.
      return { mode: 'manual', weights: fitted.bars.map(() => 1), steps, hand: true };
    });
    const settingsTrack = page.settings.tracks[track];
    settingsTrack.sequencers = list;
    settingsTrack.sequencer = list[0];
    if (list.length > 1) settingsTrack.sequencerAdvance = 'chain';
    else delete settingsTrack.sequencerAdvance;
    if (settingsTrack.state === 'off') settingsTrack.state = 'on';
    engine.setParams({
      tracks: {
        [track]: {
          state: settingsTrack.state,
          sequencers: structuredClone(list),
          sequencerAdvance: list.length > 1 ? 'chain' : null,
        },
      },
    });
    adoptEngineSequencers(track);
    syncTrackStateUI();
    persistSettings();
    const label = page.TRACK_LABELS[track] || track;
    const notes = [`Imported ${fitted.written} note${fitted.written === 1 ? '' : 's'} onto ${label},`
      + ` ${fitted.bars.length} bar${fitted.bars.length === 1 ? '' : 's'}`
      + (list.length > 1 ? ' played in order' : '') + '.'];
    if (fitted.collapsed) {
      notes.push(`${fitted.collapsed} note${fitted.collapsed === 1 ? '' : 's'} shared a step with another`
        + ' — a grid step holds one note, so the highest won.');
    }
    if (fitted.dropped) {
      notes.push(`${fitted.dropped} went past eight bars and were left out.`);
    }
    // A format-1 file is several parts; they all land on this ONE grid
    // (the highest note wins where they share a step). Said out loud,
    // or "notes shared a step" is a mystery (tests/structure-edges-drive.mjs).
    const partsWithNotes = parsed.tracks.filter((part) => part.notes.length).length;
    if (partsWithNotes > 1) {
      notes.push(`The file has ${partsWithNotes} parts with notes in them (its own MIDI tracks); all of them landed on this one grid.`);
    }
    if (parsed.tempoBpm) notes.push(`The file says ${parsed.tempoBpm} bpm.`);
    // What the reader could not read is said, not hidden (the module's
    // own promise; 2026-11-06: `skipped` was never shown).
    if (parsed.skipped && parsed.skipped.length) notes.push(`Not read: ${parsed.skipped.join('; ')}.`);
    if (parsed.timeSignature && parsed.timeSignature !== page.settings.timeSignature) {
      notes.push(`It is written in ${parsed.timeSignature}; this piece is in ${page.settings.timeSignature}.`);
    }
    say(notes.join(' '));
    startAfterWriting();
  }

  midiInput?.addEventListener('change', () => {
    const file = midiInput.files && midiInput.files[0];
    importMidiFile(file);
    midiInput.value = ''; // so the same file can be imported again
  });
  describe(
    document.querySelector('.create-midi-label'),
    'Import a MIDI file you composed elsewhere. Its notes \u2014 every part\u2019s in the file, merged \u2014 land on the chosen instrument\u2019s grid as pinned steps at the grid\u2019s current resolution, one bar per tab played in order, and anything that could not fit is reported.'
  );

  const melodyText = document.getElementById('compose-melody-text');
  const melodyWrite = document.getElementById('compose-melody-write');

  function writeTypedMelody() {
    const raw = (melodyText?.value || '').trim();
    if (!raw) return;
    // v0.0.152: any tuned track, not just the melody (his "start with ANY
    // track"). The grid resolution and the metre are the TARGET's, which is
    // why this is read before a single slot is computed.
    const target = composeTarget(melodyTrackSelect);
    const tokens = raw.split(/[\s,|]+/).filter(Boolean);
    const slotsPerBar = stepsPerBarFor(target);
    // "One token per beat" at the TARGET's own rung: a beat is
    // 1/stepBeats slots (four at semiquavers, two at quavers, three at
    // a quaver triplet) and a lane is as long as the engine stores at
    // that rung. Four and twenty were hard-wired here, so at any other
    // rung the notes landed on the wrong beats and ran into the next
    // bar (tests/structure-edges-drive.mjs).
    const stepBeats = trackStepBeats(target);
    const perBeat = 1 / stepBeats;
    const laneLength = page.engineModule && typeof page.engineModule.laneSlotsFor === 'function'
      ? page.engineModule.laneSlotsFor(stepBeats)
      : 20;
    const beats = Math.max(1, Math.floor(slotsPerBar / perBeat + 1e-9));
    const startOf = (b) => Math.min(Math.round(b * perBeat), laneLength - 1);
    const lastOf = (b) => Math.min(Math.round((b + 1) * perBeat), slotsPerBar, laneLength) - 1;
    // A writer that REPLACES a lane says null out loud where a step has
    // nothing — the engine's tie/gate/group/midi are sticky by design
    // (the same discipline explicitStep documents for captures), so a
    // bare blank would silently inherit whatever pins, ties or groups
    // the previous grid had, and the piece the engine plays would no
    // longer be the piece the page shows or saves.
    const blank = () => ({
      on: false, prob: 1, vmin: 0.6, vmax: 0.8,
      tie: false, gate: null, group: null, midi: null,
    });
    // v0.0.116: a phrase longer than a bar writes MORE BARS — one
    // sequencer each, chained in order (the engine's chain mode), so a
    // typed melody of any length plays back as composed. Cap at eight
    // bars, saying so.
    const MAX_BARS = 8;
    const bars = [Array.from({ length: laneLength }, blank)];
    let beat = 0;
    let lastRef = null; // { bar, slot } of the previous NOTE, for holds
    let written = 0;
    const overflow = []; // tokens past the eight-bar cap
    const unread = []; // tokens that are not note names
    const barBeat = () => beat % beats;
    const barIndex = () => Math.floor(beat / beats);
    const ensureBar = () => {
      while (bars.length <= barIndex() && bars.length < MAX_BARS) {
        bars.push(Array.from({ length: laneLength }, blank));
      }
      return barIndex() < MAX_BARS;
    };
    for (const token of tokens) {
      if (!ensureBar()) { overflow.push(token); continue; }
      const steps = bars[barIndex()];
      if (token === '.' || token.toLowerCase() === 'r') {
        lastRef = null;
        beat += 1;
        continue;
      }
      if (token === '-') {
        // Hold: tie through this beat. Within one bar it ties slots;
        // across a barline it re-states the note tied through the new
        // bar's beat (a lane cannot tie into the next sequencer).
        if (lastRef !== null) {
          const midi = bars[lastRef.bar][lastRef.slot].midi;
          const from = lastRef.bar === barIndex() ? lastRef.slot : startOf(barBeat());
          if (lastRef.bar !== barIndex() && !steps[from].on) {
            steps[from] = { ...blank(), on: true, midi };
            lastRef = { bar: barIndex(), slot: from };
          }
          for (let s = from; s < lastOf(barBeat()); s++) {
            if (!steps[s].on) { steps[s].on = true; steps[s].midi = midi; }
            steps[s].tie = true;
            if (!steps[s + 1].on) {
              steps[s + 1] = { ...blank(), on: true, midi };
            }
          }
        }
        beat += 1;
        continue;
      }
      const midi = parseNoteNameToMidi(token);
      // Not a note name: reported as such, never as "past the cap"
      // (tests/structure-edges-drive.mjs).
      if (midi === null) { unread.push(token); continue; }
      const slot = startOf(barBeat());
      steps[slot] = { ...blank(), on: true, midi };
      // v0.0.196: a plain note fills its whole BEAT, not one sixteenth —
      // an unheld note was a 0.25s blip at 60bpm. Tie the beat's four
      // slots together, the same tie shape "-" builds above (a following
      // hold just extends this chain into the next beat).
      for (let s = slot; s < lastOf(barBeat()); s++) {
        steps[s].tie = true;
        if (!steps[s + 1].on) {
          steps[s + 1] = { ...blank(), on: true, midi };
        }
      }
      lastRef = { bar: barIndex(), slot };
      written += 1;
      beat += 1;
    }
    if (!written) {
      if (guidedTip) guidedTip.textContent = 'No notes understood — write note names like C4, E♭4, G3; dash holds, dot rests.';
      return;
    }
    const track = page.settings.tracks[target];
    const list = bars.map((steps) => ({
      mode: 'manual',
      weights: bars.map(() => 1),
      steps,
      hand: true, // v0.0.194: a person wrote this — it enters at once
    }));
    track.sequencers = list;
    track.sequencer = list[0];
    // One bar is not a chain: a previous multi-bar write's 'chain' must
    // go, or the engine keeps advancing a list of one (as MIDI import).
    if (bars.length > 1) track.sequencerAdvance = 'chain';
    else delete track.sequencerAdvance;
    if (track.state === 'off') track.state = 'on';
    engine.setParams({
      tracks: {
        [target]: {
          state: track.state,
          sequencers: structuredClone(list),
          sequencerAdvance: bars.length > 1 ? 'chain' : null,
        },
      },
    });
    syncTrackStateUI();
    const editor = document.getElementById(`voice-editor-${target}`);
    if (editor && !editor.hidden) renderVoiceEditor(target);
    persistSettings();
    // v0.0.194: a typed line starts the piece if nothing is playing —
    // "Write it" then silence, with Play three controls away, was the
    // first thing he reported. A paused piece is left paused: Resume is
    // the person's own decision.
    if (guidedTip) {
      guidedTip.textContent =
        `${page.TRACK_LABELS[target] || target} written: ${written} note${written === 1 ? '' : 's'} across ` +
        `${bars.length} bar${bars.length === 1 ? '' : 's'}` +
        (bars.length > 1 ? ' (played in order)' : '') +
        (unread.length ? ` — not understood: ${unread.join(' ')} (note names are like C4, E♭4, G3)` : '') +
        (overflow.length ? ` — dropped: ${overflow.join(' ')} (eight bars is the cap)` : '') +
        (engine.running ? ' — it plays from the next bar.' : '.');
    }
    startAfterWriting();
  }

  /**
   * v0.0.194: a typed line starts the piece if nothing is playing —
   * "Write it" then silence, with Play three controls away, was the
   * first thing he reported. A paused piece is left paused: Resume is
   * the person's own decision. The tip says "playing now" only once the
   * engine reports it is, never before the start is known.
   */
  function startAfterWriting() {
    if (engine.running || page.paused) return;
    startPlayback().then(() => {
      if (engine.running && guidedTip) guidedTip.textContent = guidedTip.textContent.replace(/\.?$/, '') + ' — playing now.';
    }).catch(() => {});
  }

  // v0.0.148 — his 116, the third compose method, in his own words:
  // "c) lyrics that you enter - like a poem - and the system determines the
  // meter, so can, for example, generate a melody based on the chosen chord
  // sequence."
  //
  // So three steps, and each one is his sentence: SCAN the words for their
  // stresses (src/scripts/lyrics.js, a pure module with its own suite);
  // take the METRE from those stresses and apply it, saying so; and give
  // every syllable a note from THE CHORD SEQUENCE — a chord tone under a
  // stressed syllable, a passing scale tone under an unstressed one.
  //
  // Everything it writes is ordinary pinned steps on the melody grid, so a
  // stress the heuristic got wrong is a step you drag. That is the whole
  // reason it is allowed to guess at English at all.
  const wordsText = document.getElementById('compose-words-text');
  const wordsWrite = document.getElementById('compose-words-write');
  let lyricsModulePromise = null;
  const getLyrics = () => {
    if (!lyricsModulePromise) {
      lyricsModulePromise = import('../lyrics.js').catch(() => null);
    }
    return lyricsModulePromise;
  };

  /** The chord sequence the words are being sung over, as scale degrees. */
  function chordDegreesNow() {
    const seed = engine.getParams().harmony?.seed;
    if (Array.isArray(seed) && seed.length) {
      return seed.map((slot) => (Number.isFinite(slot?.degree) ? slot.degree : 0));
    }
    return null;
  }

  async function writeTypedWords() {
    const raw = (wordsText?.value || '').trim();
    if (!raw) return;
    const lyrics = await getLyrics();
    if (!lyrics) {
      if (guidedTip) guidedTip.textContent = 'The words module did not load — reload and try again.';
      return;
    }
    // v0.0.152: any tuned track can sing them, not only the melody.
    const target = composeTarget(wordsTrackSelect);
    const scanned = lyrics.scan(raw);
    const syllableTotal = scanned.reduce((n, line) => n + line.syllables.length, 0);
    if (!syllableTotal) {
      if (guidedTip) guidedTip.textContent = 'No words understood — type a line of lyrics.';
      return;
    }

    // 1. THE METRE, out of the words. Applied only when the stresses
    // actually fall into a pattern; a line with nothing to go on leaves the
    // metre alone rather than asserting 4/4 over whatever is set.
    const metre = lyrics.metreOfScan(scanned);
    let metreNote = '';
    if (metre.confident && metre.timeSignature !== page.settings.timeSignature) {
      const before = page.settings.timeSignature;
      page.settings.timeSignature = metre.timeSignature;
      engine.setParams({ timeSignature: metre.timeSignature });
      const accepted = engine.getParams().timeSignature;
      page.settings.timeSignature = accepted;
      if (timeSignatureSelect) timeSignatureSelect.value = accepted;
      // A named metre now: the Custom… row goes, as choosing one from
      // the select hides it — and every open grid redraws at the new
      // bar length, not only the one the words land on.
      const customRow = document.getElementById('custom-metre');
      if (customRow && timeSignatureSelect && timeSignatureSelect.value !== 'custom') customRow.hidden = true;
      for (const ed of openEditors.values()) {
        try { ed.seq?.refresh(); } catch {}
      }
      metreNote = accepted === metre.timeSignature
        ? ` The words scan in ${metre.foot === 3 ? 'threes' : 'twos'}, so the metre is now ${accepted} (it was ${before}).`
        : '';
    }

    // 2. WHERE each syllable sits: stresses on the metre's own pulses.
    const slotsPerBar = stepsPerBarFor(target);
    const pulseSlots = pulseStartsFor(target, slotsPerBar);
    const MAX_BARS = 8;
    const { placed, dropped } = lyrics.layOut(scanned, {
      pulseSlots,
      slotsPerBar,
      maxBars: MAX_BARS,
    });
    if (!placed.length) {
      if (guidedTip) guidedTip.textContent = 'Those words did not fit a bar — try a shorter line.';
      return;
    }

    // 3. WHAT each syllable sings, from the chord sequence. A stressed
    // syllable takes a chord tone (root, third, fifth in turn, so a line
    // moves instead of sitting on the root); an unstressed one takes the
    // scale step between the chord tone and the next, which is what a
    // passing note is. No chord sequence set means the tonic chord, and the
    // report says so rather than pretending there was a progression.
    const scaleName = page.settings.mode;
    const scale = (page.engineModule && page.engineModule.SCALES && page.engineModule.SCALES[scaleName])
      || [0, 2, 4, 5, 7, 9, 11];
    const rootPc = page.engineModule && typeof page.engineModule.pitchClass === 'function'
      ? (page.engineModule.pitchClass(page.settings.root) ?? 0)
      : 0;
    const degreeAt = (bar) => {
      const chords = chordDegreesNow();
      if (!chords) return 0;
      return chords[bar % chords.length];
    };
    const midiFor = (degree, step) => (
      page.engineModule && typeof page.engineModule.scaleDegreeToMidi === 'function'
        ? page.engineModule.scaleDegreeToMidi(degree + step, scale, rootPc, 4)
        : 60 + rootPc + scale[((degree + step) % scale.length + scale.length) % scale.length]
    );

    const blank = () => ({
      on: false, prob: 1, vmin: 0.6, vmax: 0.8,
      tie: false, gate: null, group: null, midi: null,
    });
    // As long as the engine stores at the TARGET's rung — twenty was a
    // semiquaver's lane, and a finer grid lost every syllable past it.
    const laneLength = laneSlotsForBeats(trackStepBeats(target));
    const bars = [];
    const ensure = (index) => {
      while (bars.length <= index) bars.push(Array.from({ length: laneLength }, blank));
      return bars[index];
    };
    const CHORD_TONES = [0, 2, 4]; // root, third, fifth, by scale step
    let toneAt = 0;
    for (const syllable of placed) {
      const steps = ensure(syllable.bar);
      const degree = degreeAt(syllable.bar);
      let midi;
      if (syllable.stressed) {
        midi = midiFor(degree, CHORD_TONES[toneAt % CHORD_TONES.length]);
        toneAt += 1;
      } else {
        // Between the chord tone just used and the next one: a passing note.
        midi = midiFor(degree, CHORD_TONES[toneAt % CHORD_TONES.length] + 1);
      }
      steps[syllable.slot] = {
        ...blank(),
        on: true,
        midi,
        vmin: syllable.stressed ? 0.7 : 0.5,
        vmax: syllable.stressed ? 0.9 : 0.65,
      };
    }

    const track = page.settings.tracks[target];
    const list = bars.map((steps) => ({ mode: 'manual', weights: bars.map(() => 1), steps, hand: true }));
    track.sequencers = list;
    track.sequencer = list[0];
    // One bar is not a chain: a previous multi-bar write's 'chain' must
    // go, or the engine keeps advancing a list of one (as MIDI import).
    if (bars.length > 1) track.sequencerAdvance = 'chain';
    else delete track.sequencerAdvance;
    if (track.state === 'off') track.state = 'on';
    engine.setParams({
      tracks: {
        [target]: {
          state: track.state,
          sequencers: structuredClone(list),
          sequencerAdvance: bars.length > 1 ? 'chain' : null,
        },
      },
    });
    syncTrackStateUI();
    const editor = document.getElementById(`voice-editor-${target}`);
    if (editor && !editor.hidden) renderVoiceEditor(target);
    persistSettings();
    if (guidedTip) {
      const stresses = placed.filter((s) => s.stressed).length;
      guidedTip.textContent =
        `${page.TRACK_LABELS[target] || target} sings ${placed.length} syllable${placed.length === 1 ? '' : 's'} across `
        + `${bars.length} bar${bars.length === 1 ? '' : 's'}`
        + (bars.length > 1 ? ' (played in order)' : '')
        + `, ${stresses} of them on the beat.`
        + metreNote
        + (chordDegreesNow() ? ' The notes come from your chord sequence.'
          : ' There is no chord sequence set, so the line sits on the tonic — type the chords to give it a progression.')
        + (dropped ? ' Some lines did not fit: eight bars is the cap.' : '')
        + ' Every note is an ordinary step — drag any note the words got wrong.';
    }
    startAfterWriting();
  }

  wordsWrite?.addEventListener('click', () => { writeTypedWords(); });
  describe(wordsWrite, 'Reads the metre out of your words and writes a melody for them: one note per syllable, the stressed ones on the beat, the pitches from your chord sequence. Ordinary steps afterwards — drag anything it got wrong.');

  // v0.0.155 — the derivation half of his compose entry point one: "Play
  // or type a melody, chords derived algorithmically on request." The
  // tune can have arrived any way at all — typed, sung from words,
  // imported, played in, or drawn a step at a time — so the button reads
  // the CHOSEN track's stored grid rather than any text box, and commits
  // through the chord editor's own funnel so the editor re-reads what
  // the engine actually accepted. The derivation itself is a pure module
  // (src/scripts/harmonise.js, its rules pinned in
  // tests/harmonise-smoke.mjs): on-beat notes decide, off-beat notes
  // pass, an empty bar carries its chord, and there is no draw anywhere,
  // so the same tune always yields the same loop.
  const harmoniseButton = document.getElementById('compose-harmonise');
  let harmoniseModulePromise = null;
  const getHarmonise = () => {
    if (!harmoniseModulePromise) {
      harmoniseModulePromise = import('../harmonise.js').catch(() => null);
    }
    return harmoniseModulePromise;
  };

  async function deriveChordsFromTrack() {
    const say = (text) => { if (guidedTip) guidedTip.textContent = text; };
    const target = composeTarget(harmoniseTrackSelect);
    const label = page.TRACK_LABELS[target] || target;
    const track = page.settings.tracks[target];
    const seqs = Array.isArray(track?.sequencers) && track.sequencers.length
      ? track.sequencers
      : (track && track.sequencer ? [track.sequencer] : []);
    const slotsPerBar = stepsPerBarFor(target);
    const bars = seqs.map((seq) => {
      const steps = Array.isArray(seq?.steps) ? seq.steps : [];
      const notes = [];
      steps.forEach((step, slot) => {
        if (slot >= slotsPerBar) return;
        if (step && step.on && Number.isFinite(step.midi)) notes.push({ slot, midi: step.midi });
      });
      return notes;
    });
    if (!bars.some((bar) => bar.length)) {
      say(`Nothing pitched on ${label} to fit chords to — type a melody, sing the words or import a file onto it first.`);
      return;
    }
    const harmonise = await getHarmonise();
    if (!harmonise) {
      say('The chord-fitting module did not load — reload the page and try again.');
      return;
    }
    const scale = (page.engineModule && page.engineModule.SCALES && page.engineModule.SCALES[page.settings.mode])
      || [0, 2, 4, 5, 7, 9, 11];
    const rootPc = page.engineModule && typeof page.engineModule.pitchClass === 'function'
      ? (page.engineModule.pitchClass(page.settings.root) ?? 0)
      : 0;
    const derived = harmonise.deriveChords(bars, {
      scale,
      rootPc,
      pulseSlots: pulseStartsFor(target, slotsPerBar),
      maxChords: 8,
    });
    if (!derived) {
      say(`${label}'s notes all sit outside the ${page.settings.root} ${page.settings.mode} scale, so no chord can claim them — check the Root and Scale first.`);
      return;
    }
    commitProgression(derived.numerals.join(' '));
    const padSwitched = startPadForChords();
    say(`Chords fitted to ${label}'s tune: ${derived.numerals.join(' – ')}.`
      + (padSwitched ? ' The pad is switched on to play them.' : '')
      + (derived.emptyBars ? ` ${derived.emptyBars} bar${derived.emptyBars === 1 ? ' had' : 's had'} no notes and carries the chord through.` : '')
      + ' They are in the chord editor now — press Chord editor to hear each one and change any of them.');
  }

  harmoniseButton?.addEventListener('click', () => { deriveChordsFromTrack(); });
  describe(harmoniseButton, 'Reads the tune already on the chosen instrument — typed, sung, imported or drawn — and writes the chord loop that fits it. Notes on the beat decide each bar’s chord, notes between the beats are passing notes, and the result is editable in the chord editor.');

  // The mirror of Fit chords: his compose entry point two, "Play or type
  // a chord sequence, melody derived." Whatever chord loop is stored —
  // typed in this row, edited in the chord editor, or a genre's — is
  // read as scale degrees and a pure module (src/scripts/tune-from-chords.js,
  // its rules pinned in tests/tune-from-chords-smoke.mjs) writes a line
  // over it: chord tones on the beats, stepwise passing and neighbour
  // tones between, an arch over each four-bar phrase, density from
  // Complexity, a cadence at the loop's end, inside the chosen track's
  // register. It lands as ordinary hand-written steps, so every note is
  // a step you can drag. Deterministic for a loop and a seed; each press
  // is the next seed, so pressing again is another tune over the same
  // chords.
  const tuneButton = document.getElementById('compose-tune');
  let tuneModulePromise = null;
  let tuneSeed = 0;
  const getTuneModule = () => {
    if (!tuneModulePromise) {
      tuneModulePromise = import('../tune-from-chords.js').catch(() => null);
    }
    return tuneModulePromise;
  };
  /** The register a written tune lives in, by what the track IS (its voice set). */
  function tuneRegisterFor(target, rootPc) {
    const set = voiceSetOf(target);
    if (set === 'bass') return { low: 28, high: 55 };          // the engine's BASS_RANGE, E1–G3
    if (set === 'pad') return { low: 48, high: 72 };           // C3–C5, under the tune
    if (set === 'arp') return { low: 55, high: 84 };           // inside ARP_LOW..ARP_HIGH
    if (set === 'texture') return { low: 79, high: 100 };      // the texture's own high band
    return { low: 60 + rootPc - 7, high: 60 + rootPc + 14 };   // around the octave-4 root, as the melody sings
  }

  async function writeTuneOverChords() {
    const say = (text) => { if (guidedTip) guidedTip.textContent = text; };
    const mod = await getTuneModule();
    if (!mod) {
      say('The tune-writing module did not load — reload the page and try again.');
      return;
    }
    const target = composeTarget(tuneTrackSelect);
    const label = page.TRACK_LABELS[target] || target;
    const scale = (page.engineModule && page.engineModule.SCALES && page.engineModule.SCALES[page.settings.mode])
      || [0, 2, 4, 5, 7, 9, 11];
    const rootPc = page.engineModule && typeof page.engineModule.pitchClass === 'function'
      ? (page.engineModule.pitchClass(page.settings.root) ?? 0)
      : 0;
    const stored = chordDegreesNow();
    const chords = stored || [0];
    const harmonyNow = engine.getParams().harmony || {};
    const rhythm = harmonyNow.rhythm;
    const beatsSet = Number.isInteger(harmonyNow.beats) && harmonyNow.beats >= 1;
    // A written tune is a chain of at most eight bars repeating on its
    // own, so it follows the loop only when the loop's pass is a fixed
    // bar count it fits a whole number of times. Auto (one or two bars a
    // chord, drawn as it plays), One per section, and a pass longer than
    // eight bars cannot be followed — the chord length is set to one
    // that can, and the tip says so (review, 2026-10-23 evening).
    const barsPerChord = beatsSet ? 1 : mod.chordBarsForTune(chords.length, rhythm);
    let lengthNote = '';
    if (!beatsSet && barsPerChord !== rhythm) {
      const was = rhythm === 'auto' ? 'Auto' : rhythm === 'section' ? 'One per section'
        : `${rhythm} bar${rhythm === 1 ? '' : 's'}`;
      page.settings.harmony.rhythm = barsPerChord;
      engine.setParams({ harmony: { rhythm: barsPerChord } });
      if (engineCaps.harmonyRhythm && chordLengthSelect) chordLengthSelect.value = page.chordLengthValue();
      lengthNote = ` Chord length was ${was}, which a written tune cannot follow, so it is now ${barsPerChord} bar${barsPerChord === 1 ? '' : 's'} — set it back and the tune drifts off the chords.`;
    }
    const slotsPerBar = stepsPerBarFor(target);
    const pulseSlots = pulseStartsFor(target, slotsPerBar);
    // Chord length in BEATS: the engine's hook advances inside the bar
    // (at beats 0, b, 2b, ... — the barline restarts it), so the writer
    // is told where each chord starts or it writes one chord per bar
    // over a loop that changes chord mid-bar.
    const beatsLength = Number.isInteger(harmonyNow.beats) && harmonyNow.beats >= 1 ? harmonyNow.beats : null;
    const barBeats = beatsLength && page.engineModule && typeof page.engineModule.beatsPerBar === 'function'
      ? page.engineModule.beatsPerBar(page.settings.timeSignature) : null;
    const chordStarts = [];
    if (beatsLength && barBeats > 0) {
      for (let beat = 0; beat < barBeats - 1e-6; beat += beatsLength) {
        chordStarts.push(Math.round((beat * slotsPerBar) / barBeats));
      }
    }
    const seed = tuneSeed;
    tuneSeed += 1;
    const tune = mod.tuneFromChords({
      chords,
      scale,
      rootPc,
      barsPerChord,
      ...(chordStarts.length ? { chordStarts } : {
        bars: Math.min(mod.MAX_BARS, Math.max(2, chords.length * barsPerChord)),
      }),
      beatsPerBar: pulseSlots.length,
      slotsPerBar,
      pulseSlots,
      density: clamp(rangeMid(page.settings.complexity), 0, 1),
      seed,
      register: tuneRegisterFor(target, rootPc),
    });
    if (!tune || !tune.notes.length) {
      say(`No tune could be written onto ${label} in this scale.`);
      return;
    }
    const blank = () => ({
      on: false, prob: 1, vmin: 0.6, vmax: 0.8,
      tie: false, gate: null, group: null, midi: null,
    });
    // The target's own lane length (forty at demisemiquavers), not a
    // semiquaver's twenty — the tune is placed against slotsPerBar.
    const laneLength = laneSlotsForBeats(trackStepBeats(target));
    const bars = Array.from({ length: tune.bars }, () => Array.from({ length: laneLength }, blank));
    for (const note of tune.notes) {
      const steps = bars[note.bar];
      const strong = note.role === 'chord' || note.role === 'cadence';
      const head = {
        ...blank(), on: true, midi: note.midi,
        vmin: strong ? 0.65 : 0.5, vmax: strong ? 0.85 : 0.65,
      };
      steps[note.slot] = head;
      // A note fills its length, tied the way the typed melody ties a beat.
      const end = Math.min(note.slot + note.length, slotsPerBar, laneLength);
      for (let s = note.slot; s < end - 1; s++) {
        steps[s].tie = true;
        steps[s + 1] = { ...head, tie: false };
      }
    }
    const track = page.settings.tracks[target];
    const list = bars.map((steps) => ({ mode: 'manual', weights: bars.map(() => 1), steps, hand: true }));
    track.sequencers = list;
    track.sequencer = list[0];
    // One bar is not a chain: a previous multi-bar write's 'chain' must
    // go, or the engine keeps advancing a list of one (as MIDI import).
    if (bars.length > 1) track.sequencerAdvance = 'chain';
    else delete track.sequencerAdvance;
    if (track.state === 'off') track.state = 'on';
    engine.setParams({
      tracks: {
        [target]: {
          state: track.state,
          sequencers: structuredClone(list),
          sequencerAdvance: bars.length > 1 ? 'chain' : null,
        },
      },
    });
    syncTrackStateUI();
    const editor = document.getElementById(`voice-editor-${target}`);
    if (editor && !editor.hidden) renderVoiceEditor(target);
    persistSettings();
    const numerals = chords.map((d) => (['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][d] || 'I'));
    const last = tune.notes[tune.notes.length - 1];
    say(`A tune over ${stored ? numerals.join(' – ') : 'the tonic (no chord loop is set — type the chords first to give it a progression)'}`
      + ` written onto ${label}: ${tune.notes.length} notes across ${tune.bars} bars`
      + (tune.bars > 1 ? ' (played in order)' : '')
      + `, chord tones on the beats, ending on ${pitchName(last.midi)}.`
      + ' Complexity sets how busy it is. Every note is an ordinary step — drag any of them; press again for another tune.'
      + lengthNote);
    startAfterWriting();
  }

  tuneButton?.addEventListener('click', () => { writeTuneOverChords(); });
  describe(tuneButton, 'Writes a melody over the chord loop onto the chosen instrument: chord tones on the beats, stepwise notes between, an arch over each phrase, a cadence at the end, as busy as Complexity says. Every note is an ordinary step you can drag; press again for another tune over the same chords. A written tune is at most eight bars, so a chord length it cannot follow — Auto, One per section, or a loop longer than eight bars — is set to one it can, and the tip says so.');

  // v0.0.147 — his 118, in full: "Much better, how do I type percussion?"
  // Until now the answer was "you cannot": typing wrote NOTE NAMES, and a
  // kit has no note names. So a drum line is typed the way drum machines
  // and trackers have always written one — one token per STEP, letters
  // naming which sound, a dot for a rest:
  //
  //   K . s H  K k S H      kick, rest, quiet snare, hat, …
  //   KH . S .              two letters in one token is two sounds at once
  //   |                     a bar break you can see; also implied by length
  //
  // CASE is the accent, which is what a tracker's own notation means by it:
  // upper is struck hard, lower is a ghost note. Longer than a bar writes
  // more bars, chained in order, capped at eight — the same machinery the
  // typed melody uses, because a drum line is not a special case.
  const beatText = document.getElementById('compose-beat-text');
  const beatWrite = document.getElementById('compose-beat-write');
  const BEAT_LETTERS = { k: 'low', b: 'low', s: 'mid', c: 'mid', h: 'high', t: 'high' };

  function writeTypedBeat() {
    const raw = (beatText?.value || '').trim();
    if (!raw) return;
    // v0.0.153: whichever kit the picker names — the built-in one, or a kit
    // a listener built. Its LANES are its own, so the letters land on that
    // kit's sounds rather than on three ids assumed to exist.
    const target = (() => {
      const id = beatTrackSelect && typeof beatTrackSelect.value === 'string'
        ? beatTrackSelect.value : 'percussion';
      return page.settings.tracks[id] ? id : 'percussion';
    })();
    const lanes = (page.settings.tracks[target].lanes || []).map((l) => l.id);
    // A letter naming a lane the kit does not have falls to the nearest
    // one it does, so a three-lane notation still lands on a bigger kit.
    const laneFor = (id) => (lanes.includes(id) ? id : lanes[0]);
    const slotsPerBar = stepsPerBarFor(target);
    const MAX_BARS = 8;
    const blank = () => ({
      on: false, prob: 1, vmin: 0.6, vmax: 0.8,
      tie: false, gate: null, group: null, midi: null,
    });
    // The kit's own lane length at its rung: at demisemiquavers a bar is
    // thirty-two slots, and a twenty-slot lane dropped the last twelve.
    const laneLength = laneSlotsForBeats(trackStepBeats(target));
    const emptyBar = () => Object.fromEntries(
      lanes.map((id) => [id, Array.from({ length: laneLength }, blank)])
    );
    const bars = [emptyBar()];
    const tokens = raw.split(/[\s,]+/).filter(Boolean);
    let slot = 0;
    let written = 0;
    const dropped = [];
    for (const token of tokens) {
      if (token === '|') {
        // An explicit bar break: jump to the top of the next bar.
        if (slot % slotsPerBar !== 0) slot += slotsPerBar - (slot % slotsPerBar);
        continue;
      }
      const barIndex = Math.floor(slot / slotsPerBar);
      if (barIndex >= MAX_BARS) { dropped.push(token); continue; }
      while (bars.length <= barIndex) bars.push(emptyBar());
      const at = slot % slotsPerBar;
      if (token === '.' || token === '-') { slot += 1; continue; }
      let hit = false;
      for (const ch of token) {
        const id = BEAT_LETTERS[ch.toLowerCase()];
        if (!id) continue;
        const lane = bars[barIndex][laneFor(id)];
        if (!lane) continue;
        const loud = ch === ch.toUpperCase();
        lane[at] = {
          ...blank(),
          on: true,
          vmin: loud ? 0.75 : 0.4,
          vmax: loud ? 0.95 : 0.6,
        };
        hit = true;
        written += 1;
      }
      if (!hit) dropped.push(token);
      slot += 1;
    }
    if (!written) {
      if (guidedTip) {
        guidedTip.textContent =
          'No drums understood — K is the kick, S the snare, H the hat (lower case for a '
          + 'quiet one), . a rest, | a bar break.';
      }
      return;
    }
    const track = page.settings.tracks[target];
    const list = bars.map((steps) => ({ mode: 'manual', weights: bars.map(() => 1), steps, hand: true }));
    track.sequencers = list;
    track.sequencer = list[0];
    // One bar is not a chain: a previous multi-bar write's 'chain' must
    // go, or the engine keeps advancing a list of one (as MIDI import).
    if (bars.length > 1) track.sequencerAdvance = 'chain';
    else delete track.sequencerAdvance;
    if (track.state === 'off') track.state = 'on';
    engine.setParams({
      tracks: {
        [target]: {
          state: track.state,
          sequencers: structuredClone(list),
          sequencerAdvance: bars.length > 1 ? 'chain' : null,
        },
      },
    });
    syncTrackStateUI();
    const editor = document.getElementById(`voice-editor-${target}`);
    if (editor && !editor.hidden) renderVoiceEditor(target);
    persistSettings();
    if (guidedTip) {
      guidedTip.textContent =
        `Beat written: ${written} hit${written === 1 ? '' : 's'} across `
        + `${bars.length} bar${bars.length === 1 ? '' : 's'}`
        + (bars.length > 1 ? ' (played in order)' : '')
        + (dropped.length ? ` — dropped: ${dropped.join(' ')}.` : '.');
    }
    startAfterWriting();
  }

  beatWrite?.addEventListener('click', writeTypedBeat);
  beatText?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      writeTypedBeat();
    }
  });
  describe(beatWrite, 'Writes the typed drums onto the kit grid. One token per STEP: K kick, S snare, H hat, two letters together for both at once, . a rest, | a bar break. CAPITALS hit hard, lower case is a ghost note.');

  melodyWrite?.addEventListener('click', writeTypedMelody);
  melodyText?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      writeTypedMelody();
    }
  });
  // v0.0.194: the tooltip names the instrument the picker points at.
  const melodyWriteHint = () => {
    const target = composeTarget(melodyTrackSelect);
    return `Writes the typed notes onto the ${(page.TRACK_LABELS[target] || target).toLowerCase()} grid as PINNED steps — each plays exactly the note you named — and starts the piece if nothing is playing. One token per beat: C4, then - to hold it, . to rest.`;
  };
  describe(melodyWrite, melodyWriteHint());
  melodyTrackSelect?.addEventListener('change', () => describe(melodyWrite, melodyWriteHint(), { replace: true }));

  // "Start with ANY track" (his extension of the bassline idea:
  // "chords=pad"). The chords door is the PAD's way in, and before this
  // it could not start it: Blank slate switches every instrument off,
  // and neither the chord editor nor Fit chords switched the pad back
  // on — so a loop typed onto a blank slate was stored, shown, and
  // silent. Writing chords from Create now does what every other Write
  // row does for its track: the pad is switched on (it is the
  // instrument that plays the loop) and the piece starts if nothing is
  // playing. The pad's staged turn is bar 0, so it sounds at once.
  function startPadForChords() {
    const pad = page.settings.tracks.pad;
    if (!pad || pad.state !== 'off') return false;
    pad.state = 'on';
    engine.setParams({ tracks: { pad: { state: 'on' } } });
    syncTrackStateUI();
    persistSettings();
    return true;
  }
  const chordsText = document.getElementById('compose-chords-text');
  const chordsWrite = document.getElementById('compose-chords-write');
  function writeTypedChords() {
    const raw = (chordsText?.value || '').trim();
    if (!raw) return;
    const typed = raw.split(/[\s,]+/).filter(Boolean).slice(0, PROGRESSION_MAX);
    commitProgression(raw);
    const seed = page.settings.harmony && Array.isArray(page.settings.harmony.seed) ? page.settings.harmony.seed : null;
    // The engine takes a loop whole or not at all (a numeral the scale
    // has no chord for refuses it), and commitProgression re-reads what
    // it kept — so a refusal is said, never reported as written.
    const kept = (progressionSeedSlots() || []).map((slot) => slot.degree).join(' ');
    const asked = typed.map((t) => {
      const match = /^([ivIV]+)/.exec(t);
      return match ? NUMERALS.indexOf(match[1].toLowerCase()) : -1;
    }).join(' ');
    if (!seed || !seed.length || kept !== asked) {
      if (guidedTip) {
        const size = currentScale() ? currentScale().length : 7;
        guidedTip.textContent = `Those chords were not written — write roman numerals I to ${['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][size] || 'VII'} (this scale has ${size}); major or minor comes from the scale, 7 or 9 for colour.`;
      }
      return;
    }
    const switched = startPadForChords();
    if (guidedTip) {
      guidedTip.textContent = `Chords written: ${seed.map(slotToNumeral).join(' – ')}`
        + (switched ? ', and the pad switched on to play them' : '')
        + (engine.running ? ' — they play from the next chord change.' : '.');
    }
    startAfterWriting();
  }
  chordsWrite?.addEventListener('click', writeTypedChords);
  chordsText?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      writeTypedChords();
    }
  });
  describe(chordsWrite, 'Writes the typed chords as the piece\u2019s chord loop in order, each as long as Chord length says, switches the pad on to play them and starts the piece if nothing is playing. Roman numerals of the current scale: I is the home chord, lower case is minor, 7 or 9 adds colour.');
  describe(document.getElementById('compose-chords'), 'Opens the chord editor, where every chord is a chip you can hear, change, widen or remove.');

          composeChords?.addEventListener('click', () => {
    activateTab('advanced', { focus: false });
    const chords = document.getElementById('control-progression');
    revealFoldFor(chords);
    chords?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  // Tap a rhythm (owner item 96, and 89's "space bar or button"): one
  // press points the keys at the kit, arms them and arms Capture, so
  // every Space tap sounds AND lands in the drum grid at its current
  // resolution. Press again to stop; Capture reports what it wrote.
  const createTap = document.getElementById('create-tap');
  createTap?.addEventListener('click', () => {
    page.tapMode = !page.tapMode;
    createTap.setAttribute('aria-pressed', String(page.tapMode));
    if (page.tapMode) {
      // v0.0.262: whichever kit the row names, a user kit included;
      // the built-in kit when nothing else is chosen.
      const kit = tapTrackSelect && page.TRACK_IDS.includes(tapTrackSelect.value)
        ? tapTrackSelect.value : 'percussion';
      if (page.TRACK_IDS.includes(kit)) playAlongTrack.value = kit;
      if (!page.playAlongOn) setPlayAlong(true);
      setPlayAlongUI();
      // AUDIT FIX: tapping re-points the KEYS at percussion, so an
      // already-armed capture on another track must re-point too — it
      // records nothing the keys are now playing, and every Space tap
      // was silently discarded.
      if (canCapture(playAlongTarget())) {
        const armed = captureState();
        if (!armed.armed) captureButton.click();
        else if (armed.track !== playAlongTarget()) {
          try {
            engine.armCapture(playAlongTarget());
          } catch {}
          setPlayAlongUI();
        }
      }
      if (guidedTip) {
        guidedTip.textContent =
          `Tap Space — each tap sounds ${page.TRACK_LABELS[playAlongTarget()] || 'the kit'} and Capture writes it into its grid. Press the button again to stop.`;
      }
    } else {
      endCapture();
    }
  });
  // Changing the kit mid-take stops the take (Capture writes what was
  // tapped onto the kit it was tapped on) and starts again on the new one.
  tapTrackSelect?.addEventListener('change', () => {
    if (!page.tapMode || !createTap) return;
    createTap.click();
    createTap.click();
  });

  // v0.0.107 (his "keep the raw tap data so the user can re-quantise"):
  // the raw take survives in the engine; this lands it on whatever grid
  // is CURRENT — change the time signature or tempo first, then re-fit.
  const createRefit = document.getElementById('create-refit');
  createRefit?.addEventListener('click', () => {
    let result = null;
    try {
      result = engine.requantiseCapture();
    } catch {}
    if (result && result.written) {
      adoptEngineSequencers(result.track);
      if (guidedTip) {
        guidedTip.textContent = `Re-fitted: ${result.written} notes landed on the current grid.`;
      }
    } else if (guidedTip) {
      guidedTip.textContent = 'Nothing to re-fit yet — tap or capture a take first.';
    }
    setPlayAlongUI();
  });
  describe(createRefit, 'Lands your last take on the grid as it is NOW — change the time signature or tempo first, and the raw timing you played is re-fitted to it. Your take stays on this device, even across a reload, until a new one replaces it.');

  // ---- The Create rebuild (his "indecipherably complex", 2026-10-03) ---
  // Two doors, one row at a time. Strip a layer is a select of WHAT and
  // a button that DOES it (an action never hides inside a select), and
  // it presses the matching Zero button, so each layer keeps the one
  // handler it always had. Write opens exactly one input row and is
  // remembered as a ui preference, so the next visit opens where the
  // last one left off.
  const stripSelect = document.getElementById('create-strip');
  const stripGo = document.getElementById('create-strip-go');
  const syncStripGo = () => {
    if (stripGo) stripGo.disabled = !(stripSelect && stripSelect.value);
  };
  stripSelect?.addEventListener('change', syncStripGo);
  stripGo?.addEventListener('click', () => {
    const layer = stripSelect ? stripSelect.value : '';
    if (!layer) return;
    document.getElementById(`zero-${layer}`)?.click();
  });
  syncStripGo();
  describe(stripSelect, 'Which ONE layer to strip from what is playing now: the voices back to stock, the chords to a single chord, the melodic notes, the drum pattern, or the effects. Everything else is kept.');
  describe(stripGo, 'Strips the chosen layer, so any preset or genre can be your starting material.');

  const writeSelect = document.getElementById('create-write');
  const WRITE_CHOICES = ['melody', 'chords', 'beat', 'words', 'tap', 'midi'];
  const harmoniseWrap = document.getElementById('create-harmonise-wrap');
  // A tune to fit chords to: any tuned, sequenced track whose stored grid
  // carries a pitched step — exactly what deriveChordsFromTrack reads.
  const tracksWithTune = () => tunedSequenced().filter((id) => {
    const track = page.settings.tracks[id];
    const seqs = Array.isArray(track?.sequencers) && track.sequencers.length
      ? track.sequencers
      : (track && track.sequencer ? [track.sequencer] : []);
    return seqs.some((seq) => Array.isArray(seq?.steps)
      && seq.steps.some((step) => step && step.on && Number.isFinite(step.midi)));
  });
  function syncCreateWrite() {
    const choice = writeSelect && WRITE_CHOICES.includes(writeSelect.value) ? writeSelect.value : '';
    for (const row of document.querySelectorAll('#create-doors [data-write]')) {
      row.hidden = row.dataset.write !== choice;
    }
    if (choice === 'chords' && harmoniseWrap) {
      const tuned = tracksWithTune();
      harmoniseWrap.hidden = !tuned.length;
      if (tuned.length && harmoniseTrackSelect && !tuned.includes(harmoniseTrackSelect.value)) {
        harmoniseTrackSelect.value = tuned[0];
      }
    }
    // Tap mode remaps Space; with its button hidden it would be state
    // with nothing on screen, so leaving the Tap row stands it down —
    // the same reasoning as closing the panel.
    if (choice !== 'tap' && page.tapMode && createTap) createTap.click();
    setPlayAlongUI();
  }
  if (writeSelect) {
    const remembered = page.settings.ui && typeof page.settings.ui.createWrite === 'string' ? page.settings.ui.createWrite : '';
    writeSelect.value = WRITE_CHOICES.includes(remembered) ? remembered : '';
    writeSelect.addEventListener('change', () => {
      page.settings.ui.createWrite = WRITE_CHOICES.includes(writeSelect.value) ? writeSelect.value : '';
      syncCreateWrite();
      persistSettings();
    });
    describe(writeSelect, 'What to write: a melody, the chords, a beat, words to sing, a rhythm tapped on Space, or a MIDI file. Only the one you choose is shown. Any instrument can go first: Melody, Words and MIDI file write onto whichever one you pick, Chords start the pad, Beat and Tap a rhythm onto whichever kit you pick. Melody can also go onto the texture: writing a line gives it a step grid, and from then on it plays your notes instead of drifting.');
  }
  // Re-read on every open: a tune typed, sung, imported or captured since
  // the panel was last shown is what makes Fit chords appear.
  playAlongOpen?.addEventListener('click', () => syncCreateWrite());
  syncCreateWrite();

  return {};
}
