/**
 * Title    |  The sweep tests itself
 * Ref      |  DC1 (every control does something)
 * ID       |  tests/sweep/harness.spec.ts
 * Purpose  |  A sweep that finds nothing proves nothing unless it can find something. A page of known controls: one
 *          |  dead, the rest alive in each way a press can matter. The crawler must call exactly the dead one dead.
 * How      |  Served from a route inside the browser, so the probe is installed the way it is for the app.
 */
import { expect, test } from '@playwright/test';
import { CONTROLS, controlsIn, listen, PROBE, sweepScreen, unreachable } from './crawler';

const PAGE = `<!doctype html><html><body><script>
  function openMenu() {
    const m = document.createElement('div');
    m.setAttribute('role', 'menu');
    const quiet = document.createElement('button');
    quiet.setAttribute('role', 'menuitem');
    quiet.textContent = 'Quiet item';
    const live = document.createElement('button');
    live.setAttribute('role', 'menuitem');
    live.textContent = 'Live item';
    live.onclick = () => { document.getElementById('out').textContent = 'item'; };
    m.append(quiet, live);
    document.body.append(m);
  }
</script><main>
  <button id="dead">Does nothing</button>
  <button id="text" onclick="document.getElementById('out').textContent = 'changed'">Changes text</button>
  <button id="focus" onclick="document.getElementById('field').focus()">Moves focus</button>
  <button id="req" onclick="fetch('/ping')">Asks for something</button>
  <button id="nav" onclick="history.pushState({}, '', '/elsewhere')">Changes the address</button>
  <button id="menu" onclick="openMenu()">Opens a menu</button>
  <button id="selected" role="tab" aria-selected="true">Already the current tab</button>
  <div role="button" id="faker" onclick="document.getElementById('out').textContent = 'faker'">A div that is a button but not focusable</div>
  <input id="field" aria-label="Field"><p id="out">start</p>
</main></body></html>`;

test('the crawler calls the dead press dead, and nothing else', async ({ page }) => {
  await page.addInitScript(PROBE);
  await page.route('http://sweep.test/**', (route) => {
    const u = new URL(route.request().url());
    return route.fulfill(u.pathname === '/ping' ? { status: 204 } : { contentType: 'text/html', body: PAGE });
  });
  await page.goto('http://sweep.test/');
  const faults: Parameters<typeof sweepScreen>[3] = [];
  const l = listen(page, faults);
  const o = { screen: 'harness', url: 'http://sweep.test/', scope: 'main', budgetMs: 60_000 };
  const listed = (await controlsIn(page, 'main')).map((c) => c.label);
  expect(listed.some((x) => x.includes('Already the current tab'))).toBe(false); // the current tab is not pressed
  await sweepScreen(page, l, o, faults);
  l.stop();
  const dead = faults.filter((f) => f.kind === 'dead').map((f) => f.control);
  expect(dead.filter((d) => d.includes('Does nothing'))).toHaveLength(1);
  expect(
    dead.filter((d) => !d.includes('Does nothing') && !d.includes('Quiet item')),
    `faults: ${JSON.stringify(faults.map((f) => [f.kind, f.control]))}`,
  ).toEqual([]);
  // The item of the opened menu that does nothing is found one level down.
  expect(dead.some((d) => d.includes('Opens a menu') && d.includes('Quiet item'))).toBe(true);
});

test('a control the keyboard cannot reach is found', async ({ page }) => {
  await page.addInitScript(PROBE);
  await page.route('http://sweep.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: PAGE }),
  );
  await page.goto('http://sweep.test/');
  const out = await unreachable(page, 'main');
  expect(out.some((x) => x.includes('A div that is a button'))).toBe(true);
  expect(out.some((x) => x.includes('Does nothing'))).toBe(false);
  expect(CONTROLS).toContain('role="button"');
});

// A menu that closes on Escape and on a click outside and gives focus back is quiet; one that does not is named.
const MENUS = `<!doctype html><html><body><script>
  function menu(returnsFocus, closes) {
    return (e) => {
      const trigger = e.currentTarget;
      const m = document.createElement('div');
      m.setAttribute('role', 'menu');
      const item = document.createElement('button');
      item.setAttribute('role', 'menuitem');
      item.textContent = 'Item';
      item.onclick = () => { document.getElementById('out').textContent = 'item'; };
      m.append(item);
      document.body.append(m);
      item.focus();
      const close = () => { if (!closes) return; m.remove(); if (returnsFocus) trigger.focus(); else document.body.focus(); };
      document.addEventListener('keydown', (k) => { if (k.key === 'Escape') close(); }, { once: true });
      setTimeout(() => document.addEventListener('pointerdown', (p) => { if (!m.contains(p.target)) close(); }, { once: true }), 0);
    };
  }
</script><main>
  <button id="good" onclick="menu(true, true)(event)">Good menu</button>
  <button id="lost" onclick="menu(false, true)(event)">Menu that loses focus</button>
  <button id="stuck" onclick="menu(true, false)(event)">Menu that stays open</button>
  <p id="out">start</p>
</main></body></html>`;

test('a menu that does not close, or does not give focus back, is named; a good one is not', async ({
  page,
}) => {
  await page.addInitScript(PROBE);
  await page.route('http://sweep.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: MENUS }),
  );
  await page.goto('http://sweep.test/');
  const faults: Parameters<typeof sweepScreen>[3] = [];
  const l = listen(page, faults);
  await sweepScreen(
    page,
    l,
    { screen: 'menus', url: 'http://sweep.test/', scope: 'main', budgetMs: 60_000 },
    faults,
  );
  l.stop();
  const focus = faults.filter((f) => f.kind === 'focus').map((f) => `${f.control} ${f.detail}`);
  expect(focus.filter((f) => f.includes('Good menu'))).toEqual([]);
  expect(focus.some((f) => f.includes('Menu that loses focus') && /focus did not return/.test(f))).toBe(true);
  expect(focus.some((f) => f.includes('Menu that stays open') && /did not close/.test(f))).toBe(true);
});
