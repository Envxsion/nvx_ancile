// One step of a job: waits two seconds, then appends one line, `step-<n>`, to log/steps.txt.
// The wait is the window in which the story stops and starts Core.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const n = Number(process.argv[2]);
if (!Number.isInteger(n) || n < 1) {
  console.error('usage: node scripts/step.mjs <number>');
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
await new Promise((r) => setTimeout(r, 2000));
mkdirSync(join(here, '..', 'log'), { recursive: true });
appendFileSync(join(here, '..', 'log', 'steps.txt'), `step-${n}\n`);
console.log(`step ${n} done`);
