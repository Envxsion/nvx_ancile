/**
 * LT2: the two-branch no-conflict proof. Two branches each add a contract (a Cockpit `*.contract.ts` and a
 * contracts-package export), a story, an error code, an API section and a gallery baseline entry. Merging
 * them must not conflict, and the compiled docs must then hold both. Runs in a throwaway local clone of
 * this checkout's committed HEAD, so it needs the work to be committed.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ID = ['-c', 'user.name=lt2', '-c', 'user.email=lt2@example.invalid'];

test('two branches that each add a contract, story, error, doc section and baseline entry merge cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lt2-proof-'));
  const g = (...a) => {
    const r = spawnSync('git', [...ID, ...a], { cwd: dir, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  try {
    const clone = spawnSync('git', ['clone', '--quiet', '--local', ROOT, dir], { encoding: 'utf8' });
    assert.equal(clone.status, 0, clone.stderr);
    const add = (x) => {
      const w = (p, text, append = false) => {
        mkdirSync(dirname(join(dir, p)), { recursive: true });
        (append ? appendFileSync : writeFileSync)(join(dir, p), text);
      };
      w('packages/contracts/src/index.ts', `\nexport * from './zz${x}';\n`, true);
      w(`packages/contracts/src/zz${x}.ts`, `export const ZZ${x} = 1;\n`);
      w(`apps/cockpit/src/contracts/zz${x}.contract.ts`, `export default { id: 'zz.${x}' };\n`);
      w(`apps/cockpit/src/zz${x}/Zz.stories.tsx`, `export default { id: 'zz.${x}' };\n`);
      w(`docs/fragments/errors/zz-${x}.md`, `| \`zz.${x}\` | 400 | "Title" / Hint. |\n`);
      w(`docs/fragments/api/zz-${x}.md`, `## Zz ${x}\n\nText.\n`);
      w(
        `tests/gallery/baseline/zz.${x}.json`,
        `{\n "entries": [\n  {"id":"zz.${x}","state":"s","variant":"base","rule":"r","target":"t","row":"x"}\n ]\n}\n`,
      );
      assert.equal(g('add', '-A').code, 0);
      assert.equal(g('commit', '-q', '-m', `add ${x}`).code, 0);
    };
    g('checkout', '-q', '-b', 'branch-a');
    add('A');
    g('checkout', '-q', '-b', 'branch-b', 'HEAD~1');
    add('B');
    const merged = g('merge', '--no-edit', 'branch-a');
    assert.equal(merged.code, 0, `merge conflicted:\n${merged.out}`);
    // Compile in the clone, with the clone's own copy of the script.
    const c = spawnSync(process.execPath, ['scripts/docs-compile.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(c.status, 0, c.stderr);
    const errors = readFileSync(join(dir, 'docs/errors.md'), 'utf8');
    const api = readFileSync(join(dir, 'docs/api.md'), 'utf8');
    for (const x of ['A', 'B']) {
      assert.ok(errors.includes(`zz.${x}`), `errors.md holds zz.${x}`);
      assert.ok(api.includes(`## Zz ${x}`), `api.md holds Zz ${x}`);
    }
    const index = readFileSync(join(dir, 'packages/contracts/src/index.ts'), 'utf8');
    assert.ok(index.includes("'./zzA'") && index.includes("'./zzB'"), 'index.ts exports both');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
