/**
 * What a person has kept: presets, voices, genres, layouts, favourites, pins
 * and the hidden list. Pure (no DOM, no storage), so a test can prove it.
 *
 * Two jobs, one rule: nothing anybody made is replaced by something they did
 * not see.
 *
 *   mergeKept   two tabs on one store. Each tab held a whole list and wrote it
 *               whole, so the later write took away what the other had just
 *               saved. A list is now merged against what this tab last knew
 *               the store to hold (`base`): added there is added here, deleted
 *               there is deleted here, and one thing changed in both is kept
 *               twice, the other tab's under a numbered name.
 *   buildCopy / readCopy   the one file out, and the same file in. Opening it
 *               is a merge against an empty base, so it only ever adds.
 *
 * A KIND says what an entry is: id(entry), and copyOf(entry, taken) which
 * returns the same work under an id and a name not in `taken`. A kind without
 * copyOf holds plain marks (a favourite, a pin): this tab's stands.
 */

/** JSON with sorted keys: two entries are the same work when this matches. */
export function canonical(value) {
  return JSON.stringify(value, (key, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const out = Object.create(null);
    for (const k of Object.keys(v).sort()) out[k] = v[k];
    return out;
  }) ?? 'null';
}

/** "Calm" when free, else "Calm 2", "Calm 3"… cut so the number always fits. */
export function freeName(name, isTaken, max = 60) {
  const clean = String(name);
  if (!isTaken(clean)) return clean;
  const plain = clean.replace(/ \d{1,4}$/, '');
  const stem = plain !== clean && isTaken(plain) ? plain : clean;
  for (let n = 2; ; n += 1) {
    const tail = ` ${n}`;
    const tried = [...stem].slice(0, Math.max(1, max - tail.length)).join('').trimEnd() + tail;
    if (!isTaken(tried)) return tried;
  }
}

/** id -> canonical text, the form a base is remembered in (entries mutate). */
export function shapeOf(list, kind) {
  return new Map(list.map((entry) => [kind.id(entry), canonical(entry)]));
}

/**
 * Three-way merge. `base` is a shapeOf map; mine and theirs are lists.
 * Returns { list, gone, copied, mineMoved, theirsMoved }: `gone` the entries
 * of mine another tab deleted, mineMoved/theirsMoved whether the result
 * differs from what each side holds.
 */
export function mergeKept(base, mine, theirs, kind) {
  const mineShape = shapeOf(mine, kind);
  const theirShape = shapeOf(theirs, kind);
  const theirById = new Map(theirs.map((entry) => [kind.id(entry), entry]));
  const list = [];
  const gone = [];
  const spare = [];
  for (const entry of mine) {
    const id = kind.id(entry);
    const untouched = base.has(id) && base.get(id) === mineShape.get(id);
    if (!theirById.has(id)) {
      if (untouched) gone.push(entry);
      else list.push(entry);
    } else if (theirShape.get(id) === mineShape.get(id)) {
      list.push(entry);
    } else if (untouched) {
      list.push(theirById.get(id));
    } else {
      list.push(entry);
      // Changed here AND there: both are somebody's work.
      if (base.get(id) !== theirShape.get(id)) spare.push(theirById.get(id));
    }
  }
  for (const entry of theirs) {
    const id = kind.id(entry);
    if (mineShape.has(id)) continue;
    // Not in mine: added there, or deleted here. A deletion stands unless the
    // other side has changed the thing since.
    if (!base.has(id) || base.get(id) !== theirShape.get(id)) list.push(entry);
  }
  const copied = [];
  if (kind.copyOf) {
    for (const entry of spare) {
      const copy = kind.copyOf(entry, [...list, ...theirs]);
      // The same work may already be here under its numbered name (the same
      // file opened twice): the name aside, is anything different?
      if (list.some((have) => kind.sameWork(have, entry))) continue;
      list.push(copy);
      copied.push(copy);
    }
  }
  const shape = shapeOf(list, kind);
  const differs = (other) => shape.size !== other.size || [...shape].some(([id, text]) => other.get(id) !== text);
  return { list, gone, copied, mineMoved: differs(mineShape), theirsMoved: differs(theirShape) };
}

const without = (entry, keys) => canonical(Object.fromEntries(Object.entries(entry).filter(([key]) => !keys.includes(key))));

/** Entries named by the person and found by that name: presets, layouts. */
export const byName = (max) => ({
  id: (entry) => entry.name,
  copyOf: (entry, all) => ({ ...entry, name: freeName(entry.name, (n) => all.some((e) => e.name === n), max) }),
  sameWork: (a, b) => without(a, ['name']) === without(b, ['name']),
});

/** Entries with a minted id and a name over it: voices ('id'), genres ('slug'). */
export const byId = (key, prefix, max = 40) => ({
  id: (entry) => entry[key],
  copyOf: (entry, all) => ({
    ...entry,
    [key]: `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: freeName(entry.name, (n) => all.some((e) => e.name === n), max),
  }),
  sameWork: (a, b) => without(a, ['name', key]) === without(b, ['name', key]),
});

/** Plain marks: a list of strings. */
export const marks = { id: (entry) => entry };

// ---- the file -------------------------------------------------------------

export const COPY_KIND = 'ambi4-copy';
export const COPY_VERSION = 1;

/** The file's text. `parts` is { presets, voices, genres, layouts, … }. */
export function buildCopy(parts, { version = '', made = new Date().toISOString() } = {}) {
  return JSON.stringify({ kind: COPY_KIND, v: COPY_VERSION, app: version, made, ...parts }, null, 1);
}

/**
 * The file read back: { parts, newer } or { error } with the reason in words
 * a person can act on. Also takes what Copy JSON writes, one preset.
 */
export function readCopy(text) {
  let data = null;
  try {
    data = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    return { error: /^\s*\{/.test(String(text)) && String(text).includes(COPY_KIND)
      ? 'That file is damaged or was cut short, so nothing from it was added.'
      : 'That file was not saved by Ambi4, so nothing was added.' };
  }
  const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  if (isObject(data) && data.kind === undefined && typeof data.name === 'string' && isObject(data.params)) {
    return { parts: { presets: [{ name: data.name, params: data.params }] }, newer: false };
  }
  if (!isObject(data) || data.kind !== COPY_KIND) return { error: 'That file was not saved by Ambi4, so nothing was added.' };
  const { kind: _kind, v, app: _app, made: _made, ...parts } = data;
  return { parts, newer: Number(v) > COPY_VERSION };
}
