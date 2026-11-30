/**
 * ------------------------------------------------------------------
 *  Title    |  Layout check
 *  Ref      |  ROADMAP DX2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Find what is wrong with the layout of the main
 *           |  screens, at five window sizes, in both themes, on a
 *           |  running stack: text that spills or is cut off, boxes
 *           |  that sit on each other, a page that scrolls sideways,
 *           |  text under its size floor, targets too small to press.
 *  How      |  With the stack running (pnpm start):
 *           |    node scripts/layout-check.mjs [--quick] [--only=home,models]
 *           |  It loads the Cockpit's root first, then moves between
 *           |  screens inside the app (a fresh profile that deep-links
 *           |  lands on Setup). A thread on the offline echo model is
 *           |  made for the thread screen: no provider is called and
 *           |  nothing is billed. Exits 1 when it finds anything.
 *           |    COCKPIT_URL (default http://localhost:7701)
 *           |    CORE_URL    (default http://localhost:7700)
 *           |    CORE_KEY_FILE (default data/local-api.key: Core's install key)
 *           |    --quick     one size (1366x768), both themes
 *           |    --zoom=1.4  the interface zoom at its largest (Settings →
 *           |                Appearance), to see what larger text does
 *  Note     |  The rules are the gallery's (tests/gallery/inpage/
 *           |  rules.mjs, one definition for both; docs/testing.md,
 *           |  States gallery). `pnpm test:gallery` is the merge gate
 *           |  and runs on fixtures; this script looks at your own
 *           |  workspace, which the gallery never touches.
 * ------------------------------------------------------------------
 */

import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { bearer, pairUrl, readKeyFile } from '../../../scripts/local-api.mjs';
import { rules } from '../../../tests/gallery/inpage/rules.mjs';

const APP = process.env.COCKPIT_URL ?? 'http://localhost:7701';
const CORE = process.env.CORE_URL ?? 'http://localhost:7700';
// Core answers only its owner (docs/api.md): this reads the install key from the everyday profile's data
// folder (CORE_KEY_FILE names another, e.g. data/e2e/local-api.key) and connects each browser it opens.
const KEY_FILE =
  process.env.CORE_KEY_FILE ?? fileURLToPath(new URL('../../../data/local-api.key', import.meta.url));
const KEY = readKeyFile(KEY_FILE);
if (!KEY) {
  console.error(`There is no install key at ${KEY_FILE}. Start the stack with pnpm start first.`);
  process.exit(2);
}
const args = process.argv.slice(2);
const quick = args.includes('--quick');
const zoom = args.find((a) => a.startsWith('--zoom='))?.slice(7);
const only = args
  .find((a) => a.startsWith('--only='))
  ?.slice(7)
  .split(',');

const ALL_SIZES = [
  ['1366x768', 1366, 768],
  ['768x1024', 768, 1024],
  ['1024x768', 1024, 768],
  ['1920x1080', 1920, 1080],
  ['3440x1440', 3440, 1440],
];
const SIZES = quick ? ALL_SIZES.slice(0, 1) : ALL_SIZES;

