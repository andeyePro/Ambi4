/**
 * Take down a published preset at its maker's request. The owner decides; this
 * does everything after that. docs/deploying.md, "Taking a preset down".
 *
 *   node scripts/takedown.mjs <reference>
 *       the reference the maker was shown when they submitted it. Removes that
 *       preset, leaves its address saying it was removed at its maker's
 *       request, builds the site, checks the build no longer holds it, and
 *       commits. It never pushes.
 *   ... --check
 *       only say which preset that is.
 *   node scripts/takedown.mjs "<name or address>" --without-reference
 *       for a maker who has lost it, once the owner is sure who is asking.
 *   node scripts/takedown.mjs --stamp <slug> <reference>
 *       when PUBLISHING a submitted preset: ties it to its submission.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRESETS = 'src/data/factory-presets.json';
const REMOVED = 'src/data/removed-presets.json';
const LINK_BASES = 'src/data/link-bases-0318.json';
const BASELINE = 'tests/audio-reference-baseline.json';
const FILES = [PRESETS, REMOVED, LINK_BASES, BASELINE];

class Refusal extends Error {}

/** As typed by hand: any case, any spacing, and the letters a reference never has read as the digits they look like. */
export const plainReference = (text) => String(text).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
const isReference = (text) => /^[0-9A-HJKMNP-TV-Z]{16}$/.test(plainReference(text));

/**
 * What a published preset carries. The list is public, so it holds the hash:
 * only the maker and the owner can quote the reference itself.
 */
export const submissionOf = (reference) => createHash('sha256').update(plainReference(reference)).digest('hex');

