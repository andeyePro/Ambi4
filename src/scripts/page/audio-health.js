/**
 * The ⓘ of the Processor, the sleep timer and Schedule start, and the one-page
 * rule. A part of the generator page (src/pages/index.astro), fetched after the
 * page is usable. Nothing here leaves the device.
 */
const WORDS = 'How hard the generator may work. Eco, Low, Med and Full each cap how many notes can sound at once and how often the visuals redraw — the readout under the dial shows both, and Full has no note cap. At a cap, the quietest note already sounding fades early to make room; no note is left out for it. Left across the whole dial (the readout says Auto), or dragged sideways to a narrower span, it watches how busy your device is and picks a level inside that span, naming the one it chose in brackets; set one level to stay on it. A lower level turns the busiest tracks down a little and shortens the longest reverb tails; your own Level and Reverb tail settings are never overwritten, so raising it brings them back.';
const SLEEP = 'Pick 15 min, 30 min, 1 h, 2 h, or type any number of minutes (1 to 720 — a larger number is held to 720) and Start. While it counts down a chip shows the time left; when it reaches zero a playing piece finishes musically — it resolves and fades — instead of cutting off. Cancel stops the countdown.';
const ALARM = 'Choose a time of day and Set alarm: the music starts by itself at that time (tomorrow, if the time has already passed today). It only works while this tab stays open and the device is awake — the page asks the screen to stay on where the browser allows. If the browser refuses the automatic start you are told to press Play. Cancel clears it.';
/** Two help texts of other controls, here because they are only read when asked for. */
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
