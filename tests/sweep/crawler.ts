/**
 * Title    |  The sweep's crawler
 * Ref      |  DC1 (every control does something)
 * ID       |  tests/sweep/crawler.ts
 * Purpose  |  Press every visible control on a screen like an impatient person, and say which presses did nothing.
 * How      |  A probe in the page counts DOM changes. A press is alive when, within a second, the address changed, the
 *          |  page changed (any DOM mutation but a style animation), a request went out, focus moved to something
 *          |  other than the control, or a dialog, menu or toast appeared. A press that does none of those is dead.
 *          |  Menus, popovers and dialogs the press opens are crawled one level down (items are pressed, dialogs are
 *          |  cancelled). Also: a visible control the keyboard cannot reach, and a screen with no way out.
 * Note     |  Throwaway stacks only (global-setup refuses the everyday ones). Destructive presses are fine there.
 */
import type { Locator, Page } from '@playwright/test';

export type FaultKind =
  | 'dead'
  | 'page-error'
  | 'console-error'
  | 'http-5xx'
  | 'unreachable'
  | 'no-exit'
  | 'focus';

export interface Fault {
  screen: string;
  control: string;
  kind: FaultKind;
  detail: string;
  /** How to find the control again, for the second look at a dead press. */
  ctl?: Control;
}

/** The things a person presses. */
export const CONTROLS =
  'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="radio"], [role="option"], [role="slider"], [role="combobox"], input[type="checkbox"], input[type="radio"], input[type="range"], select, summary, [onclick]';

const OVERLAY =
  '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [data-radix-popper-content-wrapper]';

/** In a dialog, these are not pressed (the dialog is cancelled, never confirmed). */
const CONFIRMS =
  /^(delete|remove|discard|reset|clear|erase|wipe|sign out|log out|restart|terminate|forget|revoke|purge|put every key back)/i;
/** Links that leave the app are never followed. */
const EXTERNAL = /^(https?:)?\/\/(?!localhost|127\.0\.0\.1)|^mailto:/;

/** Installed before the app loads: counts what changes. */
export const PROBE = () => {
  const w = window as unknown as { __sweep: { mut: number; ids: WeakMap<Element, number> } };
  w.__sweep = { mut: 0, ids: new WeakMap() };
  const start = () => {
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'attributes' && (m.attributeName === 'style' || m.attributeName === 'data-sweep'))
          continue;
        w.__sweep.mut++;
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start);
};

/** The press the crawler is on, so a screen that stops answering can say where. */
export const progress = { last: '' };

export interface Listener {
  faults: Fault[];
  requests: () => number;
  screen: { value: string };
  stop: () => void;
}

/** Page errors, console errors and 5xx answers, tagged with the screen they happened on. */
export function listen(page: Page, faults: Fault[]): Listener {
  const screen = { value: '' };
  let requests = 0;
  // The same failure on the same screen is one fault, however often the page asks (ids are not part of it).
  const seen = new Set<string>();
  const add = (kind: FaultKind, detail: string) => {
    const key = `${screen.value}|${kind}|${detail.replace(/[a-z]{3}_[0-9A-Z]{20,}/g, ':id').slice(0, 120)}`;
    if (seen.has(key)) return;
    seen.add(key);
    faults.push({ screen: screen.value, control: '(page)', kind, detail: detail.slice(0, 700) });
  };
  const onConsole = async (m: {
    type(): string;
    text(): string;
    args(): { jsonValue(): Promise<unknown> }[];
  }) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // A resource failure is judged from its response (below); a stream closed by a navigation is not an error.
    if (/ERR_ABORTED|EventSource|Failed to load resource|net::ERR/.test(t)) return;
    // React's own messages carry their values (the key, the component) as arguments, not in the text.
    const more = await Promise.all(
      m
        .args()
        .slice(1, 4)
        .map((a) => a.jsonValue().catch(() => '')),
    );
    add(
      'console-error',
      [t, ...more.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))].join(' | '),
    );
  };
  const onError = (e: Error) => {
    // Our own scripted press has no real pointer to capture: a handle that captures one throws here, and a person's would not.
    if (/setPointerCapture.*No active pointer/.test(e.message)) return;
    add('page-error', e.message);
  };
  const onRequest = (r: { url(): string; resourceType(): string }) => {
    if (r.resourceType() === 'eventsource' || /\/(events|stream)(\?|$)/.test(r.url())) return;
    if (/\.(js|css|tsx?|svg|woff2?|png|map)(\?|$)|@vite|@react-refresh|node_modules/.test(r.url())) return;
    requests++;
  };
  const onResponse = async (r: {
    status(): number;
    url(): string;
    request(): { method(): string };
    text(): Promise<string>;
  }) => {
    if (r.status() < 500) return;
    const body = await r.text().catch(() => '');
    // Only Core's own answers count; the dev proxy answers 500 with an empty body while Core restarts.
    if (/"code"\s*:/.test(body))
      add('http-5xx', `${r.status()} ${r.request().method()} ${r.url()} ${body.slice(0, 120)}`);
  };
  page.on('console', onConsole);
  page.on('pageerror', onError);
  page.on('request', onRequest);
  page.on('response', onResponse);
  return {
    faults,
    requests: () => requests,
    screen,
    stop: () => {
      page.off('console', onConsole);
      page.off('pageerror', onError);
      page.off('request', onRequest);
      page.off('response', onResponse);
    },
  };
}