/** The one published preset `asked` means, or a refusal. Never a guess. */
export function findPreset(presets, removed, asked, withoutReference = false) {
  const query = String(asked ?? '').trim();
  if (!query) throw new Refusal('Which preset? Give the reference its maker was shown.');
  if (isReference(query)) {
    const hash = submissionOf(query);
    const matches = presets.filter((p) => p.submission === hash);
    if (matches.length > 1) throw new Refusal(`That reference is on ${matches.length} presets: ${matches.map((p) => p.slug).join(', ')}. Name one by its address, with --without-reference.`);
    if (matches.length) return matches[0];
  }
  const address = /^(?:https?:\/\/[^/]+)?\/([^/?#]+)\/?$/.exec(query)?.[1];
  const matches = presets.filter((p) => p.slug === (address ?? query) || (!address && p.name.toLowerCase() === query.toLowerCase()));
  if (matches.length > 1) {
    throw new Refusal(`"${query}" could be any of ${matches.length} presets. Give the address of the one you mean: ${matches.map((p) => `/${p.slug}`).join(', ')}.`);
  }
  if (!matches.length) {
    const gone = removed.find((p) => p.slug === (address ?? query));
    if (gone) throw new Refusal(`/${gone.slug} was already taken down on ${gone.removed}.`);
    const near = presets.filter((p) => `${p.slug} ${p.name}`.toLowerCase().includes((address ?? query).toLowerCase()));
    throw new Refusal(`No published preset has that reference, name or address.${near.length ? ` Close: ${near.map((p) => `${p.name} (/${p.slug})`).join(', ')}.` : ''}`);
  }
  if (!withoutReference) {
    throw new Refusal(matches[0].submission
      ? `${matches[0].name} (/${matches[0].slug}) came from a submission. Ask for the reference its maker was given and use that, so nobody can have somebody else's preset removed. If they have lost it and you are sure it is theirs, add --without-reference.`
      : `${matches[0].name} (/${matches[0].slug}) has no submission reference: it is one of our own, or was published without one. To remove it all the same, add --without-reference.`);
  }
  return matches[0];
}

/** The list's own text with one entry changed, and every other byte as it was. */
function editEntry(text, slug, edit) {
  const entries = [...text.matchAll(/^ {2}\{\n[\s\S]*?^ {2}\}/gm)].map((m) => m[0]);
  const kept = entries.map((entry) => (JSON.parse(entry).slug === slug ? edit(entry) : entry)).filter(Boolean);
  const out = kept.length ? `[\n${kept.join(',\n')}\n]\n` : '[]\n';
  const want = JSON.parse(text).map((p) => (p.slug === slug ? JSON.parse(edit(JSON.stringify(p, null, 2)) || 'null') : p)).filter(Boolean);
  if (!isDeepStrictEqual(JSON.parse(out), want)) throw new Refusal(`${PRESETS} is not laid out as expected, so nothing was changed.`);
  return out;
}

/** The files as they should be once `slug` is gone. `files` and the result are { path: text }. */
export function withoutPreset(files, slug, day) {
  if (JSON.parse(files[PRESETS]).length < 2) throw new Refusal('That is the only preset left, and the site needs one.');
  const out = { ...files, [PRESETS]: editEntry(files[PRESETS], slug, () => '') };
  // The address and the day. Not the name, the reference or who asked.
  out[REMOVED] = `${JSON.stringify([...JSON.parse(files[REMOVED]), { slug, removed: day }], null, 2)}\n`;
  const bases = JSON.parse(files[LINK_BASES]);
  if (bases.presets[slug]) {
    delete bases.presets[slug];
    out[LINK_BASES] = `${JSON.stringify(bases)}\n`;
  }
  const baseline = JSON.parse(files[BASELINE]);
  if (baseline.configs[`preset:${slug}`]) {
    delete baseline.configs[`preset:${slug}`];
    out[BASELINE] = `${JSON.stringify(baseline, null, 2)}\n`;
  }
  return out;
}

/** What is wrong with a build that should no longer hold `preset`: a list, empty when it is gone. */
export function leftInBuild(dist, preset) {
  const wrong = [];
  const page = path.join(dist, preset.slug, 'index.html');
  if (!existsSync(page) || !/removed at its maker/.test(readFileSync(page, 'utf8'))) wrong.push(`/${preset.slug} does not say the preset was removed`);
  const own = [preset.oneLiner, preset.rationale, preset.submission].filter((words) => typeof words === 'string' && words.length > 20);
  for (const name of readdirSync(dist, { recursive: true })) {
    if (!/\.(html|js|json|xml|txt)$/.test(name)) continue;
    const text = readFileSync(path.join(dist, name), 'utf8');
    const listed = /<script id="factory-presets-data"[^>]*>([\s\S]*?)<\/script>/.exec(text)?.[1];
    if (listed && JSON.parse(listed).some((p) => p.slug === preset.slug)) wrong.push(`${name} still lists it`);
    if (own.some((words) => text.includes(words) || text.includes(JSON.stringify(words).slice(1, -1)))) wrong.push(`${name} still holds its words`);
  }
  return wrong;
}

function main(args) {
  const known = ['--check', '--without-reference', '--stamp'];
  const odd = args.find((a) => a.startsWith('--') && !known.includes(a));
  if (odd) throw new Refusal(`No such option: ${odd}`);
  const words = args.filter((a) => !a.startsWith('--'));
  const run = (command, ...rest) => spawnSync(command, rest, { cwd: ROOT, encoding: 'utf8', maxBuffer: 2 ** 26 });
  const files = Object.fromEntries(FILES.map((file) => [file, readFileSync(path.join(ROOT, file), 'utf8')]));
  const write = (from) => { for (const file of FILES) writeFileSync(path.join(ROOT, file), from[file]); };
  const presets = JSON.parse(files[PRESETS]);

  if (args.includes('--stamp')) {
    const [slug, reference] = words;
    if (words.length !== 2 || !isReference(reference)) throw new Refusal('Use: --stamp <slug> <reference>, the reference exactly as the submission gives it.');
    const preset = presets.find((p) => p.slug === slug);
    if (!preset) throw new Refusal(`No published preset has the slug ${slug}.`);
    const submission = submissionOf(reference);
    if (preset.submission === submission) return console.log(`${slug} already carries that reference.`);
    if (preset.submission) throw new Refusal(`${slug} already carries another reference.`);
    const other = presets.find((p) => p.submission === submission);
    if (other) throw new Refusal(`That reference is already on ${other.slug}.`);
    writeFileSync(path.join(ROOT, PRESETS), editEntry(files[PRESETS], slug, (entry) => entry.replace(/("slug": "[^"]*",)(\s*)/, `$1$2"submission": "${submission}",$2`)));
    return console.log(`${slug} is now tied to its submission. Commit ${PRESETS} with the preset.`);
  }

  if (words.length !== 1) throw new Refusal('Give one reference, or one name or address in quotes.');
  const preset = findPreset(presets, JSON.parse(files[REMOVED]), words[0], args.includes('--without-reference'));
  if (args.includes('--check')) return console.log(`That is ${preset.name} (/${preset.slug}). Nothing was changed.`);

  const dirty = run('git', 'status', '--porcelain', '--', ...FILES);
  if (dirty.status !== 0) throw new Refusal(`git could not be asked about the files:\n${dirty.stderr}`);
  if (dirty.stdout.trim()) throw new Refusal(`These have changes that are not committed, so nothing was touched:\n${dirty.stdout}`);

  console.log(`Taking down ${preset.name} (/${preset.slug}).`);
  const now = withoutPreset(files, preset.slug, new Date().toISOString().slice(0, 10));
  let wrong;
  try {
    write(now);
    const built = run('npm', 'run', 'build');
    wrong = built.status === 0 ? leftInBuild(path.join(ROOT, 'dist'), preset) : [`the build failed:\n${built.stdout}${built.stderr}`];
  } catch (error) {
    write(files);
    throw error;
  }
  if (wrong.length) {
    write(files);
    throw new Refusal(`Put back as it was, because:\n  ${wrong.join('\n  ')}`);
  }
  console.log('Built, and the site no longer holds it.');

  const changed = FILES.filter((file) => now[file] !== files[file]);
  const commit = run('git', 'commit', '-m', `Take down /${preset.slug} at its maker's request`, '--', ...changed);
  if (commit.status !== 0) throw new Refusal(`The files are changed but git did not commit them:\n${commit.stdout}${commit.stderr}`);
  console.log(`Committed: ${changed.join(', ')}.`);

  const mentions = run('git', 'grep', '-lF', '-e', preset.slug, '-e', preset.name, '--', '.', `:!${REMOVED}`).stdout.trim();
  if (mentions) console.log(`Its name or slug also appears in these files. Look, and edit any that mean this preset:\n  ${mentions.split('\n').join('\n  ')}`);
  console.log('It is still on the live site until this commit is deployed: docs/deploying.md, "Taking a preset down".');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
