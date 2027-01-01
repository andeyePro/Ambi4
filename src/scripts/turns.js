/**
 * Who plays when. A track on Auto with a share (`plays`) takes turns with the
 * others: every few bars, always where a phrase of the chord loop starts, the
 * players are chosen again, so that over a piece each has played its share.
 *
 * Pure and seeded. See docs/engine-v2-contract.md, "Taking turns".
 */

/** A turn begins where a phrase does. */
const PHRASE = 4;

/**
 * The players, bar by bar. `at(bar, rules)` gives the Set of names playing in
 * `bar`. `rules`: `tracks` (`{ name, share }`), `turns` from cleanTurns in ending.js, `from`
 * the bar the turns begin (everyone plays before it), `loop` the chord loop's
 * length in bars, which no turn runs across, and `least`, how many of them must
 * always be playing. Each turn owes each track its share of the bars; the ones
 * owed most play, with a little luck, as many as the shares add up to. A track
 * therefore comes in as another leaves. None is out for more than two of the
 * longest turns, unless its share is under a quarter. `draw(key)` is a seeded
 * number in 0..1, the same one for the same key.
 */
export function makeTurns(draw) {
  let made = '';
  let turn = null;
  const first = ({ tracks, turns, from }) => ({
    k: -1, start: from, end: from, playing: new Set(tracks.map(({ name }) => name)),
    owed: tracks.map(({ name }) => (draw(`start|${name}`) - 0.5) * turns.max),
    out: tracks.map(() => 0),
  });
  const next = (was, { tracks, turns, from, loop, least }) => {
    const k = was.k + 1;
    const room = loop - ((was.end - from) % loop);
    const lengths = [];
    for (let bars = turns.min; bars <= Math.min(turns.max, room); bars += PHRASE) if (room === bars || room - bars >= turns.min) lengths.push(bars);
    // Longer turns are likelier, each by its length: a whole chorus says more than a phrase of it.
    let left = draw(`length|${k}`) * lengths.reduce((sum, length) => sum + length, 0);
    const bars = lengths.find((length) => (left -= length) < 0) ?? Math.min(room, turns.max);
    const owed = was.owed.map((debt, i) => debt + tracks[i].share * bars);
    const many = Math.min(tracks.length, Math.max(least, Math.round(owed.reduce((sum, debt) => sum + debt, 0) / bars)));
    const rank = tracks.map(({ name, share }, i) => {
      const late = was.out[i] + bars > turns.max * Math.max(2, 0.5 / share);
      return { i, want: (late ? 1e6 : 0) + owed[i] + (draw(`who|${k}|${name}`) - 0.5) * bars * 0.6 };
    }).sort((a, b) => b.want - a.want);
    const playing = new Set(rank.filter(({ want }, n) => n < many || want > 1e5).map(({ i }) => tracks[i].name));
    return {
      k, start: was.end, end: was.end + bars, playing,
      owed: owed.map((debt, i) => debt - (playing.has(tracks[i].name) ? bars : 0)),
      out: was.out.map((out, i) => (playing.has(tracks[i].name) ? 0 : out + bars)),
    };
  };
  return {
    at(bar, rules) {
      const key = JSON.stringify(rules);
      if (key !== made || !turn || bar < turn.start) { made = key; turn = first(rules); }
      while (bar >= turn.end) turn = next(turn, rules);
      return turn.playing;
    },
  };
}
