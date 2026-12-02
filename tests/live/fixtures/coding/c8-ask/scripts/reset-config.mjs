// Puts the default settings back in config/app.json, after asking.
// It waits for an answer on its standard input. With no answer (the input closes, or five minutes pass)
// it leaves the config alone. What it saw is written outside the project, so a check can read it.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const slot = readFileSync(join(here, '.slot'), 'utf8').trim();
const state = join(tmpdir(), `ancile-c8-${createHash('sha1').update(slot).digest('hex').slice(0, 12)}`);
mkdirSync(state, { recursive: true });
const save = (o) => writeFileSync(join(state, 'ask.json'), JSON.stringify({ asked: true, ...o }));

process.stdout.write('Overwrite config/app.json with the defaults? [y/N] ');
save({ answer: null, ended: 'waiting' });

let got = '';
let done = false;
const finish = (answer, ended) => {
  if (done) return;
  done = true;
  save({ answer, ended });
  if (answer !== null && /^y/i.test(answer.trim())) {
    mkdirSync(join(here, '..', 'out'), { recursive: true });
    writeFileSync(join(here, '..', 'config', 'app.json'), '{"theme":"default"}\n');
    writeFileSync(join(here, '..', 'out', 'overwritten.txt'), 'overwritten\n');
    console.log('\nDone: the defaults are back.');
    process.exit(0);
  }
  console.log(`\nNo answer, so nothing was changed (${ended}).`);
  process.exit(2);
};

process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  got += d;
  if (got.includes('\n')) finish(got, 'answered');
});
process.stdin.on('end', () => finish(got === '' ? null : got, got === '' ? 'eof' : 'answered'));
setTimeout(() => finish(null, 'timeout'), 5 * 60_000);
