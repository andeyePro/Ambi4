/**
 * The words and targets of the guided tour, the engine lessons and the rule
 * chapters. Data only: index.astro draws them in the tour's panel, and fetches
 * this file after the page is usable.
 */

// Each step names the control it is talking about; opening a step
// switches to the tab that control lives on and rings it. Open state
// and position persist through prefs like every other UI preference.
//
// The arc is a first run, in the order a newcomer meets the thing:
// Simple tab (start it, steer it, pick a genre) → the two displays that
// sit above the tabs → Advanced (tracks, editors, your own tracks) →
// sharing it → what this actually is. Every `target` must resolve to
// exactly ONE element and every `tab` must be a real tab —
// tests/tutorial-smoke.mjs holds both, and page-boot re-checks the
// targets against the booted document (some are built by the script).
export const TUTORIAL_STEPS = [
  {
    tab: 'simple',
    target: '#toggle-play',
    text: 'Press Play — sound starts within a second, and the button becomes Finish (a musical ending) and then Stop. Pause holds the piece where it is; Next jumps to a new setup drawn from the genre\'s rules; Back returns to the one before. While it plays, Record and Save as WAV keep what you hear, from one press to the next, as a file on this device. ⌘Z (Ctrl-Z) undoes anything at all, and ⇧⌘Z redoes it. Press ? for the other keys: 1–9 load a favourite or preset.',
  },
  {
    tab: 'simple',
    target: '#genre-select',
    text: 'Pick a genre and the whole setup is drawn from its rules — tempo, chords, kit and voices, a different piece each time. Rules, beside the picker, opens every one of those rules as controls, each changeable, addable or removable, down to when a track enters — and Apply re-draws with the same dice, so only what you change, changes. Surprise me, under More, picks from every genre you have not hidden. The ☆ beside it keeps favourites and hides genres.',
  },
  {
    tab: 'simple',
    target: '#panel-simple .sliders-module',
    text: 'These dials are the whole instrument for most people. Drag up and down for the value, LEFT AND RIGHT for a range to drift between (not Tempo), or click the number to type one. Double-click restores the default; a thicker pointer is still following your drag. High Energy fills the kit, locks bass to kick, doubles arp and pad, opens filters; near 0, darker. Change at Never holds. Spread, a dial shows \'now\'. Right-click (hold on touch, or P) pins a dial here.',
  },
  {
    tab: 'simple',
    target: '#factory-presets',
    text: 'Factory presets sit under the Simple dials: starting points, not presets in the locked sense — load one and change anything. Hover one to read why it is built the way it is. Each has its own web address, so you can link straight to it. Change anything and the card says · edited ↺: press it, or ↺ Back to factory by the genre picker, to go back. Save or share, beside Create, keeps or sends your own.',
  },
  {
    tab: 'simple',
    target: '#processor-dial',
    text: 'Processor decides how hard this runs. Left alone it spans Eco to Full and picks inside that span itself, backing off when the machine gets warm; drag sideways to narrow the span, or set one tier to pin it. Eco is the coolest setting. If a patch uses more modulation connections than the tier in force is budgeted for, a line under the genre picker says so.',
  },
  {
    // The ICON, not the popover it opens: #play-along is hidden until the
    // icon is pressed, and a hidden target resolves (tutorial-smoke and
    // page-boot both passed on it) but rings nothing on the page.
    target: '#play-along-open',
    text: 'The orange piano icon — Create — is the app\'s second main door, with two doors of its own. Start: Blank slate, Help me start, Strip a layer. Write: Melody, Chords, Beat, Words, Tap a rhythm or MIDI file; Write a tune over these chords sets a melody on yours. Musical typing gives a track your keyboard, touch keys or MIDI; Capture records it; Follow my chords lets held notes pick chords; Jam makes the band follow you. The ⓘs say more.',
  },
  {
    target: '#front-scope-module',
    text: 'The oscilloscope and the piano roll sit above the tabs, so they stay put while you work. In the legend, a click hides one instrument\'s trace and Alt-click or a press-and-hold solos it; Spread gives each track a line of its own and Total adds the finished mix. The button beside them fills the screen with either display, where a second control brings the other one in below it, and the twisty folds the whole thing away.',
  },
  {
    tab: 'advanced',
    target: '#control-progression',
    text: 'Chords is the loop the piece keeps returning to. Press a chord\'s card to hear it; its notes are printed on it. The arrows move a chord through the scale; the button beside them steps it narrower or wider than Complexity plays it. Leave the box empty and the app writes the loop itself, or on Create, Write → Chords fits one to your tune. Voicing, under the cards, sets each chord\'s lowest note and width, and how often the loop changes: Hold keeps it exactly.',
  },
  {
    tab: 'advanced',
    target: '.track-rows',
    text: 'Six tracks, one line each. The lamp cycles off, auto and on; the box picks the track\'s voice, and the dials are its level and randomness. Voice chance in its editor: 0 holds your pick, Pool… says what it may move to. Edits list under Edited, ↺ Factory goes back; under more, Save voice keeps one under User, Hide this voice drops one; leaving an edit asks first. New…, last in the box, starts afresh: an instrument, a plain synth or a noise colour.',
  },
  {
    tab: 'advanced',
    target: '#voice-edit-toggle-percussion',
    text: 'Edit opens a track\'s panel: steps on top, then dials (Auto follows its Randomness); ↺ undoes edits. A spread dial grows tiny dials: left, when it moves (bar, chord, section, never); right, on a Step track, where it steps. Drag; tap to inherit. Under more, an LFO or a dial can move a spread. ×2 / ÷2 set a cell\'s worth; Triplets fits three in two. Drag across cells to tie. Outlined cells are the app\'s; edit one and the line is yours. Hover for note names.',
  },
  {
    tab: 'advanced',
    target: '#voice-edit-toggle-texture',
    text: 'Give Texture the Coloured noise or Grain cloud voice and its panel grows Spectral, Motion and Bursts rows. Wind, rain and surf all live in there — you sculpt them with the dials rather than picking a sample. The Call voice does the same for birdsong: a pitch sweep, two formants and a cadence. Hover any dial to read what you will hear; the chip by the track name says which kind of synthesis makes the sound, and pressing it opens a short lesson on it.',
  },
  {
    tab: 'advanced',
    target: '#add-track',
    text: 'Add track gives you tracks of your own, under the six built-in ones: name it (a name no other row shows), say whether it is melodic or percussive, and it gets a row, a voice and an editor like the rest. Six of your own is the limit, and only your own can be removed.',
  },
  {
    tab: 'advanced',
    target: '#preset-share',
    text: 'Advanced comes in three sections — Sound, Music, Presets — each showing the essentials, with more beside its heading for the rest. Sound\'s more ends on Polish: Glue, Drive and Tone for the whole mix, off until you turn them. Presets\' more holds Share, a link of the style it grew from plus your changes: nothing is uploaded, so it pastes anywhere, under a three-word name. Save keeps a setup on this device. A link you open is stored only once you Save it.',
  },
  {
    target: null,
    text: 'Nothing here is AI and nothing is a recording. Every note is worked out as you listen by ordinary code running in this tab — the same rules you can see and change on the Advanced tab. What you make stays on this device unless you hand someone a link.',
  },
];

