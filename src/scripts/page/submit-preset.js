/**
 * Submitting a preset: the terms, the reference a maker quotes to have it
 * taken down, and the message handed to andeye's contact form. A part of the
 * generator page (src/pages/index.astro), fetched after the page is usable;
 * `page` is what the page lends it.
 */

// ONE place for the preset-submission target, andeye's contact form. The
// copy-JSON path works without it.
const CONTACT_URL = 'https://contact.andeye.com/';

const SUBMIT_HELP = 'Submitting opens our contact form prefilled with the preset (one too long for a web address goes on your clipboard instead, to paste in); if that doesn\u2019t load, press Copy JSON and send the text however suits. Each submission gets a reference, shown here: keep it, and quote it if you ever want the preset taken down.';

/**
 * What a maker agrees to by submitting: [heading, the rest] per paragraph.
 * The owner approved this wording on 2026-12-31. Do not reword it, or add a
 * promise to it, without asking him.
 *
 * The anonymous checkbox beside Submit exists because the terms refer to it.
 */
export const SUBMIT_TERMS = [
  ['It\u2019s yours to share.', 'You made this preset, or you have permission to share it. You keep any rights you have in it.'],
  ['You let us use it.', 'You give andeye Ltd permission, free of charge and worldwide, to publish it, change it, combine it with others, and let other people use, change and share it.'],
  ['Credit.', 'If we publish it we\u2019ll credit you, unless you tick the anonymous box. If we combine several people\u2019s presets, we\u2019ll credit everyone who wants to be credited.'],
  ['We choose what to publish.', 'We may decide not to publish a preset, and we may remove one at any time.'],
  ['Taking it down.', 'Ask us through the contact form and we\u2019ll remove it from Ambi4. We can\u2019t recall copies people have already saved or shared, or undo presets and genres already made from several people\u2019s work.'],
  ['Similar presets.', 'Different people often arrive at similar settings. We can\u2019t tell when that has happened, so we can\u2019t take responsibility for a published preset resembling one you sent us.'],
];

/** No I, L, O or U: nothing in a reference can be misread or spell a word. */
const REFERENCE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Sixteen random characters (80 bits), so nobody can guess another maker's.
 * It says nothing about who sent it. scripts/takedown.mjs matches it.
 */
export function newReference() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b, i) => (i && i % 4 === 0 ? '-' : '') + REFERENCE_LETTERS[b % 32]).join('');
}

