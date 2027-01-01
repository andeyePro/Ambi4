/**
 * A bass pattern: one bar of sixteenths on a single root, made once for a
 * piece, that comes round again and again. Octaves and a few darker notes
 * stand out from the root, some steps are silent, some are accented, and some
 * slide into the next.
 *
 * Pure and seeded: the same `draw` gives the same pattern. The engine says
 * which notes the scale allows and when a bar begins (ambient-engine.js,
 * patternEvents). See docs/engine-v2-contract.md, "The bass pattern".
 */

/** How much likelier each interval above the root is to be the colour: the flat second, the minor third, the flat seventh. */
const COLOURS = { 1: 4, 3: 4, 10: 3, 7: 1.5, 2: 1, 5: 1, 8: 1, 6: 0.5 };
/** The bars between one chance of a change and the next. */
export const PATTERN_TURN = 4;

/** `count` of `items`, the lowest scores first. */
const lowest = (items, count, score) => items.map((item) => [score(item), item])
  .sort((a, b) => a[0] - b[0]).slice(0, count).map(([, item]) => item);
/** A share of `of`, and at least one where any at all is asked for. */
const share = (amount, of) => (amount > 0 ? Math.min(of, Math.max(1, Math.round(amount * of))) : 0);

/** Two intervals the scale has, the darker the likelier; a pattern keeps to them. */
function coloursOf(scale, draw) {
  const own = [...new Set(scale)].filter((step) => step > 0 && step < 12);
  return lowest(own, 2, (step) => Math.log(draw(`colour|${step}`) + 1e-9) / -(COLOURS[step] ?? 0.2));
}

/** Can step `i` slide? Only into a sounding step at another pitch, in the same bar. */
const slides = (steps, i) => steps[i].on && steps[i + 1]?.on === true && steps[i].tone !== steps[i + 1].tone;

function home({ slots, scale, notes, octaves, colour, accents, slides: slid }, draw) {
  const colours = coloursOf(scale, draw);
  const all = Array.from({ length: slots }, (_, i) => i);
  const sounding = new Set([0, ...lowest(all.slice(1), share(notes, slots) - 1, (i) => draw(`on|${i}`))]);
  const rest = all.filter((i) => i > 0 && sounding.has(i));
  const high = new Set(lowest(rest, share(octaves, rest.length), (i) => draw(`octave|${i}`)));
  const plain = rest.filter((i) => !high.has(i));
  const dark = new Set(colours.length ? lowest(plain, share(colour, rest.length), (i) => draw(`dark|${i}`)) : []);
  const steps = all.map((i) => ({
    on: sounding.has(i),
    tone: high.has(i) ? 12 : dark.has(i) ? colours[draw(`which|${i}`) < 0.6 ? 0 : colours.length - 1] : 0,
    accent: false,
    slide: false,
  }));
  // A note that stands out from the root is the likelier to be accented.
  for (const i of lowest(all.filter((n) => sounding.has(n)), share(accents, sounding.size), (n) => draw(`accent|${n}`) - (steps[n].tone ? 0.25 : 0))) steps[i].accent = true;
  const wanted = share(slid, sounding.size);
  for (const i of lowest(all.filter((n) => slides(steps, n)), wanted, (n) => draw(`slide|${n}`))) steps[i].slide = true;
  return { steps, colours, wanted };
}

/** One small change: at most two steps of the bar are different afterwards. */
function change(was, rules, draw) {
  const steps = was.steps.map((step) => ({ ...step }));
  const { colours, wanted } = was;
  const pick = (list, key) => list[Math.floor(draw(key) * list.length)];
  const all = steps.map((_, i) => i);
  const on = all.filter((i) => i > 0 && steps[i].on);
  const free = all.filter((i) => slides(steps, i) && !steps[i].slide);
  const slid = all.filter((i) => steps[i].slide);
  const roll = draw('kind');
  const tones = [0, ...(rules.octaves > 0 ? [12] : []), ...(rules.colour > 0 ? colours : [])];
  if (free.length && wanted > 0 && (slid.length < wanted || roll < 0.15)) {
    if (slid.length >= wanted) steps[pick(slid, 'from')].slide = false;
    steps[pick(free, 'to')].slide = true;
  } else if (roll < 0.5 && on.length && tones.length > 1) {
    const i = pick(on, 'step');
    steps[i].tone = pick(tones.filter((tone) => tone !== steps[i].tone), 'tone');
  } else if (roll < 0.7 && steps.some((step) => step.accent) && on.some((i) => !steps[i].accent)) {
    steps[pick(all.filter((i) => steps[i].accent), 'from')].accent = false;
    steps[pick(on.filter((i) => !was.steps[i].accent), 'to')].accent = true;
  } else if (on.length && steps.some((step) => !step.on)) {
    const from = pick(on, 'from');
    const to = pick(all.filter((i) => !steps[i].on), 'to');
    steps[to] = { ...steps[from], slide: false };
    steps[from] = { on: false, tone: 0, accent: false, slide: false };
  }
  // A slide whose next step has gone, or is now the same note, is no slide.
  for (const i of all) if (steps[i].slide && !slides(steps, i)) steps[i].slide = false;
  return { steps, colours, wanted };
}

/**
 * The pattern, bar by bar. `at(bar, rules)` gives `bar`'s steps, each
 * `{ on, tone, accent, slide }`, `tone` in semitones above the root. `rules`:
 * `slots` (sixteenths in the bar), `scale` (semitones above the root), and the
 * dials, each 0..1: `notes`, `octaves`, `colour`, `accents`, `slides`, and
 * `changes`, the chance every four bars that a step or two is different.
 * `draw(key)` is a seeded number in 0..1, the same one for the same key.
 */
export function makeBassPattern(draw) {
  let made = '';
  let turn = 0;
  let state = null;
  return {
    at(bar, rules) {
      const { changes, ...shape } = rules;
      const key = JSON.stringify(shape);
      const wanted = Math.max(0, Math.floor(bar / PATTERN_TURN));
      if (key !== made || !state || wanted < turn) { made = key; turn = 0; state = home(rules, draw); }
      while (turn < wanted) {
        turn += 1;
        if (draw(`change|${turn}`) < changes) state = change(state, rules, (what) => draw(`change|${turn}|${what}`));
      }
      return state.steps;
    },
  };
}