async function api(path, method = 'GET', body) {
  const r = await fetch(`${CORE}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-ancile-client': 'layout-check-0001', ...bearer(KEY) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  try {
    return { status: r.status, body: JSON.parse(text) };
  } catch {
    return { status: r.status, body: text };
  }
}

/** A thread on the offline model with one answer, so the receipt has something to show. */
async function makeThread() {
  try {
    const t = await api('/threads', 'POST', {
      title: 'Layout check with a deliberately long title to see how it wraps',
      model: 'offline/echo',
    });
    const id = t.body?.id;
    if (!id) return null;
    await api(`/threads/${id}/turns`, 'POST', {
      text: 'Say hello, then list three colours.',
      model: 'offline/echo',
      idempotency_key: `layout-check-${Date.now()}`,
    });
    await new Promise((r) => setTimeout(r, 3000));
    return id;
  } catch {
    return null;
  }
}

const goto = (page, path) =>
  page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

const settle = (page, ms = 1100) => page.waitForTimeout(ms);

async function main() {
  const threadId = await makeThread();
  const screens = [
    { name: 'home', run: async (p) => goto(p, '/') },
    {
      name: 'thread-receipt',
      skip: !threadId,
      run: async (p) => {
        await goto(p, `/t/${threadId}`);
        await settle(p, 1500);
        const strip = p.locator('.rc-strip').first();
        if (await strip.count()) {
          await strip.click().catch(() => {});
          await settle(p, 700);
        }
      },
    },
    ...[
      [
        'thread-typing',
        'A long message that keeps going so the composer has to wrap it, with a very-long-unbroken-token-' +
          'x'.repeat(60),
      ],
      ['thread-slash', '/'],
      ['thread-mention', '@'],
    ].map(([name, text]) => ({
      name,
      skip: !threadId,
      run: async (p) => {
        await goto(p, `/t/${threadId}`);
        await settle(p, 1500);
        const box = p
          .locator('.composer textarea, .composer [role="textbox"], .composer [contenteditable="true"]')
          .first();
        if (await box.count()) {
          await box.click().catch(() => {});
          await p.keyboard.type(text, { delay: 0 });
          await settle(p, 500);
        }
      },
    })),
    { name: 'admin-models', run: async (p) => goto(p, '/admin/models') },
    { name: 'settings-keys', run: async (p) => goto(p, '/settings/keys') },
    { name: 'flows', run: async (p) => goto(p, '/flows') },
    {
      name: 'palette',
      run: async (p) => {
        await goto(p, '/');
        await settle(p, 600);
        await p.keyboard.press('Control+k');
        await settle(p, 600);
      },
    },
    {
      name: 'trash',
      run: async (p) => {
        await goto(p, '/');
        await settle(p, 600);
        const archive = p.getByRole('button', { name: 'Archive', exact: true }).first();
        if (await archive.count()) await archive.click().catch(() => {});
        const trash = p.getByRole('button', { name: 'Trash', exact: true }).first();
        if (await trash.count()) await trash.click().catch(() => {});
      },
    },
    { name: 'setup', run: async (p) => goto(p, '/setup') },
  ].filter((s) => !only || only.includes(s.name));

  const browser = await chromium.launch();
  const findings = [];
  const notes = [];
  for (const scheme of ['dark', 'light']) {
    for (const [size, width, height] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
      const page = await ctx.newPage();
      // Connect this browser first (a one-time code, spent at the pairing address), then open the Cockpit.
      await page.goto(await pairUrl({ coreUrl: CORE, key: KEY, where: APP }), { waitUntil: 'load' });
      await page.goto(APP, { waitUntil: 'load' });
      await settle(page, 1500);
      if (zoom) await page.evaluate((z) => document.documentElement.style.setProperty('--ui-zoom', z), zoom);
      for (const s of screens) {
        if (s.skip) {
          if (scheme === 'dark' && size === SIZES[0][0])
            notes.push(`skipped ${s.name}: Core did not make a thread`);
          continue;
        }
        try {
          await s.run(page);
          await settle(page);
          const r = await page.evaluate(rules, { op: 'static', cell: 'screen', pointer: 'fine' });
          const where = `${s.name} @ ${size}${zoom ? ` x${zoom}` : ''} ${scheme}`;
          for (const f of r.faults) findings.push(`${where}: ${f.rule}: ${f.message}`);
        } catch (e) {
          notes.push(`${s.name} @ ${size} ${scheme}: could not check (${String(e).slice(0, 120)})`);
        }
        // Back to a clean screen for the next one.
        await page.keyboard.press('Escape').catch(() => {});
      }
      await ctx.close();
    }
  }
  await browser.close();

  for (const n of notes) console.log(`note: ${n}`);
  // Group identical findings across sizes so the list reads as problems, not as repeats.
  const grouped = new Map();
  for (const f of findings) {
    const m = /^(\S+) @ (\S+(?: x[\d.]+)?) (dark|light): (.*)$/.exec(f);
    if (!m) continue;
    const key = `${m[1]}: ${m[4]}`;
    const set = grouped.get(key) ?? new Set();
    set.add(`${m[2]} ${m[3]}`);
    grouped.set(key, set);
  }
  for (const [k, v] of grouped) console.log(`${k}\n    at ${[...v].join(', ')}`);
  console.log(
    `\n${grouped.size} problem${grouped.size === 1 ? '' : 's'} across ${screens.length} screens, ${SIZES.length} sizes, 2 themes.`,
  );
  process.exit(grouped.size ? 1 : 0);
}

await main();
