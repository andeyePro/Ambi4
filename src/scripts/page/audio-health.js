/**
 * The ⓘ of the Processor, the sleep timer and Schedule start, and the one-page
 * rule. A part of the generator page (src/pages/index.astro), fetched after the
 * page is usable. Nothing here leaves the device.
 */
const WORDS = 'How hard the generator may work. Eco, Low, Med and Full each cap how many notes can sound at once and how often the visuals redraw — the readout under the dial shows both, and Full has no note cap. At a cap, the quietest note already sounding fades early to make room; no note is left out for it. Left across the whole dial (the readout says Auto), or dragged sideways to a narrower span, it watches how busy your device is and picks a level inside that span, naming the one it chose in brackets; set one level to stay on it. A lower level turns the busiest tracks down a little and shortens the longest reverb tails; your own Level and Reverb tail settings are never overwritten, so raising it brings them back.';
const SLEEP = 'Pick 15 min, 30 min, 1 h, 2 h, or type any number of minutes (1 to 720 — a larger number is held to 720) and Start. While it counts down a chip shows the time left; when it reaches zero a playing piece finishes musically — it resolves and fades — instead of cutting off. Cancel stops the countdown.';
const ALARM = 'Choose a time of day and Set alarm: the music starts by itself at that time (tomorrow, if the time has already passed today). It only works while this tab stays open and the device is awake — the page asks the screen to stay on where the browser allows. If the browser refuses the automatic start you are told to press Play. Cancel clears it.';
/** The help texts of other controls, here because they are only read when asked for. */
const STRUCTURE = [
  'How the piece is shaped over time — which sections it moves through and how busy each one is.',
  '',
  'Auto — the piece picks its own shape, and re-picks it when you move Energy or Complexity.',
  'Drone — one continuous stretch. Nothing arrives, nothing leaves.',
  'Waves — long swells up and back down again.',
  'Build — starts sparse and adds layers over 32 bars, eases off, then builds again.',
  'ABAB — two moods alternating, so each one returns.',
  'Journey — a longer arc, six sections over 48 bars, that goes further before it comes round again.',
  'Custom — your own blocks, below: how many bars each lasts and how busy it is. They loop in order, forever.',
].join('\n');

const LINK_NAME = [
  'Every share link has its own three words, so you can say which link you mean out loud. It is a nickname the link works out for itself \u2014 not a web address, and not reserved to you.',
  '',
  'A preset can be called anything you like. The three words are separate: they are worked out from the settings in the link itself, so whoever you send it to sees the same three words, with no account and nothing stored on a server. They name the link; typing them does not open the piece \u2014 the link does.',
  '',
  'That means two things worth knowing. Renaming a preset does not change the words. Changing any setting does — even slightly — so the words you say out loud are the words for the piece as it was when you read them.',
].join('\n');

const CHORD_LOOP = [
  'The chord loop the piece keeps coming back to. Leave it empty and the app writes one for you.',
  '',
  'Every chord in the loop has a card of its own. Press one to hear it, and the notes it plays are printed on it, so you need not know a chord by its name.',
  '',
  'The arrows move a chord through the scale, and the button beside them sets it a step narrower or wider than Complexity plays it (narrower, as played, wider, then round again): how wide a chord gets is Complexity\u2019s call, and the button nudges it either side. Hear the loop plays them all in order.',
  '',
  'Chords are written as numbers of the scale, in roman numerals — the same way the built-in styles are written. I is the home chord, IV and V are the two it leans on most.',
  '',
  'Unless the genre\u2019s Rules say its chords are as written, every chord is the scale\u2019s own: whether it sounds major or minor comes from the scale, not from how you write it, so i and I are the same chord. A plain numeral is a step narrower than Complexity plays it, a 7 is as played, and a 9 a step wider.',
  '',
  'Each scale has one tense, unstable chord, the diminished one (vii in a major key). A chord you write is played as written, that one included; when the app writes or changes the loop itself, or you pick another scale under a genre\u2019s or preset\u2019s own loop, it steps round it. And a ninth that would sit a semitone above the chord\u2019s root is left out, so a wide chord never grinds against the bass.',
  '',
  'So "i VI III VII" is a common minor loop, and "I IV V IV" is about as ordinary as music gets.',
  '',
  'A loop written in a scale with more notes than the one you pick (a VII, say, in a five-note scale) is parked rather than lost: the cards are put away and the app writes its own loop until you pick a scale that has those chords, when yours comes back.',
  '',
  'As written (Genre rules, Chords), a chord is what its symbol says, in the scale or not: a capital numeral is a major chord, a small one minor, b or # before the numeral moves the root a semitone, and the ending names the colour \u2014 bII7, VI7b9, iim7b5, V7sus4. Numerals then count the major scale whatever the mode, the arrows move a chord by a semitone, the menu beside them picks its quality, Complexity does not widen it, and a loop may hold sixteen chords. The other tracks follow each chord\u2019s own notes.',
  '',
  'A genre can also make its chords from a song form (Genre rules, Chords: as written, A song form): a twelve-bar blues, say, whose chords come out different each time and always fill the twelve bars. The cards then show the chords the piece opens on.',
  '',
  'Voicing, under the cards, is how the loop is played. Now is each chord\u2019s lowest note (root position or turned over once or twice) and how wide it is. Chance is how likely the loop is to change each time round, each section or once a piece: Hold keeps it exactly, Auto lets Reprise decide. Pool is the voicings a change may pick from; empty, the loop changes its own way.',
].join('\n');