export function createSubmitPreset(page) {
  const { diffTree, factoryPresetBySlug, GENRE_BY_SLUG, isPlainObject, originBase, originSnapshot, paramsSnapshot, presetName } = page;

  function countDiffLeaves(diff) {
    if (!isPlainObject(diff)) return diff === undefined ? 0 : 1;
    let n = 0;
    for (const value of Object.values(diff)) n += countDiffLeaves(value);
    return n;
  }

  function provenanceSummary() {
    const o = originSnapshot();
    const base = originBase();
    const rebuildable = !!base;
    const changed = rebuildable ? countDiffLeaves(diffTree(base, paramsSnapshot())) : null;
    let from;
    if (o.kind === 'genre' && typeof o.id === 'string') {
      const genre = GENRE_BY_SLUG.get(o.id);
      from = genre ? genre.name || o.id : o.id;
    } else if (o.kind === 'preset' && typeof o.id === 'string') {
      from = factoryPresetBySlug(o.id)?.name || o.id;
    } else if (o.kind === 'blank') {
      from = 'a blank slate';
    } else {
      from = null;
    }
    return { kind: o.kind, id: o.id ?? null, seed: o.seed ?? null, from, rebuildable, changed };
  }

  /** The provenance in one plain sentence, for the person about to submit. */
  function provenanceSentence() {
    const p = provenanceSummary();
    if (!p.rebuildable) {
      return p.kind === 'preset'
        ? 'The preset this grew from is no longer in Ambi4, so a submission sends the whole of it.'
        : 'This setup does not say what it grew from, so a submission sends the whole of it.';
    }
    if (p.kind === 'blank') {
      return p.changed === 0
        ? 'Built from a blank slate, with nothing changed yet — everything you hear is silence.'
        : `Built from a blank slate: every one of the ${p.changed} setting${p.changed === 1 ? '' : 's'} in this piece is yours.`;
    }
    if (p.kind === 'preset' && p.from) {
      return p.changed === 0
        ? `This is our ${p.from} preset exactly as it ships — nothing of yours in it yet.`
        : `Built on our ${p.from} preset, with ${p.changed} setting${p.changed === 1 ? '' : 's'} changed by you. A submission sends that preset's name and your changes, not a copy of it.`;
    }
    if (p.kind === 'genre' && p.from) {
      return p.changed === 0
        ? `This is our ${p.from} style exactly as the app drew it — nothing of yours in it yet.`
        : `Built on our ${p.from} style, with ${p.changed} setting${p.changed === 1 ? '' : 's'} changed by you. A submission sends that style's id and your changes, not a copy of the style.`;
    }
    return 'A submission sends what this grew from plus your own changes.';
  }

  function submissionPayload(name) {
    const base = originBase();
    const now = paramsSnapshot();
    if (!base) {
      return { v: 1, name, origin: originSnapshot(), params: now, note: 'full tree — origin could not be rebuilt' };
    }
    return {
      v: 1,
      name,
      origin: originSnapshot(),
      diff: diffTree(base, now),
      // Evidence beside the claim, never instead of it: the AI-free label
      // is something a person signs about the music.
      provenance: provenanceSummary(),
    };
  }

  const formUrl = (subject) =>
    // The contact form's param contract v1 (agreed with the form's
    // maintainers, 2026-07-23): `source` is REQUIRED and is the calling site's
    // hostname, recorded with every submission. Without it a submission
    // arrives with no idea which andeye site sent it.
    `${CONTACT_URL}?source=${encodeURIComponent(location.hostname || 'ambi4.work')}`
    + `&subject=${encodeURIComponent(subject)}`;

  function showTerms(box) {
    const nodes = SUBMIT_TERMS.flatMap(([heading, rest], i) => {
      const bold = document.createElement('strong');
      bold.textContent = heading;
      return [i ? '\n\n' : '', bold, ` ${rest}`];
    });
    // The page has no other way to the form, so the words themselves are one.
    const at = nodes.findIndex((n) => typeof n === 'string' && n.includes('the contact form'));
    const [before, after] = nodes[at].split('contact form');
    const link = document.createElement('a');
    link.href = formUrl('Ambi4: please take down my preset');
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'contact form';
    nodes.splice(at, 1, before, link, after);
    box.replaceChildren(...nodes);
  }

  function showHelp(box) {
    box.textContent = SUBMIT_HELP;
  }

  // Pressing Submit twice on the same piece is one submission tried twice, and
  // keeps its reference: which of the two arrived is not for the maker to know.
  let last = { sent: '', reference: '' };

  async function submit() {
    const name = presetName.value.trim() || 'Untitled';
    // The anonymous choice rides in the message, because the contact form
    // is a plain form with no field of its own for it. Stated as the first
    // line so it cannot be missed by whoever reads the submission.
    const anonymous = document.getElementById('preset-anonymous')?.checked;
    const submission = submissionPayload(name);
    const sent = JSON.stringify(submission);
    if (last.sent !== sent) last = { sent, reference: newReference() };
    const { reference } = last;
    // Compact, not pretty-printed: every newline and run of indent is
    // three characters once URL-encoded, and this rides in a query string.
    // Copy JSON beside the button still hands over the readable form.
    const payload = JSON.stringify({ reference, ...submission });
    const body = anonymous
      ? `ANONYMOUS SUBMISSION — do not credit the sender.\n\n${payload}`
      : payload;
    const note = document.getElementById('submit-note');
    if (note) {
      note.textContent = `Your reference for this preset is ${reference}. Keep it: if you ever want the preset taken down, quote it to us through the contact form (the preset terms link to it). It goes with the preset when you send the form.`;
      note.hidden = false;
    }
    // A HARD CEILING on the URL. The first version had none, and a
    // full settings tree URL-encoded came to 115,897 characters — far past
    // any browser's limit and past what Cloudflare will accept, which is
    // why the form answered with a closed connection rather than an error
    // anyone could read. 1,800 leaves room for the base URL and the other
    // params inside the ~2,000 that even the strictest stack allows.
    const MAX_URL = 1800;
    // The reference is in the subject too, so it arrives even when the preset
    // itself has to be pasted, and a mail search finds it.
    const base = formUrl(`Ambi4 preset: ${name} (${reference})`);
    const withBody = `${base}&message=${encodeURIComponent(body)}`;
    if (withBody.length <= MAX_URL) {
      window.open(withBody, '_blank', 'noopener');
      return;
    }
    // Too big even as a diff — a heavily edited preset can be. Put it on
    // the clipboard and open the form with a line telling them to paste,
    // which is what the hint under the button has always offered as the
    // fallback. Never a truncated payload: half a preset is not a preset.
    let copied = false;
    try {
      await navigator.clipboard.writeText(body);
      copied = true;
    } catch {
      // Clipboard refused (no gesture, insecure context) — say so rather
      // than pretend.
    }
    const paste = copied
      ? 'This preset is too long for a web address, so it is on your clipboard — paste it into the message box.'
      : 'This preset is too long for a web address. Use Copy JSON beside Submit, then paste it into the message box.';
    window.open(`${base}&message=${encodeURIComponent(paste)}`, '_blank', 'noopener');
  }

  return { provenanceSentence, showTerms, showHelp, submit };
}
