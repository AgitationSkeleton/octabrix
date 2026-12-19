// Fails if any tracked file (or file name) mentions the names this project must not use.
// The names are stored reversed so this file does not match itself.
//   node tools/name-check.mjs
import { execFileSync } from 'node:child_process';

const avoided = ['xolbor', 'ogel', 'dnalkcolb', 'gifinim'].map((w) => [...w].reverse().join(''));
const pattern = avoided.join('|');

let hits = '';
try {
  hits = execFileSync('git', ['grep', '-Iin', '-E', pattern], { encoding: 'utf8' });
} catch (e) {
  if (e.status !== 1) throw e; // 1 = no matches
}
const names = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => new RegExp(pattern, 'i').test(f));

if (hits || names.length) {
  if (hits) console.log(hits.trimEnd());
  for (const n of names) console.log(`file name: ${n}`);
  console.log('name-check: FAILED');
  process.exit(1);
}
console.log('name-check: clean');
