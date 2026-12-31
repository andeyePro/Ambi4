/**
 * Save or share, Record and Save as WAV, from where a first-time listener is:
 *   npm run build && node tests/keep-share-page.mjs
 *
 * Against the built page in jsdom:
 *   1. Save and Share are one press from the transport: a button that opens a
 *      panel with a name, Save and Copy link, on the Simple tab;
 *   2. Save there keeps the preset under the typed name, and the panel says
 *      so and where it went; the Advanced name box holds the same name;
 *   3. unanswered, Save says what keeping it takes; under No thanks it says
 *      the visit is all it lasts;
 *   4. Copy link copies the same link Advanced's Share does, and says so;
 *   5. before Play, Record and Save as WAV are greyed alike, neither with the
 *      disabled attribute (a press must be able to answer), and a press on
 *      either says why.
 *
 * Red on 27.0 beta 3: there is no such button, and Save as WAV is not greyed.
 */
import { boot, prefs, forgetDevice, waitUntil, adoptGlobals, clipboard, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';

async function visit(label, cookie) {
  forgetDevice();
  const v = await boot(HOME, { label, cookie });
  if (v.failed) { fail(`${label}: did not boot: ${v.failed}`); return null; }
  adoptGlobals(v.win);
  return v.win;
}
async function saveAs(win, name) {
  const $ = (id) => win.document.getElementById(id);
  if (!$('keep-open')) { fail('no Save or share button in the transport'); return ''; }
  $('keep-open').click();
  if ($('keep-panel').hidden) fail('the button did not open the panel');
  $('keep-name').value = name;
  $('keep-name').dispatchEvent(new win.Event('input', { bubbles: true }));
  $('keep-save').click();
  await sleep(50);
  return $('keep-status').textContent;
}

let win = await visit('granted', 'ambi4-consent=granted');
if (win) {
  const $ = (id) => win.document.getElementById(id);
  // ---- 5. before Play
  const record = $('record-toggle');
  const wav = $('wav-save');
  const greyed = (b) => b.disabled || b.getAttribute('aria-disabled') === 'true';
  if (!greyed(record) || !greyed(wav)) fail(`before Play, Record greyed ${greyed(record)}, Save as WAV greyed ${greyed(wav)}: they must match`);
  if (record.disabled || wav.disabled) fail('a greyed capture button is dead to a press, so it cannot say why');
  record.click();
  wav.click();
  await waitUntil(() => $('wav-status').textContent);
  // This harness has no recorder at all, so each names that.
  if (!/Record|recording/.test($('record-status').textContent)) fail(`Record did not say why: ${JSON.stringify($('record-status').textContent)}`);
  if (!/Save as WAV/.test($('wav-status').textContent)) fail(`Save as WAV did not say why: ${JSON.stringify($('wav-status').textContent)}`);
  // ---- 1, 2
  const button = $('keep-open');
  if (button && !button.closest('.transport-module')) fail('Save or share is not in the transport');
  const said = await saveAs(win, 'Tuesday');
  if (button) {
    const presets = prefs.get('presets');
    if (!Array.isArray(presets) || !presets.some((p) => p.name === 'Tuesday')) fail('Save in the panel kept no preset');
    if (!/^Saved as Tuesday\. It is under Presets, on the Advanced tab\.$/.test(said)) fail(`Save said ${JSON.stringify(said)}`);
    if ($('preset-name').value !== 'Tuesday') fail('the Advanced name box does not hold the name');
    // ---- 4
    clipboard.text = '';
    $('keep-share').click();
    await waitUntil(() => clipboard.text.includes('#p='));
    const fromPanel = clipboard.text;
    if (!fromPanel.includes('#p=')) fail('Copy link copied no link');
    if (!/^Share link copied/.test($('keep-status').textContent)) fail(`Copy link said ${JSON.stringify($('keep-status').textContent)}`);
    clipboard.text = '';
    $('preset-share').click();
    await waitUntil(() => clipboard.text.includes('#p='));
    if (clipboard.text !== fromPanel) fail('the panel and Advanced copy different links');
  }
  win.close();
}
win = await visit('unanswered', '');
if (win) {
  const said = await saveAs(win, 'Later');
  if (!/listed for this visit\. To keep it on this device, choose Save on this device below\./.test(said)) fail(`unanswered, Save said ${JSON.stringify(said)}`);
  if (!win.document.querySelector('#consent-slot button')) fail('unanswered, Save did not ask');
  win.close();
}
win = await visit('denied', 'ambi4-consent=denied');
if (win) {
  const said = await saveAs(win, 'Never');
  if (!/this visit only/.test(said)) fail(`under No thanks, Save said ${JSON.stringify(said)}`);
  win.close();
}
forgetDevice();

if (failures.length) {
  realError(`keep-share-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('keep-share-page ok: Save and Share are one press from the transport, and Record and Save as WAV are greyed alike and say why');
process.exit(0);
