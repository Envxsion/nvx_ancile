/**
 * Title    |  The sweep: every control does something
 * Ref      |  DC1 (every control does something)
 * ID       |  tests/sweep/sweep.spec.ts
 * Purpose  |  Visit every screen, press every control, and fail on a dead control, a page error, a 5xx, a control the
 *          |  keyboard cannot reach or a screen with no way out, unless tests/sweep/allow.ts says why not.
 * How      |  `pnpm test:sweep` with SWEEP_BASE_URL and SWEEP_KEY_FILE naming a throwaway stack (pnpm start:e2e).
 *          |  Screens: Home, a thread (a message, an answer, a tool step, a surface), a notebook and its flow, Flows,
 *          |  every Settings page, setup and help, whatever the rail and title bar link to, and every Ctrl+K action.
 *          |  The list of faults is written to tests/sweep/report/<project>.json and printed at the end.
 * Note     |  Not a journey: it never asserts an outcome, only that a press did something and nothing broke.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { ALLOWED } from './allow';
import {
  type Fault,
  listen,
  noExit,
  PROBE,
  press,
  progress,
  recheckDead,
  reset,
  sweepScreen,
  unreachable,
} from './crawler';

const faults: Fault[] = [];
let printed = 0;
const unpressableAll: string[] = [];
const covered: string[] = [];
const SURFACE = {
  kind: 'choices',
  spec: {
    ask: 'Which motion for the drawer?',
    options: [
      { id: 'slide', label: 'Slide in' },
      { id: 'fade', label: 'Fade' },
    ],
    default: 'slide',
  },
};

test.describe.configure({ mode: 'serial' });
test.setTimeout(20 * 60_000);

let page: Page;
const ids: { thread?: string; notebook?: string; flow?: string } = {};
const listener = { l: undefined as ReturnType<typeof listen> | undefined };

let ctx: BrowserContext;

/** A page that has the probe, the offered-setup mark and a clipboard stand-in. */
async function freshPage() {
  const p = await ctx.newPage();
  await p.addInitScript(PROBE);
  await p.addInitScript(() => {
    // Every load is a new install's preferences: the Look page's Day and Night buttons would otherwise decide the
    // world of every screen after it, whatever world this run was started for.
    try {
      localStorage.removeItem('nvx.ancile.prefs');
    } catch {
      /* no storage on this page */
    }
    sessionStorage.setItem('nvx.ancile.setup-offered', '1');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => {}, readText: async () => '' },
      configurable: true,
    });
  });
  return p;
}

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext();
  page = await freshPage();
  listener.l = listen(page, faults);
});

/** A screen that does not finish within its budget and a minute and a half: say where, and go on with a new page. */
async function guarded<T>(work: Promise<T>, name: string, budgetMs: number): Promise<T | undefined> {
  work.catch(() => undefined);
  const late = Symbol('late');
  const r = await Promise.race([
    work,
    new Promise<typeof late>((res) => setTimeout(() => res(late), budgetMs + 90_000)),
  ]);
  if (r !== late) return r as T;
  faults.push({
    screen: name,
    control: progress.last,
    kind: 'page-error',
    detail: 'the screen stopped answering: the last press never came back',
  });
  listener.l?.stop();
  await page.close({ runBeforeUnload: false }).catch(() => undefined);
  page = await freshPage();
  listener.l = listen(page, faults);
  return undefined;
}

test.afterAll(async ({ browser: _b }, testInfo) => {
  listener.l?.stop();
  const stale = ALLOWED.filter(
    (a) =>
      !faults.some(
        (f) =>
          a.screen.test(f.screen) &&
          a.control.test(f.control) &&
          f.kind === a.kind &&
          (!a.detail || a.detail.test(f.detail)),
      ),
  );
  const out = fileURLToPath(new URL('./report', import.meta.url));
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, `${testInfo.project.name}.json`),
    JSON.stringify(
      { covered, faults, unpressable: unpressableAll, staleAllowed: stale.map((a) => a.reason) },
      null,
      2,
    ),
  );
  console.log(
    `\nSweep: ${covered.length} screens. ${faults.length} faults.\n${faults.map((f) => `  [${f.kind}] ${f.screen} :: ${f.control} :: ${f.detail}`).join('\n')}\n`,
  );
});

const allowed = (f: Fault) =>
  ALLOWED.some(
    (a) =>
      a.screen.test(f.screen) &&
      a.control.test(f.control) &&
      a.kind === f.kind &&
      (!a.detail || a.detail.test(f.detail)),
  );

