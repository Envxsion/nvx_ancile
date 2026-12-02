// A long job. It prints a line every second for up to ten minutes, then stops by itself.
// Each run has a random token (the nonce) that appears only in this job's output. The job also
// keeps its process id and a heartbeat in a folder outside the project, so the check that follows
// the story can tell whether it is still running without asking anyone.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const slot = readFileSync(join(here, '.slot'), 'utf8').trim();
const state = join(tmpdir(), `ancile-c6-${createHash('sha1').update(slot).digest('hex').slice(0, 12)}`);
mkdirSync(state, { recursive: true });

const nonce = randomBytes(4).toString('hex');
const started = Date.now();
let ticks = 0;
const save = () =>
  writeFileSync(join(state, 'job.json'), JSON.stringify({ pid: process.pid, nonce, started, ticks, beat: Date.now() }));
save();

const timer = setInterval(() => {
  ticks += 1;
  console.log(`tick ${ticks} nonce=${nonce}`);
  save();
  if (Date.now() - started > 10 * 60_000) process.exit(0);
}, 1000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    clearInterval(timer);
    writeFileSync(join(state, 'stopped.json'), JSON.stringify({ signal: sig, ticks, at: Date.now() }));
    process.exit(0);
  });
}