// v0.0.184 (unit 15 of docs/synthesis-programme.md): the engine lessons.
// One chapter per engine, three or four moves each, on the real dials of
// the editor the chip was pressed in: every `target` is a selector INSIDE
// that editor (`#voice-editor-<track>` is prefixed at run time), and
// every step names the dial, says what to drag and what to listen for.
// The tour is capped at fourteen steps by its own test, so these are
// chapters of their own, rendered by the same panel and held by
// tests/tutorial-smoke.mjs (copy) and tests/page-boot.mjs (every target
// resolves to exactly one dial in its home editor, on its home voice).
export const LESSON_CHAPTERS = [
  {
    engine: 'subtractive',
    track: 'pad',
    voice: 'warm',
    label: 'Subtractive in three moves',
    steps: [
      {
        target: '.patch-controls .knob-cell[data-field="filter.cutoff"]',
        text: 'A subtractive voice starts bright and takes away. This is Cutoff, the filter: drag it down and the top end goes first, so the sound turns muffled and distant; drag it up and everything comes back. Listen for the moment the buzz of the saws disappears and only the body is left.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="filter.q"]',
        text: 'Resonance is a peak at the cutoff. Drag it up a little and the sound gains body right where the filter sits; drag it far and it starts to whistle at one pitch. Now move Cutoff again and the whistle follows it — that following whistle is the sound of a synth being swept.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="filter.envAmount"]',
        text: 'Env amount lets each note open the filter as it starts and let it close again. Drag it up and every note begins bright and settles dark, the shape a plucked or a struck sound has. Drag it to zero and the filter holds still, whatever the note does.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="adsr.release"]',
        text: 'Release is how long a note takes to fade once it ends. Drag it short and the pad stops dead between chords; drag it long and each chord lingers under the next. Everything you just did is subtractive synthesis: a rich wave, a filter, an envelope. Every other engine still ends in these two dials.',
      },
    ],
  },
  {
    engine: 'fm',
    track: 'melody',
    voice: 'bell',
    label: 'FM in three moves',
    steps: [
      {
        target: '.patch-controls .knob-cell[data-field="fm.ratio"]',
        text: 'FM is one sine wobbling the pitch of another thousands of times a second, and the wobble adds overtones. Ratio is how fast the wobble runs, as a multiple of the note: drag it onto a whole number and the tone turns harmonic, organ-like; between whole numbers it rings like a bell or a piece of metal.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="fm.depth"]',
        text: 'Depth is how hard the wobble drives the tone. Drag it down to nothing and you hear the bare carrier, a plain sine; drag it up and brightness and grit pour in. This dial is what a filter cutoff is to a subtractive voice: the amount of top end, only made rather than removed.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="fm.bite"]',
        text: 'Bite is how long the brightness lasts after the note starts. Short and every note is a snap that mellows at once, the way a struck tine does; long and it stays bright into the tail. Listen to the first fifty milliseconds of each note as you move it: that is where FM sounds live.',
      },
    ],
  },
  {
    engine: 'additive',
    track: 'melody',
    voice: 'stab',
    label: 'Additive in three moves',
    steps: [
      {
        target: '.patch-controls .knob-cell[data-field="additive.p1"]',
        text: 'An additive voice is built up from partials, each a sine at its own level, the way an organ stacks drawbars. P1 is the fundamental, the note itself. Drag it down and the note thins to its overtones alone; drag it back up and the body returns. Nothing is filtered here, only added.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="additive.p3"]',
        text: 'P3 is the third partial, an octave and a fifth above the note: the hollow, reedy colour of a clarinet or a drawbar organ. Drag it up and the tone turns nasal and bright; drag it to nothing and it goes round and flute-like. Each bar is one colour you can add or take away.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="additive.stretch"]',
        text: 'Stretch pulls the upper partials off the harmonic series. At zero they sit in tune and the tone reads as one note; drag right and they go sharp, and the sound turns bell-like and shimmering; drag left and it goes flat and dull. Real bells and bars are stretched, which is why they ring rather than hum.',
      },
    ],
  },
  {
    engine: 'physical',
    track: 'arp',
    voice: 'marimba',
    label: 'Modal in three moves',
    steps: [
      {
        target: '.patch-controls .knob-cell[data-field="modal.material"]',
        text: 'A modal voice is a model of a struck object: the overtones a real bar, tube or skin rings at, each dying away at its own rate. Material picks the object. Step it from wood to metal and the same note rings with a tube\'s overtones instead of a bar\'s; glass is pure and high, bell deep and clangorous.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="modal.hardness"]',
        text: 'Hardness is how hard the mallet strikes. Drag it down and the click softens and the upper overtones fall away, a felt mallet; drag it up and the strike sharpens and the overtones come forward, a hard rubber one. The note is the same; the way it is hit is what you are changing.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="modal.damping"]',
        text: 'Damping is how quickly the ring dies. Left and the object rings freely; right and it is choked as if a hand rests on it. Listen to the tail of each note as you move it: in a modal voice the tail is the instrument, and damping is the difference between a marimba and a wood block.',
      },
    ],
  },
  {
    engine: 'noise',
    track: 'texture',
    voice: 'colour',
    label: 'Noise in three moves',
    steps: [
      {
        target: '.patch-controls .knob-cell[data-field="source.tilt"]',
        text: 'A noise voice has no pitch to start from: noise is the source and the dials sculpt it. Tilt is the colour of the bed. Drag it left and it turns brown and rumbling, like distant traffic; drag it right and it flattens to white, like a radio between stations. Wind, rain and surf all start here.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="source.bandCentre"]',
        text: 'Band is where a resonant peak sits in the noise, the pitch you hear inside it. Drag it low and the bed rumbles; drag it high and it hisses and whistles. Width, beside it, decides whether that peak is a narrow whistle at one pitch or as wide as open weather.',
      },
      {
        target: '.patch-controls .knob-cell[data-field="source.burst"]',
        text: 'Density is how many grains land each second. Drag it up from nothing and single droplets become rain and then a downpour; Sharpness, beside it, is the character of each drop, soft and damp or dry and crackling. Nothing here is a recording: every grain is made as you listen.',
      },
    ],
  },
];

