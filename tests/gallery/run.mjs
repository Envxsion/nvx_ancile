/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery runner
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  `pnpm test:gallery`: build the gallery (when the
 *           |  sources are newer than the last build), serve it on
 *           |  :7911 (or ANCILE_GALLERY_PORT), write the list of
 *           |  stories the specs turn into tests, run Playwright and
 *           |  exit with the reporter's verdict. This is the merge
 *           |  gate.
 *  Engines  |  On a developer's machine the default is Chromium only,
 *           |  so the per-merge run stays short. Add WebKit with
 *           |  --webkit (or ANCILE_GALLERY_WEBKIT=1), or name engines
 *           |  with --project. CI sets CI=1 and runs both, and its
 *           |  jobs name theirs (`--project webkit`), so WebKit
 *           |  always runs there.
 *  How      |    pnpm test:gallery                       everything, in
 *           |                                            Chromium
 *           |    pnpm test:gallery --webkit              Chromium and
 *           |                                            WebKit
 *           |    pnpm test:gallery --only a.b,c.d        just these
 *           |        story ids (`screen` for the app's routes,
 *           |        `faults` for the checker's self-test, `light` for
 *           |        the light cycle's acceptance: contrast every
 *           |        minute of both handovers, the flip's long task,
 *           |        timers at rest); no
 *           |        baseline staleness for what did not run
 *           |    pnpm test:gallery --project webkit      one engine
 *           |    --no-variants   skip reduced motion, forced colours
 *           |                    and the dial profiles
 *           |    --no-shots      skip screenshots (failures still get one)
 *           |    --seed 7        add one seeded random dial profile
 *           |    --update-baseline   take this run in as the baseline
 *           |    --skip-build    use dist-gallery as it is
 *           |    --workers 4     parallel browsers
 *           |  Anything else goes to Playwright (for example -g).
 *  Note     |  Fixtures only: the server proxies /api to a closed
 *           |  port, and the config refuses to run if a Core answers.
 *           |  Never uses 7700, 7701, 7800, 7801 or 7901: this runner
 *           |  and the config both refuse them, whatever
 *           |  ANCILE_GALLERY_PORT says (the rule is also in
 *           |  apps/cockpit/testbed/gallery/dims.ts).
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const COCKPIT = join(ROOT, 'apps', 'cockpit');
const DIST = join(COCKPIT, 'dist-gallery');
const STACK_PORTS = [7700, 7701, 7800, 7801, 7901];
const CONFIG = join(COCKPIT, 'vite.gallery.config.ts');
const MANIFEST = join(ROOT, 'tests', 'gallery', '.cache', 'manifest.json');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const values = (name) => {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}` && argv[i + 1]) out.push(...argv[++i].split(','));
    else if (argv[i]?.startsWith(`--${name}=`)) out.push(...argv[i].slice(name.length + 3).split(','));
  }
  return out;
};
const consumed = new Set(['--update-baseline', '--no-shots', '--no-variants', '--skip-build', '--webkit']);
const valued = new Set(['--only', '--project', '--seed', '--workers']);
const passthrough = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (consumed.has(a)) continue;
  if (valued.has(a)) {
    i++;
    continue;
  }
  if ([...valued].some((v) => a.startsWith(`${v}=`))) continue;
  passthrough.push(a);
}

const only = values('only');
const named = values('project');
// A developer's per-merge run is Chromium only; CI (CI=1) and --webkit run both engines. Naming engines wins.
const wantsWebkit = flag('webkit') || process.env.ANCILE_GALLERY_WEBKIT === '1' || !!process.env.CI;
const projects = named.length ? named : wantsWebkit ? [] : ['chromium'];
const seed = values('seed')[0] ?? '';
const workers = values('workers')[0] ?? '';

/** The newest source file's time, for deciding whether dist-gallery is current. */
function newest(dir, seen = { t: 0 }) {
  if (!existsSync(dir)) return seen.t;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('dist') || e.name === '.cache') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) newest(p, seen);
    else if (/\.(tsx?|css|html|json|svg|woff2|mjs)$/.test(e.name))
      seen.t = Math.max(seen.t, statSync(p).mtimeMs);
  }
  return seen.t;
}

const log = (m) => console.log(`[gallery] ${m}`);

/** ANCILE_GALLERY_PORT, else 7911; never a stack's port. The same rule as galleryPort() in dims.ts. */
function galleryPort(raw) {
  if (raw === undefined || raw === '') return 7911;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) {
    console.error(`[gallery] ANCILE_GALLERY_PORT is "${raw}", which is not a port between 1024 and 65535.`);
    process.exit(2);
  }
  if (STACK_PORTS.includes(n)) {
    console.error(
      `[gallery] ANCILE_GALLERY_PORT is ${n}, one of the stacks' ports (${STACK_PORTS.join(', ')}). The gallery never touches a workspace.`,
    );
    process.exit(2);
  }
  return n;
}

