/**
 * The generator page's source, for the suites that read it: index.astro, and
 * the parts it fetches after it is usable (src/scripts/page/).
 */
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../src/', import.meta.url);
export const PART_FILES = readdirSync(new URL('scripts/page/', root)).filter((f) => f.endsWith('.js')).sort();
export const partSource = (file) => readFileSync(new URL(`scripts/page/${file}`, root), 'utf8');
export const pageSource = () => readFileSync(new URL('pages/index.astro', root), 'utf8');
export const wholePageSource = () => [pageSource(), ...PART_FILES.map(partSource)].join('\n');
