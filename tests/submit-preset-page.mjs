/**
 * Submitting a preset: what the page says and what it sends — run with:
 *   npm run build && node tests/submit-preset-page.mjs
 *
 *   1. the line beside Submit is always there, one press on "preset terms"
 *      opens them, and they are the words the owner approved;
 *   2. pressing Submit shows a reference, and the message and its subject
 *      carry the same one; pressing again on the same piece keeps it, and a
 *      changed piece gets another;
 *   3. a share link built on a preset since taken down says so;
 *   4. a preset too long for a web address still sends the reference.
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, clipboard, realError } from './lib/page-harness.mjs';

const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const HOME = 'https://ambi4.work/';
async function visit(url, seed) {
  forgetDevice();
  const { win, failed } = await boot(url, { label: 'submit', cookie: 'ambi4-consent=granted', seed });
  if (failed) { realError(`submit-preset-page FAILED: did not boot: ${failed}`); process.exit(1); }
  adoptGlobals(win);
  return win;
}

const APPROVED = `It's yours to share. You made this preset, or you have permission to share it. You keep any rights you have in it.
You let us use it. You give andeye Ltd permission, free of charge and worldwide, to publish it, change it, combine it with others, and let other people use, change and share it.
Credit. If we publish it we'll credit you, unless you tick the anonymous box. If we combine several people's presets, we'll credit everyone who wants to be credited.
We choose what to publish. We may decide not to publish a preset, and we may remove one at any time.
Taking it down. Ask us through the contact form and we'll remove it from Ambi4. We can't recall copies people have already saved or shared, or undo presets and genres already made from several people's work.
Similar presets. Different people often arrive at similar settings. We can't tell when that has happened, so we can't take responsibility for a published preset resembling one you sent us.`;

let win = await visit(HOME);
let $ = (id) => win.document.getElementById(id);
$('tab-advanced').click();
$('adv-more-presets').click();

// ---- 1
const line = $('submit-terms-open')?.parentElement;
check(line?.textContent.trim() === 'By submitting, you agree to the preset terms.' && !line.closest('[hidden]'), 'the line beside Submit is there without a press');
check(line?.parentElement === $('preset-submit').parentElement, 'in the same row as the button');
$('submit-terms-open').click();
await waitUntil(() => /Similar presets/.test($('submit-terms-info').textContent), 4000);
const box = $('submit-terms-info').querySelector('.info-box');
check(Boolean(box) && !box.hidden, 'one press on "preset terms" opens them');
check(box.textContent.replaceAll('\u2019', "'").replace(/\n+/g, '\n').trim() === APPROVED, 'they are the approved words');
check(box.querySelectorAll('strong').length === 6, 'each paragraph has its heading in bold');
check(/^https:\/\/contact\.andeye\.com\/\?source=ambi4\.work&subject=/.test(box.querySelector('a')?.href), '"contact form" opens the form');
$('submit-terms-open').click();
check(box.hidden, 'a second press closes them');

// ---- 2
const opened = [];
const watchOpens = () => { win.open = (url) => { opened.push(new URL(url)); return null; }; };
const submit = async () => {
  const n = opened.length;
  $('preset-submit').click();
  await waitUntil(() => opened.length > n, 4000);
  const url = opened.at(-1);
  return { shown: /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/.exec($('submit-note').textContent)?.[0], subject: url.searchParams.get('subject'), message: url.searchParams.get('message') };
};
watchOpens();
const first = await submit();
check(Boolean(first.shown) && !$('submit-note').hidden, 'Submit shows a reference');
check(JSON.parse(first.message).reference === first.shown, 'the message carries it');
check(first.subject.includes(first.shown), 'so does the subject');
check((await submit()).shown === first.shown, 'the same piece submitted again keeps it');
$('preset-name').value = 'Something else';
$('preset-anonymous').checked = true;
const second = await submit();
check(second.shown && second.shown !== first.shown, 'another piece gets another');
check(/^ANONYMOUS SUBMISSION/.test(second.message) && second.message.includes(second.shown), 'an anonymous one has a reference too');

// ---- 3
const link = `${HOME}#p=${Buffer.from(JSON.stringify({ o: { kind: 'preset', id: 'quiet-copper-lake' }, d: { bpm: 71 }, c: 'x' })).toString('base64url')}`;
win.close();
const noteFor = async (removed, then = null) => {
  win = await visit(link, (w) => { w.document.getElementById('removed-presets-data').textContent = JSON.stringify(removed); });
  const text = win.document.getElementById('share-note').textContent;
  const provenance = win.document.getElementById('preset-provenance').textContent;
  const sent = then && await then();
  win.close();
  return { text, provenance, sent };
};
clipboard.text = '';
const gone = await noteFor(['quiet-copper-lake'], () => { watchOpens(); return submit(); });
check(/removed at its maker\u2019s request/.test(gone.text), 'a link built on a preset taken down says it was removed at its maker\u2019s request');
check(/no longer in Ambi4/.test(gone.provenance), 'and the provenance line says that preset is no longer here');
const never = await noteFor([]);
check(/could not be rebuilt/.test(never.text) && !/request/.test(never.text), 'one we never had does not');

// ---- 4: with no preset to be a set of changes to, that piece goes whole.
check(/on your clipboard/.test(gone.sent.message), 'a piece too long for a web address goes by the clipboard');
check(gone.sent.shown && gone.sent.subject.includes(gone.sent.shown) && JSON.parse(clipboard.text).reference === gone.sent.shown, 'and its reference is in the subject and in what is pasted');

console.log(failures.length ? `\nsubmit-preset-page: ${failures.length} FAILED` : '\nsubmit-preset-page ok');
process.exit(failures.length ? 1 : 0);
