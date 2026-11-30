/**
 * EH1f: the desktop build does not pack an engine's runtime. A fake node_modules (the flat copy `pnpm deploy` makes,
 * and a nested pnpm store) with the SDK, its platform runtime packages and other packages: the prune removes the
 * runtimes and nothing else, and what is left has none. Also: Core depends on the SDK only (never a platform package
 * directly), and bundle.mjs prunes and then refuses a build that still has one.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENGINE_RUNTIME_PACKAGE, findEngineRuntimes, pruneEngineRuntimes } from './engine-runtimes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const made = [];
function tree(layout) {
  const root = mkdtempSync(join(tmpdir(), 'ancile-desktop-rt-'));
  made.push(root);
  for (const [path, content] of Object.entries(layout)) {
    const p = join(root, path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  return root;
}
after(() => {
  for (const r of made) rmSync(r, { recursive: true, force: true });
});

const PLATFORMS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-x64',
  'linuxmusl-arm64',
  'linuxmusl-x64',
  'win32-arm64',
  'win32-x64',
];

describe('the runtime packages', () => {
  it('are recognised by name, on every platform, and the SDK itself is not one', () => {
    for (const p of PLATFORMS) {
      assert.ok(ENGINE_RUNTIME_PACKAGE.test(`copilot-sdk-${p}`), p);
      assert.ok(ENGINE_RUNTIME_PACKAGE.test(`copilot-${p}`), p);
    }
    for (const name of [
      'copilot-sdk',
      'copilot',
      'copilot-sdk-win32',
      'copilot-sdk-freebsd-x64',
      'codex-win32-x64',
    ])
      assert.equal(ENGINE_RUNTIME_PACKAGE.test(name), false, name);
  });
});

describe('the desktop bundle', () => {
  it('has no runtime package once pruned, and keeps the SDK’s small JS and everything else', () => {
    const files = {
      '@github/copilot-sdk/package.json': '{}',
      '@github/copilot-sdk/dist/index.js': 'export {}',
      'hono/index.js': '',
    };
    for (const p of PLATFORMS) files[`@github/copilot-sdk-${p}/prebuilds/${p}/runtime.node`] = 'x'.repeat(10);
    files['@github/copilot-win32-x64/package.json'] = '{}';
    const root = tree(
      Object.fromEntries(Object.entries(files).map(([k, v]) => [join('node_modules', k), v])),
    );
    const modules = join(root, 'node_modules');
    assert.equal(findEngineRuntimes(modules).length, PLATFORMS.length + 1);
    const removed = pruneEngineRuntimes(modules);
    assert.equal(removed.length, PLATFORMS.length + 1);
    assert.deepEqual(findEngineRuntimes(modules), []);
    assert.ok(existsSync(join(modules, '@github', 'copilot-sdk', 'dist', 'index.js')));
    assert.ok(existsSync(join(modules, 'hono', 'index.js')));
  });

  it('finds a runtime in a nested pnpm store too', () => {
    const root = tree({
      'node_modules/.pnpm/@github+copilot-sdk-win32-x64@1.0.31/node_modules/@github/copilot-sdk-win32-x64/package.json':
        '{}',
      'node_modules/.pnpm/@github+copilot-sdk@1.0.31/node_modules/@github/copilot-sdk/package.json': '{}',
    });
    const modules = join(root, 'node_modules');
    assert.equal(findEngineRuntimes(modules).length, 1);
    pruneEngineRuntimes(modules);
    assert.deepEqual(findEngineRuntimes(modules), []);
    assert.ok(
      existsSync(
        join(
          modules,
          '.pnpm',
          '@github+copilot-sdk@1.0.31',
          'node_modules',
          '@github',
          'copilot-sdk',
          'package.json',
        ),
      ),
    );
  });

  it('a folder that is not there has nothing to find', () => {
    assert.deepEqual(findEngineRuntimes(join(tmpdir(), 'ancile-no-such-modules')), []);
  });
});

describe('how the bundle is made', () => {
  it('Core depends on the SDK and on no platform runtime of its own', () => {
    const core = JSON.parse(
      readFileSync(join(here, '..', '..', '..', 'services', 'core', 'package.json'), 'utf8'),
    );
    const all = { ...core.dependencies, ...core.optionalDependencies, ...core.devDependencies };
    assert.ok(all['@github/copilot-sdk']);
    for (const name of Object.keys(all))
      assert.equal(name.startsWith('@github/') && ENGINE_RUNTIME_PACKAGE.test(name.slice(8)), false, name);
  });

  it('bundle.mjs prunes them from Core’s node_modules and fails the build if one is left', () => {
    const src = readFileSync(join(here, 'bundle.mjs'), 'utf8');
    assert.match(src, /pruneEngineRuntimes\(join\(dir, 'node_modules'\)\)/);
    assert.match(src, /findEngineRuntimes\(join\(dir, 'node_modules'\)\)/);
    assert.match(src, /throw new Error\([^)]*engine runtime/i);
  });
});