const TRACKS = 'One row per instrument. Its name is a lamp: press it to cycle Off (never plays), Auto (it comes and goes; while it waits its turn, rests stands beside its name) and On (always plays). The menu picks the voice, the level control sets how loud it is, and Edit opens that instrument\u2019s voice editor with all its controls.';

const RECIPE = [
  'Every rule behind the piece in play, in the order you would set them: the piece, its chords, then each instrument. Nothing here changes the music.',
  '',
  'Each instrument starts with what plays; more shows its chances, pools, dials, steps and sound. Press any line and the app opens the control that sets it.',
  '',
  'Copy as text takes the whole sheet, folded or not. With it beside you, a Blank slate can be built up by hand into the same piece. A dial showing two ends drifts between them, so a rebuild is the same rules rather than the same notes.',
].join('\n');

const ms = (seconds) => `${Math.round((seconds || 0) * 1000)} ms`;

/** What the device is making of the sound, as one line a person can read out. */
export function healthText(engine, lost = 0) {
  const out = engine.getOutputInfo?.() || {};
  const { late = {}, totalActiveNotes = 0 } = engine.getStats?.() || {};
  if (!out.sampleRate) return 'On this device: press Play first.';
  return `On this device: sound ${out.state}, ${out.sampleRate} Hz, ${out.mode} output, ${ms((out.baseLatency || 0) + (out.outputLatency || 0))} delay. `
    + `${totalActiveNotes} notes sounding. `
    + `Late beats ${late.count || 0}, latest wake-up ${ms(late.wake)}, working ${ms(late.lead)} ahead. `
    + `Notes left out ${late.dropped || 0}. Sound lost ${lost.toFixed(2)} s. `
    + `Interrupted ${out.interruptions || 0} times, asked back ${out.wakesAsked || 0}. Fresh starts ${out.freshStarts || 0}.`
    + (out.ahead ? ` Ready-made sound ${ms(out.ahead.reserve)}, least ${ms(out.ahead.lowest ?? out.ahead.reserve)}; ran out ${out.ahead.gaps} times.` : '');
}

/**
 * `hold(reason)` stops this page playing. Ambi4 plays from one page at a time:
 * several share one device's audio, and each costs what the first does.
 */
export function createAudioHealth({ engine, hold }) {
  let channel = null;
  try { channel = new BroadcastChannel('ambi4-playing'); } catch {}
  if (channel) channel.onmessage = () => { if (engine.running) hold(); };
  // Sound lost: how far the audio clock has fallen behind the wall clock since
  // three seconds into this stretch of playing. A block the device could not
  // work out in time never happened, as far as the audio clock knows.
  const gap = () => performance.now() / 1000 - engine.now();
  let base = null;
  let settling = 0;
  // A new clock is measured afresh, unless it follows on from the last.
  const measure = () => {
    base = null;
    clearTimeout(settling);
    settling = setTimeout(() => { base = gap(); }, 3000);
  };
  engine.on?.('rebuilt', ({ by }) => { if (by && base !== null) base += by; else measure(); });
  return {
    SLEEP,
    ALARM,
    STRUCTURE,
    LINK_NAME,
    CHORD_LOOP,
    TRACKS,
    RECIPE,
    /** This page has begun to play. */
    claim() {
      channel?.postMessage(1);
      measure();
    },
    show(box) {
      const line = document.createElement('p');
      line.className = 'audio-health';
      box.replaceChildren(WORDS, line);
      const draw = () => { line.textContent = healthText(engine, base === null || !engine.running ? 0 : Math.max(0, gap() - base)); };
      draw();
      const timer = setInterval(() => {
        if (box.hidden || !line.isConnected) clearInterval(timer);
        else draw();
      }, 1000);
    },
  };
}