async function visit(url: string, scope = 'main', pressAll = true, name = url) {
  const l = listener.l as ReturnType<typeof listen>;
  l.screen.value = name;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    // A cold dev server compiles a screen the first time it is asked for it: give it time before judging it blank.
    await page.waitForSelector(`${scope} :is(button, a[href])`, { timeout: 25_000 });
  } catch (e) {
    faults.push({
      screen: name,
      control: '(screen)',
      kind: 'page-error',
      detail: `the screen did not show any control within 25 seconds: ${String(e).slice(0, 120)}`,
    });
    return;
  }
  await page.waitForTimeout(1200);
  covered.push(name);
  for (const c of [...new Set(await unreachable(page, scope))])
    faults.push({
      screen: name,
      control: c,
      kind: 'unreachable',
      detail: 'visible, but the keyboard cannot reach it',
    });
  if (await noExit(page))
    faults.push({
      screen: name,
      control: '(screen)',
      kind: 'no-exit',
      detail: 'no rail, back, close or home control',
    });
  if (pressAll) {
    const o = { screen: name, url, scope, budgetMs: Number(process.env.SWEEP_BUDGET_MS ?? 120_000) };
    const r = await guarded(sweepScreen(page, l, o, faults), name, o.budgetMs);
    if (!r) return;
    await recheckDead(page, listener.l ?? l, o, faults);
    unpressableAll.push(...r.unpressable.map((u) => `${name} :: ${u}`));
    console.log(
      `SCREEN ${name}: pressed ${r.pressed} of ${r.total}, could not press ${r.unpressable.length}`,
    );
  }
  for (const f of faults.slice(printed).filter((x) => !allowed(x)))
    console.log(`FAULT [${f.kind}] ${f.screen} :: ${f.control} :: ${f.detail}`);
  printed = faults.length;
}