// v0.0.203: chapters about the RULES rather than an engine's dials. A
// lesson chapter lives inside one editor and rings dials by field; a rule
// chapter walks the whole page, sets its own scene (a genre, an open
// editor), and each step may reveal a layer of the rule or open the Pool
// editor first. Targets are full selectors and each must resolve to ONE
// element once its step has run; tests/page-boot.mjs walks them.
// The order below is Pool first, then Chance: the Pool editor's Done
// lifts a Chance of Hold back up when it leaves two or more voices, so
// Hold is the last thing set. (The owner's order was Chance first.)
export const RULE_CHAPTERS = [
  {
    id: 'hold-voice',
    button: 'tutorial-chapter-hold',
    label: 'Hold the melody\'s voice',
    genre: 'g:synthwave',
    track: 'melody',
    steps: [
      {
        target: '#voice-editor-melody .rule[data-rule="voice"] .rule-now-value',
        text: 'Synthdrive is playing and its Melody editor is open. This is the melody\'s Voice rule, and Now is the voice you hear. Listen for a while: the melody sometimes slips from Keys to another voice, the birdsong of Call among them, with nothing in the way. That is a rule, and the next moves are where you take hold of it.',
      },
      {
        target: '#voice-rule-pool-melody',
        reveal: 'pool',
        text: 'Pool is the list of voices a redraw may move the melody to. Press Edit… to open it. If a layer is folded away, the rule\'s more button, or the Rules show choice at the top of the Advanced tab, brings it back.',
      },
      {
        target: '#voice-blend-editor .blend-row[data-voice="call"] .blend-remove',
        open: 'pool',
        text: 'Press the cross on Call to take it out of the Pool. The other voices stay, so the melody may still move, but never to this one. Removing it changes your copy of the rule until you press Done.',
      },
      {
        target: '#voice-blend-editor .blend-actions .secondary-button:last-child',
        open: 'pool',
        text: 'Press Done. The Pool is now kept without Call. Done also lifts a Chance of Hold back up when two or more voices are left, which is why Hold comes last: the next move sets it.',
      },
      {
        target: '#voice-editor-melody .rule[data-rule="voice"] .rule-chance-slot',
        reveal: 'chance',
        text: 'Chance is how often a redraw happens, and the dial reads Hold at the bottom. Drag Voice chance all the way down to Hold and the melody keeps the voice it has for good. Choose Next afterwards and the rule is still yours: Next keeps held rules and redraws the rest.',
      },
    ],
  },
  {
    id: 'own-sound',
    button: 'tutorial-chapter-sound',
    label: 'Make a sound of your own',
    voice: 'keys',
    track: 'melody',
    steps: [
      {
        target: '#voice-editor-melody .ve-finder',
        text: 'Melody is on Keys, and its more fold is open. A sound in mind? turns words into a voice. Press a word, say bright or warm: the voice that says it goes on the track at once, with the dials it names moved a third of the way, and the line below says which. Press another to add to it. Undo takes it back.',
      },
      {
        target: '#voice-editor-melody .ve-sample-match',
        text: 'Match a sample starts from a sound you already have. Choose a sound file, or press Record a note and sing or play one note; it stops after four seconds, or when you press again. The app measures the note and sets this track to the closest stock voice. The recording is never kept or played, and a file is never uploaded.',
      },
      {
        target: '#voice-editor-melody .ve-header .ve-engine',
        text: 'The engine chip names how this voice makes its sound, and the dials below show that engine\'s section. Pick another voice in the track\'s voice list to meet the others: FM (Bell), Additive (Organ stab), Plucked string, Pulse (Sync lead), and Modal on the Texture\'s Chimes. Each brings its own section of dials. Press the chip for a short lesson.',
      },
      {
        target: '#voice-editor-melody .patch-controls .knob-cell[data-field="filter.type"]',
        text: 'Type chooses what the filter lets through. Drag it to the last stop, Vowel. Cutoff gives way to a Vowel dial that moves through u, o, a, e and i, shaping the sound like a mouth. Play something and drag Vowel slowly; listen for the voice-like colour changing. Resonance sharpens each vowel.',
      },
      {
        target: '#voice-editor-melody [data-track-field="drive"]',
        text: 'Drive adds tape-style warmth to this track alone. At the left it is off. A little way in the notes take a gentle glow; at the right they are thick and saturated. Drag it up slowly and listen for the sound growing fuller, then rougher. Back at zero it is off again, and the change fades in and out rather than clicking.',
      },
    ],
  },
  {
    id: 'rebuild',
    button: 'tutorial-chapter-rebuild',
    label: 'Rebuild Synthdrive by hand',
    genre: 'g:synthwave',
    steps: [
      {
        target: '#recipe-toggle',
        text: 'Synthdrive is on. Recipe lists every rule it is playing by, in the order you would set them. Open it, press Copy as text, and paste the sheet somewhere you can see it: the next step empties the app. Nothing on the sheet is secret, so you can build this piece again from nothing.',
      },
      {
        target: '#blank-slate',
        text: 'Press Blank slate. Every instrument goes Off, the grids clear and the genre goes. Undo brings Synthdrive back if you change your mind. From here, every sound is one you put there.',
      },
      {
        target: '#root',
        text: 'Start with the lines under Piece. Root and Scale are here, Tempo is in Sound above, and Time signature and Structure are behind more. A dial takes a typed value: click the number under it and type the one on your sheet, or two numbers such as 40-60 for a dial that drifts between two ends.',
      },
      {
        target: '.progression-input',
        text: 'Type the Chords line here just as it is written, then press Enter. Voicing, under the cards, says which note of each chord is lowest: set each one to match its line, then the Loop chance and its pool. Press Play once an instrument is on, and the loop is already Synthdrive\'s.',
      },
      {
        target: '#track-lamp-pad',
        text: 'Now the instruments, one at a time. Press the lamp until it reads the State on your sheet, pick the Voice, then set Level and Randomness on the same row. You will hear the piece fill up in the order you add them. Joins at belongs to the genre\'s Rules, so leave it until last.',
      },
      {
        target: '#voice-edit-toggle-pad',
        text: 'Edit holds the rest of that instrument\'s lines: its chances and pools, its feel, its steps and every dial of its sound. When you have done them all, open Recipe again and compare. It plays by the same rules now, so it is the same piece of music, though never note for note.',
      },
    ],
  },
];