interface Snap {
  url: string;
  mut: number;
  req: number;
  focus: string;
  overlays: number;
}

const snap = (page: Page, l: Listener): Promise<Snap> =>
  Promise.race([
    snapNow(page, l),
    new Promise<never>((_, no) => setTimeout(() => no(new Error('page unresponsive')), 6000)),
  ]);

const snapNow = (page: Page, l: Listener): Promise<Snap> =>
  page
    .evaluate((overlay) => {
      const w = window as unknown as { __sweep?: { mut: number } };
      const a = document.activeElement;
      return {
        url: location.pathname + location.search + location.hash,
        mut: w.__sweep?.mut ?? 0,
        focus:
          a && a !== document.body ? `${a.tagName}|${a.getAttribute('data-sweep') ?? ''}|${a.className}` : '',
        overlays: Array.from(document.querySelectorAll(overlay)).filter(
          (e) =>
            e.getAttribute('role') !== 'tooltip' &&
            !e.querySelector('[role=tooltip]') &&
            !(e.hasAttribute('data-radix-popper-content-wrapper') && e.childElementCount === 0),
        ).length,
      };
    }, OVERLAY)
    .then((s) => ({ ...s, req: l.requests() }));

export interface Control {
  key: string;
  label: string;
  nth: number;
}

/** The visible, enabled controls inside a scope, each with a key that finds it again after the page changes. */
export async function controlsIn(page: Page, scope: string, max = 150): Promise<Control[]> {
  return page.evaluate(
    ({ scope, controls, max }) => {
      // The scope may name several places at once (a title bar button and the bar of hidden panes).
      const roots = Array.from(document.querySelectorAll(scope));
      if (!roots.length) return [];
      const seen = new Map<string, number>();
      const out: { key: string; label: string; nth: number }[] = [];
      const all = roots.flatMap((r) => [
        ...(r.matches(controls) ? [r] : []),
        ...Array.from(r.querySelectorAll(controls)),
      ]);
      for (const e of all) {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || cs.display === 'none') continue;
        if ((e as HTMLButtonElement).disabled || e.getAttribute('aria-disabled') === 'true') continue;
        if (e.closest('[inert], [aria-hidden="true"]')) continue;
        const label =
          e.getAttribute('aria-label') ??
          e.getAttribute('title') ??
          (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) ??
          '';
        const key = `${e.tagName.toLowerCase()}|${e.getAttribute('role') ?? ''}|${label}`;
        const nth = seen.get(key) ?? 0;
        seen.set(key, nth + 1);
        // The tab, page or choice that is already the current one: pressing it again rightly changes nothing.
        if (
          e.getAttribute('aria-selected') === 'true' ||
          e.getAttribute('aria-current') ||
          (e.getAttribute('role') === 'radio' && e.getAttribute('aria-checked') === 'true')
        )
          continue;
        // The chosen segment of a row of exclusive buttons (aria-pressed used as a choice, like "All" in a filter row).
        if (
          e.getAttribute('aria-pressed') === 'true' &&
          (e.parentElement?.querySelectorAll(':scope > [aria-pressed]').length ?? 0) > 1
        )
          continue;
        out.push({
          key,
          label: `${e.tagName.toLowerCase()}${e.getAttribute('role') ? `[${e.getAttribute('role')}]` : ''} "${label}"`,
          nth,
        });
        if (out.length >= max) break;
      }
      // Links take the person to another screen and cost a reload each, and a tour's start closes the guide: press the
      // screen's own controls first.
      const late = (c: { label: string }) =>
        c.label.startsWith('a ') || /steps?, about \d+ min/.test(c.label);
      return [...out.filter((c) => !late(c)), ...out.filter(late)];
    },
    { scope, controls: CONTROLS, max },
  );
}