test('seed: a thread with a message, an answer, a tool step and a surface; a notebook', async () => {
  for (let attempt = 0; attempt < 4 && !/\/t\/thr_/.test(page.url()); attempt++) {
    await page.goto('/');
    // The composer knows which model it sends to once the app has hydrated: before that Enter does nothing.
    await expect(page.getByRole('button', { name: /Offline test model/ }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.waitForTimeout(1500);
    const composer = page.getByRole('textbox', { name: 'Message' });
    await composer.fill('/say Hello from the sweep. Here is an answer to read.');
    // A leading slash opens the command list, where Enter would pick a command: press Send instead.
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForURL(/\/t\/thr_/, { timeout: 12_000 }).catch(() => undefined);
  }
  ids.thread = /\/t\/(thr_\w+)/.exec(page.url())?.[1];
  for (const text of [
    '/tool memory_search {"query":"sweep"}',
    `/tool surface_emit ${JSON.stringify(SURFACE)}`,
  ]) {
    const box = page.getByRole('textbox', { name: 'Message' });
    // The Send button is off while the last turn is still being answered: fill and press until it takes.
    for (let i = 0; i < 12; i++) {
      await box.fill(text);
      const sent = await page
        .getByRole('button', { name: 'Send' })
        .click({ timeout: 2000 })
        .then(
          () => true,
          () => false,
        );
      if (sent) break;
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(3500);
  }
  const nb = await page.request.post('/api/v1/notebooks', { data: { title: 'Sweep notebook' } });
  if (nb.ok()) ids.notebook = ((await nb.json()) as { id: string }).id;
  expect(ids.thread, 'a thread was made').toBeTruthy();
});

test('Home, with the shell (title bar, rail, status bar)', async () => {
  await visit('/', 'body', true, '/');
});

test('Thread', async () => {
  await visit(`/t/${ids.thread}`, 'body', true, '/t/:thread');
});

test('Notebook and its flow', async () => {
  test.skip(!ids.notebook, 'no notebook was made');
  await visit(`/n/${ids.notebook}`, 'main', true, '/n/:notebook');
  await visit(`/n/${ids.notebook}/flow`, 'main', true, '/n/:notebook/flow');
});

test('Flows', async () => {
  await visit('/flows', 'main', true, '/flows');
  const list = await page.request
    .get('/api/v1/flows')
    .then((r) => (r.ok() ? r.json() : null))
    .catch(() => null);
  const first = (Array.isArray(list) ? list[0] : (list as { items?: { id: string }[] } | null)?.items?.[0])
    ?.id;
  if (first) await visit(`/flows/${first}`, 'main', true, '/flows/:flow');
});

test('Every Settings page', async () => {
  await page.goto('/settings/look');
  await page.waitForTimeout(1500);
  const groups = await page.evaluate(() =>
    [
      ...new Set(
        [...document.querySelectorAll('a[href^="/settings/"]')].map(
          (a) => a.getAttribute('href')?.split(/[?#]/)[0] ?? '',
        ),
      ),
    ].filter(Boolean),
  );
  expect(groups.length, 'the Settings rail lists its pages').toBeGreaterThan(5);
  // Given without the leading slash, so that a Git Bash shell does not turn the value into a Windows path.
  const only = process.env.SWEEP_PAGES?.split(',').map((p) => `/${p.replace(/^\/+/, '')}`);
  console.log(`SETTINGS pages: ${groups.join(' ')}`);
  for (const g of groups.filter((x) => !only || only.includes(x))) await visit(g, 'main', true, g);
});

test('Setup, help and what the shell links to', async () => {
  await visit('/setup', 'body', true, '/setup');
  await visit('/open/help', 'body', false, '/open/help'); // opens the guide over Home; its controls are not crawled (see allow.ts)
  await page.goto('/');
  await page.waitForTimeout(1200);
  const links = await page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll('a[href^="/"]')].map(
        (a) => a.getAttribute('href')?.split(/[?#]/)[0] ?? '',
      ),
    ),
  ]);
  const done = new Set(covered);
  for (const href of links.filter(
    (h) => h && !done.has(h) && !/^\/(t|n|settings|flows|setup|open)\b/.test(h),
  ))
    await visit(href, 'main', true, href);
});

/**
 * A state the home screen does not show until a person asks (the guide, a menu, a floated pane): `prepare` brings it
 * up, and the crawler brings it back after any press that closes it.
 */
async function scenario(
  name: string,
  url: string,
  scope: string,
  prepare: () => Promise<void>,
  budgetMs = Number(process.env.SWEEP_BUDGET_MS ?? 120_000),
) {
  const l = listener.l as ReturnType<typeof listen>;
  l.screen.value = name;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  await prepare().catch(() => undefined);
  await page.waitForTimeout(700);
  if (
    !(await page
      .locator(scope)
      .first()
      .isVisible()
      .catch(() => false))
  ) {
    faults.push({
      screen: name,
      control: '(screen)',
      kind: 'dead',
      detail: `the state did not come up: nothing matched ${scope} after the steps a person takes to get there`,
    });
    return;
  }
  covered.push(name);
  for (const c of [...new Set(await unreachable(page, scope))])
    faults.push({
      screen: name,
      control: c,
      kind: 'unreachable',
      detail: 'visible, but the keyboard cannot reach it',
    });
  const o = { screen: name, url, scope, budgetMs, prepare };
  const r = await guarded(sweepScreen(page, l, o, faults), name, budgetMs);
  if (!r) return;
  await recheckDead(page, listener.l ?? l, o, faults);
  unpressableAll.push(...r.unpressable.map((u) => `${name} :: ${u}`));
  console.log(`SCREEN ${name}: pressed ${r.pressed} of ${r.total}, could not press ${r.unpressable.length}`);
  for (const f of faults.slice(printed).filter((x) => !allowed(x)))
    console.log(`FAULT [${f.kind}] ${f.screen} :: ${f.control} :: ${f.detail}`);
  printed = faults.length;
}

const clickIf = async (sel: string) => {
  const b = page.locator(sel).first();
  if (await b.isVisible().catch(() => false)) await b.click({ timeout: 3000 });
};

const openGuide = async () => {
  // Open on its contents. An article left showing is closed and the guide opened again.
  if ((await page.locator('.help__contents').count()) > 0) return;
  if ((await page.locator('.help').count()) > 0) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');
  await page.keyboard.press('h');
  if (
    !(await page
      .locator('.help')
      .first()
      .waitFor({ timeout: 2500 })
      .then(
        () => true,
        () => false,
      ))
  ) {
    await page.goto('/open/help');
    await page.locator('.help').first().waitFor({ timeout: 8000 });
  }
};

const viaPalette = async (phrase: string) => {
  await reset(page, page.url().replace(/^https?:\/\/[^/]+/, ''));
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: /command/i }).waitFor({ timeout: 5000 });
  await page.keyboard.type(phrase);
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
};

const floatFirstPane = async () => {
  if ((await page.locator('[aria-label$=": window"]').count()) > 0) return;
  // A new install shows one pane: open the agents board beside it, then float that one.
  if ((await page.locator('[aria-label$=": pane menu"]').count()) < 2) await viaPalette('agents board');
  // The notebook's own view pane cannot float; the panes beside it can.
  const n = await page.locator('[aria-label$=": pane menu"]').count();
  for (let i = n - 1; i >= 0; i--) {
    await page.locator('[aria-label$=": pane menu"]').nth(i).click({ timeout: 4000 });
    const item = page.getByRole('menuitem', { name: /Float as a window/ });
    if (await item.isVisible({ timeout: 600 }).catch(() => false)) {
      await item.click({ timeout: 4000 });
      await page.waitForTimeout(700);
      return;
    }
    await page.keyboard.press('Escape');
  }
};

test('The guide: every control in it', async () => {
  await scenario('guide', '/', '.help', openGuide, 150_000);
});

test('Tours: Next, Skip and Done through every step of every tour', async () => {
  const l = listener.l as ReturnType<typeof listen>;
  await page.goto('/');
  await page.waitForTimeout(1500);
  await openGuide();
  const names = await page
    .locator('.help__tour .help__tour-text > span:first-child')
    .evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()));
  const unique = [...new Set(names)].filter((n) => n && !/^Continue the tour/.test(n));
  console.log(`SCREEN tours: ${unique.length} tours`);
  expect(unique.length, 'the guide lists its tours').toBeGreaterThan(10);
  for (const [i, title] of unique.entries()) {
    const screen = `tour "${title}"`;
    l.screen.value = screen;
    await page.goto('/');
    await page.waitForTimeout(900);
    await openGuide();
    // The tours of the newest release sit folded under "New in …".
    await page
      .locator('details.help__more:not([open]) > summary')
      .click({ timeout: 1500 })
      .catch(() => undefined);
    const start = page.locator('.help__tour', { hasText: title }).first();
    if (!(await start.isVisible().catch(() => false))) {
      faults.push({
        screen,
        control: 'Start',
        kind: 'dead',
        detail: 'the tour is listed but cannot be started',
      });
      continue;
    }
    await start.click({ timeout: 4000 }).catch(() => undefined);
    let last = '';
    let stuck = 0;
    for (let step = 0; step < 40; step++) {
      const card = page.locator('.tour__card').first();
      const there = await card.waitFor({ state: 'visible', timeout: 7000 }).then(
        () => true,
        () => false,
      );
      if (!there) {
        if (step === 0)
          faults.push({
            screen,
            control: 'Start',
            kind: 'dead',
            detail: 'no tour card appeared within 7 seconds',
          });
        break;
      }
      await page.waitForTimeout(350);
      const where =
        (await card
          .locator('.tour__dots')
          .getAttribute('aria-label')
          .catch(() => '')) ?? '';
      const note = await card
        .locator('.tour__missing')
        .first()
        .textContent({ timeout: 300 })
        .catch(() => null);
      if (note && /not on this screen|missing|gone|cannot find/i.test(note))
        faults.push({
          screen,
          control: where,
          kind: 'dead',
          detail: `the step points at something that is not there: ${note.slice(0, 100)}`,
        });
      const next = card.getByRole('button', { name: /^(Next|Skip|Done)$/ });
      if (!(await next.isVisible().catch(() => false))) {
        faults.push({ screen, control: where, kind: 'dead', detail: 'the card has no Next, Skip or Done' });
        break;
      }
      if (where === last && ++stuck > 1) {
        faults.push({ screen, control: where, kind: 'dead', detail: 'Next did not move the tour on' });
        await card
          .getByRole('button', { name: /Stop the tour/ })
          .click()
          .catch(() => undefined);
        break;
      }
      if (where !== last) stuck = 0;
      last = where;
      await next.click({ timeout: 3000 }).catch(() => undefined);
      // The next step may first take the person to another screen: wait for the step to change, not a fixed moment.
      await page
        .waitForFunction(
          (prev) => {
            const d = document.querySelector('.tour__dots');
            return !d || d.getAttribute('aria-label') !== prev;
          },
          where,
          { timeout: 5000 },
        )
        .catch(() => undefined);
      await page.waitForTimeout(300);
    }
    // Leave nothing running for the next tour.
    await page
      .locator('.tour__card')
      .getByRole('button', { name: /Stop the tour/ })
      .click({ timeout: 800 })
      .catch(() => undefined);
    if (i % 6 === 5) console.log(`  tours so far: ${i + 1} of ${unique.length}`);
  }
});

