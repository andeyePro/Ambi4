/**
 * A suite too big for one process, split into parts that run side by side.
 *
 *   const SHARD_COUNT = 12;                       // tests/all.mjs reads this line
 *   if (!shard) {
 *     const parts = await collectShards(import.meta.url, SHARD_COUNT);
 *     ... add the parts up, print, exit
 *   }
 *   ... do every shard.count-th case, from shard.index ...
 *   shardResult({ ... });                         // what the parent adds up
 *   process.exit(<any failures> ? 1 : 0);
 *
 * Run by name, the suite runs its own parts, as many at once as the machine
 * has processors for. Under tests/all.mjs the runner has already run them, each
 * a job of its own beside the other suites, and the parent only adds up. A part
 * that died, hung or said nothing arrives as { died: why }, for the parent to
 * report as a failure. One part by hand: AMBI4_SHARD=3/12 node tests/<suite>.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runChild } from './run-child.mjs';
import { processors, workersFor } from './machine.mjs';

const MARK = 'SHARD-RESULT ';
const [index, count] = (process.env.AMBI4_SHARD || '').split('/').map(Number);

/** This process' part, { index, count }, or null in the parent. */
export const shard = count > 0 ? { index, count } : null;

export const shardResult = (result) => { process.stdout.write(`\n${MARK}${JSON.stringify(result)}\n`); };

/** What one part said, out of the run-child result that ran it. */
export function readShard({ code, signal, out }) {
  const lines = out.split('\n');
  const line = lines.find((l) => l.startsWith(MARK));
  const rest = lines.filter((l) => l && !l.startsWith(MARK));
  if (line && !signal) return { ...JSON.parse(line.slice(MARK.length)), said: rest };
  return { died: `(exit ${code}${signal ? `, ${signal}` : ''}): ${rest.slice(-6).join(' | ').slice(0, 600)}` };
}

/** Every part's result, in order. */
export async function collectShards(metaUrl, total) {
  if (process.env.AMBI4_SHARD_RESULTS) {
    const given = JSON.parse(readFileSync(process.env.AMBI4_SHARD_RESULTS, 'utf8'));
    return Array.from({ length: total }, (_, k) => given[k] || { died: 'was never run' });
  }
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < total) {
      const k = next++;
      results[k] = readShard(await runChild(fileURLToPath(metaUrl), { env: { AMBI4_SHARD: `${k}/${total}` } }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(total, workersFor(processors())) }, worker));
  return results;
}
