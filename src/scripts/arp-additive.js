/**
 * v0.0.228 — one bar of the additive process, pure and draw-free. `state` is
 * where the process stood at the bar's first grid slot (`null` = it is just
 * starting: two notes, position 0); `slots` the bar's arp grid slots, sounded
 * or not; `length` the figure's length this bar. Returns the cell position
 * and cell length of every slot, and the state at the next bar's first slot.
 * A stage changes only at a CELL boundary — straight after the cell's
 * `every`-th complete repetition — so no repetition is ever cut short, and a
 * slot that is silent still counts (a rest is a place in the cell).
 */
export function planArpAdditive(state, slots, length, every, mode = 'grow') {
  const L = Math.max(1, Math.floor(length) || 1);
  const first = Math.min(2, L);
  const n = Math.max(1, Math.round(every) || 1);
  const s = state ? { ...state } : { stage: first, pos: 0, reps: 0, dir: 1 };
  // A figure that shrank under the process (a thinner chord) clamps the cell.
  if (s.stage > L) s.stage = L;
  if (s.stage < first) s.stage = first;
  if (s.pos >= s.stage) s.pos = 0;
  const pos = new Array(slots);
  const stage = new Array(slots);
  for (let i = 0; i < slots; i++) {
    pos[i] = s.pos;
    stage[i] = s.stage;
    s.pos += 1;
    if (s.pos < s.stage) continue;
    s.pos = 0;
    s.reps += 1;
    if (s.reps < n) continue;
    s.reps = 0;
    if (mode === 'grow-shrink') {
      if (s.dir > 0 && s.stage >= L) s.dir = -1;
      else if (s.dir < 0 && s.stage <= first) s.dir = 1;
      s.stage = Math.min(L, Math.max(first, s.stage + s.dir));
    } else {
      s.stage = s.stage >= L ? first : s.stage + 1;
    }
  }
  return { pos, stage, next: s };
}