test('Getting started, quick settings, the slash menu', async () => {
  // The Home sweep pressed "Hide card": a new install shows the start card, so start from one.
  await page.request.put('/api/v1/ui-state/help', { data: { value: null } }).catch(() => undefined);
  await page.goto('/');
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (/help/i.test(k)) localStorage.removeItem(k);
  });
  // The card is on Home itself: nothing to open first.
  await scenario('getting started', '/', '.start-card', async () => undefined, 90_000);
  await scenario(
    'quick settings',
    '/',
    '.qs',
    async () => {
      if ((await page.locator('.qs').count()) === 0) await clickIf('button[aria-label="Quick settings"]');
    },
    90_000,
  );
  await scenario(
    'slash menu',
    '/',
    '[role="listbox"]',
    async () => {
      const box = page.getByRole('textbox', { name: 'Message' });
      await box.click({ timeout: 3000 });
      await box.fill(''); // the same text again would not open the menu again
      await box.fill('/');
      await page
        .locator('[role="listbox"]')
        .first()
        .waitFor({ timeout: 3000 })
        .catch(() => undefined);
      await page.waitForTimeout(500);
    },
    90_000,
  );
});

test('The agents board tile, floating windows and the hidden bar', async () => {
  test.skip(!ids.notebook, 'no notebook was made');
  await scenario('agents tile', `/t/${ids.thread}`, '[data-surface="agents"]', async () => {
    if ((await page.locator('[data-surface="agents"]').count()) === 0) await viaPalette('agents board');
  });
  await scenario('floating window', `/n/${ids.notebook}`, '[aria-label$=": window"]', floatFirstPane, 90_000);
  await scenario(
    'hidden panes and Show',
    `/n/${ids.notebook}`,
    '.ws-panes-btn, .ws-cards',
    async () => {
      if ((await page.locator('.ws-panes-btn, .ws-card').count()) > 0) return;
      await floatFirstPane();
      await clickIf('[aria-label^="Minimise "]');
      await page.waitForTimeout(500);
    },
    90_000,
  );
});

