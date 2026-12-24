/**
 * The version a person reads, from the semver package.json must hold.
 * Run with: node tests/version-smoke.mjs (after a build: it reads dist/ too)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from './lib/jsdom.mjs';
import { displayVersion } from '../src/scripts/version.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

assert.deepEqual(displayVersion('27.0.0-beta.1'), { number: '27.0', beta: 'beta 1', text: '27.0 beta 1' });
assert.equal(displayVersion('27.2.0-beta.13').text, '27.2 beta 13');
assert.equal(displayVersion('27.1.0').text, '27.1');
assert.equal(displayVersion('27.1.1').text, '27.1.1');
for (const bad of ['27.1', 'v27.1.0', '27.1.0-rc.1', '', undefined]) assert.throws(() => displayVersion(bad), /package\.json version/);

const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
assert.equal(lock.version, pkg.version, 'package-lock.json carries the same version');
assert.equal(lock.packages[''].version, pkg.version, 'and so does its root package');

const doc = new JSDOM(read('dist/index.html')).window.document;
const words = (sel) => doc.querySelector(sel)?.textContent.replace(/\s+/g, ' ').trim();
const { number, beta, text } = displayVersion(pkg.version);
assert.equal(words('.top-version'), `Ambi4 ${text}`, 'the top of the screen');
assert.equal(words('.top-version .beta-tag') ?? '', beta, 'the Beta label is there exactly while it is a beta');
assert.equal(words('.build-version'), `Ambi4 ${text}`, 'the footer');
assert.match(words('.build-stamp'), /^Build \d{4}-\d\d-\d\d/, 'the build code under it');
console.log(`version-smoke: ok (Ambi4 ${number}${beta ? ` ${beta}` : ''})`);
