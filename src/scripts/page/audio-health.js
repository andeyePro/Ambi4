/**
 * The ⓘ of the Processor, the sleep timer and Schedule start, and the one-page
 * rule. A part of the generator page (src/pages/index.astro), fetched after the
 * page is usable. Nothing here leaves the device.
 */
const WORDS = 'How hard the generator may work. Eco, Low, Med and Full each cap how many notes can sound at once and how often the visuals redraw — the readout under the dial shows both, and Full has no note cap. At a cap, the quietest note already sounding fades early to make room; no note is left out for it. Left across the whole dial (the readout says Auto), or dragged sideways to a narrower span, it watches how busy your device is and picks a level inside that span, naming the one it chose in brackets; set one level to stay on it. A lower level turns the busiest tracks down a little and shortens the longest reverb tails; your own Level and Reverb tail settings are never overwritten, so raising it brings them back.';
const SLEEP = 'Pick 15 min, 30 min, 1 h, 2 h, or type any number of minutes (1 to 720 — a larger number is held to 720) and Start. While it counts down a chip shows the time left; when it reaches zero a playing piece finishes musically — it resolves and fades — instead of cutting off. Cancel stops the countdown.';
const ALARM = 'Choose a time of day and Set alarm: the music starts by itself at that time (tomorrow, if the time has already passed today). It only works while this tab stays open and the device is awake — the page asks the screen to stay on where the browser allows. If the browser refuses the automatic start you are told to press Play. Cancel clears it.';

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
    + `Interrupted ${out.interruptions || 0} times, asked back ${out.wakesAsked || 0}.`;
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
  return {
    SLEEP,
    ALARM,
    /** This page has begun to play. */
    claim() {
      channel?.postMessage(1);
      base = null;
      clearTimeout(settling);
      settling = setTimeout(() => { base = gap(); }, 3000);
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