const PORT = galleryPort(process.env.ANCILE_GALLERY_PORT);

async function main() {
  const viteUrl = pathToFileURL(join(COCKPIT, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href;
  const { build, preview, createLogger } = await import(viteUrl);
  // The closed port the app's /api proxies to answers every probe with a refusal; that is the point, not news.
  const logger = createLogger('error');
  const quiet = {
    ...logger,
    error: (msg, o) => {
      if (!String(msg).includes('http proxy error')) logger.error(msg, o);
    },
  };

  // 1. Build when a source is newer than the last build.
  const built = join(DIST, 'testbed', 'gallery.html');
  const sources = [
    join(COCKPIT, 'src'),
    join(COCKPIT, 'testbed'),
    join(ROOT, 'packages', 'aperture', 'src'),
    join(ROOT, 'packages', 'contracts', 'src'),
    join(ROOT, 'pro', 'cockpit'),
  ];
  const latest = Math.max(
    ...sources.map((s) => newest(s, { t: 0 })),
    statSync(CONFIG).mtimeMs,
    statSync(join(COCKPIT, 'vite.config.ts')).mtimeMs,
  );
  if (!flag('skip-build') && (!existsSync(built) || statSync(built).mtimeMs < latest)) {
    log('building the gallery (apps/cockpit/dist-gallery) ...');
    const t0 = Date.now();
    await build({ root: COCKPIT, configFile: CONFIG, logLevel: 'error', customLogger: quiet });
    log(`built in ${Math.round((Date.now() - t0) / 1000)}s`);
  } else log('the gallery build is current');

  // 2. Serve it. No Core: the config proxies /api to a closed port.
  let server;
  try {
    server = await preview({
      root: COCKPIT,
      configFile: CONFIG,
      logLevel: 'error',
      customLogger: quiet,
      preview: { port: PORT, strictPort: true, host: '127.0.0.1' },
    });
  } catch (e) {
    console.error(`[gallery] cannot serve on :${PORT}: ${e.message}. Is another gallery run going?`);
    process.exit(2);
  }
  const url = `http://127.0.0.1:${PORT}`;
  const close = async () => {
    try {
      await server.close();
    } catch {
      /* already closed */
    }
  };
  process.on('SIGINT', async () => {
    await close();
    process.exit(130);
  });

  try {
    // 3. Ask the page what stories exist; the specs are generated from it.
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(`${url}/testbed/gallery.html?bare=1`);
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-gallery-ready'), null, {
      timeout: 60_000,
    });
    const list = await page.evaluate(() => window.__gallery.list());
    await browser.close();
    mkdirSync(dirname(MANIFEST), { recursive: true });
    writeFileSync(MANIFEST, JSON.stringify(list, null, 1));
    const states = list.reduce((n, s) => n + s.states.filter((x) => !x.na).length, 0);
    log(`${list.length} stories, ${states} states`);
    const unknown = only.filter(
      (id) => !['screen', 'faults', 'light'].includes(id) && !list.some((s) => s.id === id),
    );
    if (unknown.length) {
      console.error(
        `[gallery] no such story: ${unknown.join(', ')}. Known: ${list.map((s) => s.id).join(', ')}`,
      );
      process.exit(2);
    }

    // 4. Run Playwright.
    const cli = createRequire(join(ROOT, 'package.json')).resolve('@playwright/test/cli');
    const args = [
      cli,
      'test',
      '-c',
      'tests/gallery/playwright.config.ts',
      ...projects.flatMap((p) => ['--project', p]),
      ...passthrough,
    ];
    const env = {
      ...process.env,
      GALLERY_URL: url,
      GALLERY_ONLY: only.join(','),
      GALLERY_SEED: seed,
      GALLERY_WORKERS: workers,
      ...(flag('no-shots') ? { GALLERY_NO_SHOTS: '1' } : {}),
      ...(flag('no-variants') ? { GALLERY_NO_VARIANTS: '1' } : {}),
      ...(flag('update-baseline') ? { GALLERY_UPDATE_BASELINE: '1' } : {}),
    };
    log(`engines: ${projects.length ? projects.join(', ') : 'chromium, webkit'}`);
    const code = await new Promise((res) => {
      const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: 'inherit' });
      child.on('exit', (c) => res(c ?? 1));
    });
    await close();
    process.exit(code);
  } catch (e) {
    await close();
    throw e;
  }
}

await main();