/** Mark one control in the page and return a locator for it, or null if it is gone. */
async function find(page: Page, scope: string, c: Control): Promise<Locator | null> {
  const ok = await page.evaluate(
    ({ scope, controls, key, nth }) => {
      for (const old of document.querySelectorAll('[data-sweep="target"]')) old.removeAttribute('data-sweep');
      const roots = Array.from(document.querySelectorAll(scope));
      if (!roots.length) return false;
      let seen = 0;
      const all = roots.flatMap((r) => [
        ...(r.matches(controls) ? [r] : []),
        ...Array.from(r.querySelectorAll(controls)),
      ]);
      for (const e of all) {
        const r = e.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        const label =
          e.getAttribute('aria-label') ??
          e.getAttribute('title') ??
          (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (`${e.tagName.toLowerCase()}|${e.getAttribute('role') ?? ''}|${label}` !== key) continue;
        if (seen++ === nth) {
          e.setAttribute('data-sweep', 'target');
          return true;
        }
      }
      return false;
    },
    { scope, controls: CONTROLS, key: c.key, nth: c.nth },
  );
  return ok ? page.locator('[data-sweep="target"]').first() : null;
}

export interface PressResult {
  verdict: 'alive' | 'dead' | 'unpressable' | 'skipped' | 'hung';
  opened: boolean;
  /** The control could not be clicked where it sits (hover-only, under something): its handler was pressed by script. */
  scripted?: boolean;
}

/** Press a control and wait up to a second for anything to change. */
export async function press(page: Page, l: Listener, el: Locator): Promise<PressResult> {
  const href = await el.getAttribute('href').catch(() => null);
  if (href && EXTERNAL.test(href)) return { verdict: 'skipped', opened: false };
  if ((await el.getAttribute('target').catch(() => null)) === '_blank')
    return { verdict: 'skipped', opened: false };
  const before = await snap(page, l).catch(() => null);
  if (!before) return { verdict: 'unpressable', opened: false };
  // A control that only shows on hover, or sits under something, cannot be clicked at its place: its handler is
  // still pressed (a script click), so a dead handler is found either way.
  let scripted = false;
  const clicked = await el
    .click({ timeout: 800 })
    .catch(() => {
      scripted = true;
      return el.evaluate((e) => {
        // The whole press, as a pointer makes it: menus open on pointer-down, not on click.
        const at = e.getBoundingClientRect();
        const init = {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerType: 'mouse',
          clientX: at.x + at.width / 2,
          clientY: at.y + at.height / 2,
        };
        for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
          e.dispatchEvent(new PointerEvent(t, init));
        (e as HTMLElement).click();
      });
    })
    .then(() => true)
    .catch(() => false);
  if (!clicked) return { verdict: 'unpressable', opened: false };
  // The control marks itself as focused by being clicked: that is not a change.
  const start = Date.now();
  while (Date.now() - start < 1000) {
    await page.waitForTimeout(100);
    const now = await snap(page, l).catch((e) =>
      String(e).includes('unresponsive') ? ('hung' as const) : null,
    );
    if (now === 'hung') return { verdict: 'hung', opened: false };
    if (!now) return { verdict: 'alive', opened: false }; // the page went away: a navigation
    // Focus is a change only when it lands on something other than the control that was pressed.
    const focusMovedAway = now.focus !== '' && now.focus !== before.focus && !now.focus.includes('|target|');
    if (
      now.url !== before.url ||
      now.mut !== before.mut ||
      now.req !== before.req ||
      now.overlays !== before.overlays ||
      focusMovedAway
    )
      return { verdict: 'alive', opened: now.overlays > before.overlays, scripted };
  }
  return { verdict: 'dead', opened: false };
}

/** Put the screen back: close what is open, and return to the address if a press left it. */
export async function reset(page: Page, url: string) {
  for (let i = 0; i < 2; i++) {
    const open = await page
      .locator(OVERLAY)
      .count()
      .catch(() => 0);
    if (open === 0) break;
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(450); // a closing menu gives focus back to its control a moment after it closes
  }
  const now = await page.evaluate(() => location.pathname + location.search).catch(() => '');
  if (now !== url.replace(/#.*$/, '')) {
    await page.goto(url).catch(() => {});
    await page.waitForTimeout(700);
  }
}

/** Visible controls the keyboard cannot reach, found without pressing anything. */
export async function unreachable(page: Page, scope: string): Promise<string[]> {
  return page.evaluate(
    ({ scope, controls }) => {
      const roots = Array.from(document.querySelectorAll(scope));
      const root = roots[0];
      if (!root) return [];
      const roving = ['tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'radio', 'option', 'treeitem'];
      const out: string[] = [];
      const all = roots.flatMap((r) => [
        ...(r.matches(controls) ? [r] : []),
        ...Array.from(r.querySelectorAll(controls)),
      ]);
      for (const e of all) {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || cs.display === 'none') continue;
        if ((e as HTMLButtonElement).disabled || e.getAttribute('aria-disabled') === 'true') continue;
        if (e.closest('[inert], [aria-hidden="true"]')) continue;
        const el = e as HTMLElement;
        const role = e.getAttribute('role') ?? '';
        const native = /^(BUTTON|A|SUMMARY|INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
        let reachable = el.tabIndex >= 0 && (native || e.hasAttribute('tabindex'));
        if (!reachable && roving.includes(role)) {
          const group = e.closest(
            '[role="tablist"], [role="menu"], [role="radiogroup"], [role="listbox"], [role="tree"], [role="toolbar"]',
          );
          reachable =
            (!!group &&
              !!group.querySelector('[tabindex="0"], [aria-selected="true"], [aria-activedescendant]')) ||
            !!group?.hasAttribute('aria-activedescendant') ||
            !!e.closest('[cmdk-root]');
        }
        // A row of a list that moves by arrow keys (a tabindex=0 member in the same list) is reached by them.
        if (
          !reachable &&
          el.tabIndex < 0 &&
          e.parentElement?.closest('[tabindex="0"], [aria-activedescendant]')
        )
          reachable = true;
        // The rail's list of notebooks and threads is an arrow-key list by design (Rail.tsx, one row is the tab stop):
        // its rows are not judged one by one.
        if (!reachable && e.closest('[aria-label="Notebooks and threads list"]')) reachable = true;
        // A roving group: a peer in the same list, bar or panel (same tag, first class and first word of its name) is
        // tabbable and the others take the arrow keys.
        if (!reachable && el.tabIndex < 0 && e.className) {
          const word = (n: Element) =>
            (n.getAttribute('aria-label') ?? n.textContent ?? '').trim().split(/\s+/)[0];
          const group =
            e.closest('nav, aside') ?? e.closest('[role="toolbar"], [role="tablist"], ul') ?? root;
          reachable = Array.from(group.querySelectorAll(`${e.tagName.toLowerCase()}[tabindex="0"]`)).some(
            (o) =>
              o !== e &&
              String(o.className).split(' ')[0] === String(e.className).split(' ')[0] &&
              word(o) === word(e),
          );
        }
        // A row of a list with one tab stop (the agents board, the runs list): the arrow keys move between its rows.
        if (!reachable && el.tabIndex < 0) {
          const list = e.closest('ul, ol, [role="list"], [role="listbox"], [role="tree"], [role="grid"]');
          if (list && list.querySelector(`${e.tagName.toLowerCase()}[tabindex="0"]`)) reachable = true;
        }
        // A control with a keyboard twin elsewhere (a hidden-until-hover row action) is reached through the row.
        if (
          !reachable &&
          el.closest('[data-kbd-twin], [role="row"][tabindex], li[tabindex], [role="option"]')
        )
          reachable = true;
        if (!reachable) {
          const label =
            e.getAttribute('aria-label') ??
            e.getAttribute('title') ??
            (e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
          out.push(`${e.tagName.toLowerCase()}${role ? `[${role}]` : ''} "${label}"`);
        }
      }
      return out;
    },
    { scope, controls: CONTROLS },
  );
}

/** A screen with no way out: no link or button that leaves it, and no rail. */
export async function noExit(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const out = document.querySelector(
      'nav a[href], [role="navigation"] a[href], a[href="/"], [aria-label*="back" i], [aria-label*="close" i], [aria-label*="home" i], button[title*="back" i]',
    );
    if (out) return false;
    // A wizard leaves by a button that says so.
    return !Array.from(document.querySelectorAll('button, a[href]')).some((b) =>
      /^(skip|back|cancel|close|done|finish|exit|home|go back)\b/i.test((b.textContent ?? '').trim()),
    );
  });
}

export interface SweepOptions {
  screen: string;
  url: string;
  scope: string;
  budgetMs?: number;
  /** Brings the screen back to the state the scope needs (a menu open, a pane floated) when a press has left it. */
  prepare?: () => Promise<void>;
  /** Check that Escape and a click outside close what a control opens and give focus back to it (default on). */
  closes?: boolean;
}

const stateOf = (page: Page) =>
  page.evaluate((overlay) => {
    const a = document.activeElement;
    return {
      overlays: Array.from(document.querySelectorAll(overlay)).filter(
        (e) =>
          e.getAttribute('role') !== 'tooltip' &&
          !e.querySelector('[role=tooltip]') &&
          !(e.hasAttribute('data-radix-popper-content-wrapper') && e.childElementCount === 0),
      ).length,
      onTarget: !!a && a.getAttribute('data-sweep') === 'target',
      focus:
        a && a !== document.body
          ? `${a.tagName.toLowerCase()} "${(a.getAttribute('aria-label') ?? a.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`
          : 'nothing (the page)',
    };
  }, OVERLAY);

/** A place in the page that is not a control and not inside what is open: a person's click "outside". */
const outsidePoint = (page: Page) =>
  page.evaluate(
    ({ overlay, controls }) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      for (const [fx, fy] of [
        [0.5, 0.97],
        [0.02, 0.5],
        [0.98, 0.5],
        [0.5, 0.03],
        [0.5, 0.5],
        [0.3, 0.9],
        [0.7, 0.9],
      ] as const) {
        const x = Math.round(w * fx);
        const y = Math.round(h * fy);
        const e = document.elementFromPoint(x, y);
        if (e && !e.closest(`${overlay}, ${controls}, input, textarea, [data-sweep="target"]`))
          return { x, y };
      }
      return { x: 3, y: Math.round(h / 2) };
    },
    { overlay: OVERLAY, controls: CONTROLS },
  );

/**
 * PX2's promise: Escape and a click outside each close what a control opened, and give focus back to the control.
 * Run right after a press that opened something (the control is marked as the target).
 */
export async function verifyCloses(
  page: Page,
  l: Listener,
  o: SweepOptions,
  c: Control,
  faults: Fault[],
  /** False when the control was pressed by script (hover-only): its focus may rightly have nowhere visible to go. */
  checkFocus = true,
) {
  const fault = (how: string, detail: string) =>
    faults.push({ screen: o.screen, control: `${c.label} (${how})`, kind: 'focus', detail });
  for (const how of ['Escape', 'a click outside'] as const) {
    const open = (await stateOf(page).catch(() => null))?.overlays ?? 0;
    if (open === 0) {
      // Reopen it for the second way.
      const el = await find(page, o.scope, c);
      if (!el || (await press(page, l, el)).verdict !== 'alive') return;
    }
    const before = await stateOf(page).catch(() => null);
    if (!before) return;
    let at = { x: 0, y: 0 };
    if (how === 'Escape') await page.keyboard.press('Escape');
    else {
      at = await outsidePoint(page);
      await page.mouse.click(at.x, at.y);
    }
    await page.waitForTimeout(450);
    const after = await stateOf(page).catch(() => null);
    if (!after) return;
    // PX2 (menusClose.test.tsx): Escape sends focus back to the control. A click outside moves focus to where the
    // person clicked, as in every browser, so there focus may sit on the control, on the page, or in what was clicked.
    const followsClick =
      how === 'Escape'
        ? false
        : await page
            .evaluate(({ x, y }) => {
              const a = document.activeElement;
              const hit = document.elementFromPoint(x, y);
              return !a || a === document.body || !!hit?.contains(a) || !!a.contains(hit);
            }, at)
            .catch(() => true);
    if (after.overlays >= before.overlays) fault(how, `${how} did not close it`);
    else if (checkFocus && !after.onTarget && !followsClick)
      fault(how, `${how} closed it, but focus did not return to the control (it is on ${after.focus})`);
  }
}

/** Press every control of a screen, and the items of what they open. Dead presses are appended to `faults`. */
export async function sweepScreen(
  page: Page,
  l: Listener,
  o: SweepOptions,
  faults: Fault[],
): Promise<{ pressed: number; unpressable: string[]; total: number }> {
  l.screen.value = o.screen;
  const t0 = Date.now();
  const budget = o.budgetMs ?? 150_000;
  let pressed = 0;
  let blocked = 0;
  let hung = 0;
  const unpressable: string[] = [];
  const dead = (control: string, detail = 'a press changed nothing within one second', ctl?: Control) =>
    faults.push({ screen: o.screen, control, kind: 'dead', detail, ...(ctl ? { ctl } : {}) });
  const list = await controlsIn(page, o.scope);
  /** Find a control; when its place is gone (a press closed it), bring the state back first. */
  const locate = async (c: Control) => {
    let el = await find(page, o.scope, c);
    if (!el && o.prepare) {
      await o.prepare().catch(() => undefined);
      el = await find(page, o.scope, c);
    }
    return el;
  };
  for (const c of list) {
    if (Date.now() - t0 > budget) break;
    await reset(page, o.url);
    const el = await locate(c);
    progress.last = `${o.screen} :: ${c.label}`;
    if (process.env.SWEEP_TRACE) console.log(`  press ${progress.last}`);
    if (!el) continue;
    const r = await press(page, l, el);
    if (r.verdict === 'unpressable' && ++blocked % 3 === 0) {
      // Something an earlier press left open (a panel, the guide) may be in the way: start from a fresh load.
      await page.goto(o.url).catch(() => {});
      await page.waitForTimeout(900);
    }
    if (r.verdict === 'skipped') continue;
    if (r.verdict === 'hung') {
      faults.push({
        screen: o.screen,
        control: c.label,
        kind: 'page-error',
        detail: 'the page stopped answering for 6 seconds after this press',
      });
      hung++;
      await page.goto(o.url, { timeout: 15_000 }).catch(() => undefined);
      await page.waitForTimeout(900);
      if (hung >= 2) break;
      continue;
    }
    if (r.verdict === 'unpressable') {
      unpressable.push(c.label);
      continue;
    }
    pressed++;
    if (r.verdict === 'dead') {
      dead(c.label, undefined, c);
      continue;
    }
    if (!r.opened) continue;
    // A press that took the person to another screen opened a screen, not a menu: nothing to close.
    const stayed =
      (await page.evaluate(() => location.pathname + location.search).catch(() => '')) ===
      o.url.replace(/^https?:\/\/[^/]+/, '').replace(/#.*$/, '');
    if (o.closes !== false && stayed)
      await verifyCloses(page, l, o, c, faults, !r.scripted).catch(() => undefined);
    // Something opened: press what is in it, one level down.
    const inner = await controlsIn(page, OVERLAY, 40);
    const dialog = (await page.locator('[role="dialog"], [role="alertdialog"]').count()) > 0;
    for (const i of inner) {
      if (Date.now() - t0 > budget) break;
      if (dialog && CONFIRMS.test(i.label.replace(/^[^"]*"/, ''))) continue;
      await reset(page, o.url);
      const again = await locate(c);
      if (!again) break;
      if ((await press(page, l, again)).verdict !== 'alive') break;
      const item = await find(page, OVERLAY, i);
      if (!item) continue;
      const ir = await press(page, l, item);
      if (ir.verdict === 'unpressable') unpressable.push(`${c.label} > ${i.label}`);
      else if (ir.verdict === 'dead') dead(`${c.label} > ${i.label}`);
      else if (ir.verdict === 'alive') pressed++;
    }
  }
  await reset(page, o.url);
  return { pressed, unpressable, total: list.length };
}

/**
 * A second look at the dead presses of a screen, from a fresh load: a control that only seemed dead because of what an
 * earlier press left open (the guide, a panel already showing) is alive here and is dropped from the list.
 */
export async function recheckDead(page: Page, l: Listener, o: SweepOptions, faults: Fault[]) {
  for (const f of [...faults]) {
    if (f.screen !== o.screen || f.kind !== 'dead' || !f.ctl) continue;
    await page.goto(o.url).catch(() => {});
    await page.waitForTimeout(1200);
    let el = await find(page, o.scope, f.ctl);
    if (!el && o.prepare) {
      await o.prepare().catch(() => undefined);
      el = await find(page, o.scope, f.ctl);
    }
    if (!el) continue;
    const r = await press(page, l, el);
    if (r.verdict === 'alive') faults.splice(faults.indexOf(f), 1);
    else f.detail = 'a press changed nothing within one second, also from a fresh load';
    await reset(page, o.url);
  }
}
