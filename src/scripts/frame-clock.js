/**
 * One frame clock for every canvas on the page. Each animation frame asked for
 * makes the browser run a whole frame, layout to compositor, whoever asked: two
 * drawings that each kept their own time, 30 a second, cost sixty. Here a
 * drawing says when it is next due, everyone due draws in the same frame, and
 * in between nothing is asked for at all: a timer sleeps until just before.
 */

/**
 * Device pixels per CSS pixel a canvas is drawn at: the display's own, up to 3
 * (2 was soft on a Retina screen with the browser zoomed in), and 2 on a
 * touch screen, where the third is more than half the pixels painted and
 * nothing the eye can find at the distance a phone is held.
 */
let touch; // asked once: a drawing asks for the ratio every frame
export function pixelRatio() {
  try {
    touch ??= window.matchMedia?.('(pointer: coarse)').matches;
    return Math.min(touch ? 2 : 3, window.devicePixelRatio || 1);
  } catch {
    return 1;
  }
}

const SLACK_MS = 4; // a display's own beat is not quite a sixtieth

const waiting = new Map(); // callback -> the time it is due
let frame = null; // the frame asked for
let timer = null; // or what sleeps until it is
let now = null; // the time of the frame being drawn
// How long before a frame is due it is asked for. Asked too soon, some browsers
// run one at once, for nobody; too late, and the display's beat is missed. So
// each wasted frame brings it nearer, and each late one takes it back.
let lead = 15;

const due = () => Math.min(...waiting.values());

function ask() {
  timer = null;
  frame = requestAnimationFrame(run);
}

function run(ts) {
  const late = ts - due();
  if (late < -SLACK_MS) lead = Math.max(3, lead - 4);
  else if (late > 8 && late < 100) lead = Math.min(15, lead + 4);
  now = ts;
  for (const [callback, at] of [...waiting]) {
    if (ts < at - SLACK_MS || !waiting.delete(callback)) continue;
    // One that fails takes only itself down.
    try { callback(ts); } catch (error) { setTimeout(() => { throw error; }); }
  }
  now = frame = null;
  const rest = due() - ts - lead;
  if (!waiting.size) return;
  if (rest > 0) timer = setTimeout(ask, rest);
  else ask();
}

/**
 * Call `callback(timestamp)` once, `rest` ms after the frame being drawn. Asked
 * for between frames, it joins the next one anybody is waiting for.
 */
export function onFrame(callback, rest = 0) {
  waiting.set(callback, now !== null ? now + rest : waiting.size ? due() : 0);
  if (frame === null && timer === null) ask();
}

export function offFrame(callback) {
  waiting.delete(callback);
  if (waiting.size || now !== null) return;
  clearTimeout(timer);
  if (frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
  frame = timer = null;
}