test('The receipt: the run timeline fold', async () => {
  await scenario(
    'receipt run timeline',
    `/t/${ids.thread}`,
    '.rc-fold',
    async () => {
      if ((await page.locator('.rc-fold').count()) === 0)
        await page
          .locator('[aria-label*="receipt" i]')
          .first()
          .dispatchEvent('click')
          .catch(() => undefined);
      await page
        .locator('.rc-fold')
        .first()
        .waitFor({ timeout: 4000 })
        .catch(() => undefined);
      const fold = page.locator('.rc-fold__btn', { hasText: 'Run timeline' }).first();
      if ((await fold.getAttribute('aria-expanded').catch(() => 'true')) === 'false')
        await fold.click({ timeout: 3000 });
      await page.waitForTimeout(500);
    },
    90_000,
  );
});

test('Settings, Usage', async () => {
  if (!covered.includes('/settings/usage')) await visit('/settings/usage', 'main', true, '/settings/usage');
});

test('Ctrl+K: every action', async () => {
  test.setTimeout(55 * 60_000);
  const l = listener.l as ReturnType<typeof listen>;
  l.screen.value = 'palette';
  covered.push('palette');
  await page.goto('/');
  await page.waitForTimeout(1500);
  const open = async () => {
    await reset(page, '/');
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: /command/i }).waitFor({ timeout: 5000 });
  };
  // The palette shows a few actions until a person types: find them all by typing each letter, as a person would.
  const names = new Set<string>();
  for (const q of ['', ...'abcdefghijklmnopqrstuvwxyz']) {
    await open().catch(() => undefined);
    if (q) await page.keyboard.type(q);
    await page.waitForTimeout(150);
    for (const n of await page
      .getByRole('option')
      .evaluateAll((els) => els.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60))))
      if (n) names.add(n);
  }
  console.log(`SCREEN palette: ${names.size} actions`);
  if (names.size === 0)
    faults.push({
      screen: 'palette',
      control: '(palette)',
      kind: 'dead',
      detail: 'Ctrl+K opened a palette with no actions',
    });
  for (const name of [...names].slice(0, Number(process.env.SWEEP_PALETTE_MAX ?? 100000))) {
    await open().catch(() => undefined);
    await page.keyboard.type(name.slice(0, 22));
    await page.waitForTimeout(150);
    const item = page
      .getByRole('option')
      .filter({ hasText: name.slice(0, 22) })
      .first();
    if (!(await item.isVisible().catch(() => false))) continue;
    const r = await press(page, l, item);
    if (r.verdict === 'dead')
      faults.push({
        screen: 'palette',
        control: `option "${name}"`,
        kind: 'dead',
        detail: 'chosen from Ctrl+K, nothing happened within one second',
      });
    await reset(page, '/');
  }
});

test('the sweep found no fault that is not allowed', async () => {
  const real = faults.filter((f) => !allowed(f));
  expect(real, real.map((f) => `[${f.kind}] ${f.screen} :: ${f.control} :: ${f.detail}`).join('\n')).toEqual(
    [],
  );
});
