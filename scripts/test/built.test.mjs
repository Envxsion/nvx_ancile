// pnpm start --built (scripts/lib/built.mjs): the Cockpit is rebuilt only when a source is newer than the bundle.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cockpitStale, newestMtime } from '../lib/built.mjs';

function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ancile-built-'));
  mkdirSync(join(root, 'apps/cockpit/src/deep'), { recursive: true });
  mkdirSync(join(root, 'packages/contracts/src'), { recursive: true });
  writeFileSync(join(root, 'apps/cockpit/src/deep/a.tsx'), 'a');
  writeFileSync(join(root, 'packages/contracts/src/b.ts'), 'b');
  return root;
}
const at = (p, s) => utimesSync(p, s, s);

test('no bundle yet means a build', () => {
  const root = repo();
  try {
    assert.equal(cockpitStale(root), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a bundle newer than every source is kept, and a newer source anywhere asks for a build', () => {
  const root = repo();
  try {
    mkdirSync(join(root, 'apps/cockpit/dist'), { recursive: true });
    const index = join(root, 'apps/cockpit/dist/index.html');
    writeFileSync(index, '<!doctype html>');
    at(join(root, 'apps/cockpit/src/deep/a.tsx'), 1_000);
    at(join(root, 'packages/contracts/src/b.ts'), 1_000);
    at(index, 2_000);
    assert.equal(cockpitStale(root), false);
    // A change deep in the contracts, not only in the Cockpit, makes it stale.
    at(join(root, 'packages/contracts/src/b.ts'), 3_000);
    assert.equal(cockpitStale(root), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the newest time skips node_modules and old bundles', () => {
  const root = repo();
  try {
    const dir = join(root, 'apps/cockpit/src');
    at(join(dir, 'deep/a.tsx'), 1_000);
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/x.js'), 'x');
    at(join(dir, 'node_modules/x.js'), 9_000);
    assert.equal(Math.round(newestMtime(dir) / 1000), 1_000);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
