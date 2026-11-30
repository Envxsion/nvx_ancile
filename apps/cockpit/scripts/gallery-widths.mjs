/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery layout rules at chosen window widths
 *  Ref      |  Clarity pass (25 Nov) · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Run the gallery's layout rules (tests/gallery/inpage/
 *           |  rules.mjs, the one definition) on named story states
 *           |  at the window widths a screen is judged at (1280, 1920,
 *           |  2560 and 768 by default), in both worlds, without the
 *           |  full gallery run. For a quick look at one screen while
 *           |  it is being built.
 *  How      |    node scripts/gallery-widths.mjs [--port=8621]
 *           |      [--widths=1280,1920,2560,768]
 *           |      [--only=settings.screen:empty,palette.keystone:rest]
 *           |  With the gallery served (pnpm gallery, or the built
 *           |  dist-gallery served on any free port that is not a
 *           |  stack's). It shows each state in a stage that fills the
 *           |  window, runs its play steps, runs the static rules and
 *           |  prints every fault. Exits 1 when it finds one.
 *  Note     |  Fixtures only, like the gallery: it never reaches a
 *           |  Core. It refuses the stacks' ports.
 * ------------------------------------------------------------------
 */

import { chromium } from '@playwright/test';
import { rules } from '../../../tests/gallery/inpage/rules.mjs';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const PORT = Number(arg('port', '8621'));
if ([7700, 7701, 7800, 7801, 7901].includes(PORT))
  throw new Error(`Port ${PORT} is a stack's: the gallery never uses it.`);
const WIDTHS = arg('widths', '1280,1920,2560,768').split(',').map(Number);
const HEIGHT = Number(arg('height', '1080'));
const DEFAULT_ONLY = [
  'settings.screen:empty',
  'settings.screen:lookClarity',
  'settings.screen:models',
  'settings.screen:modelsPower',
  'palette.keystone:rest',
  'palette.keystone:typing',
  'palette.keystone:partial',
  'palette.keystone:slowPlaces',
  'palette.keystone:scopeChip',
  'palette.keystone:filtersOpen',
  'palette.keystone:tallAnswer',
  'palette.keystone:answerCitations',
];
const ONLY = arg('only', DEFAULT_ONLY.join(',')).split(',');
const WORLDS = ['night', 'day'];

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: WIDTHS[0] ?? 1280, height: HEIGHT },
  bypassCSP: true,
});
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${PORT}/testbed/gallery.html?bare=1`, { waitUntil: 'load' });
await page.waitForFunction(() => document.documentElement.hasAttribute('data-gallery-ready'), null, {
  timeout: 120000,
});
const list = await page.evaluate(() => window.__gallery.list());

let total = 0;
for (const spec of ONLY) {
  const [id, state] = spec.split(':');
  const info = list.find((s) => s.id === id)?.states.find((s) => s.name === state);
  if (!info || info.na) {
    console.log(`skip ${spec}: no such drawn state`);
    continue;
  }
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: HEIGHT });
    for (const world of WORLDS) {
      await page.evaluate((r) => window.__gallery.show(r), {
        id,
        state,
        data: 'normal',
        world,
        cells: [{ kind: 'stage', at: 'tl', fill: true }],
      });
      for (const s of info.play ?? []) {
        try {
          if (s.do === 'wait') await page.waitForTimeout(s.ms);
          else if (s.do === 'press')
            await (s.target ? page.locator(s.target).first().press(s.key) : page.keyboard.press(s.key));
          else if (s.do === 'type') {
            await page.locator(s.target).first().click();
            await page.keyboard.type(s.text);
          } else if (s.do === 'hover') await page.locator(s.target).first().hover();
          else if (s.do === 'focus') await page.locator(s.target).first().focus();
          else if (s.do === 'click') await page.locator(s.target).first().click();
        } catch (e) {
          console.log(`  play step ${JSON.stringify(s)} did not run: ${String(e.message).split('\n')[0]}`);
        }
      }
      await page.evaluate(() => window.__gallery.settle());
      const res = await page.evaluate(rules, {
        op: 'static',
        cellSelector: '[data-cell="stage-tl"]',
        cell: 'stage-tl',
        pointer: 'fine',
        data: 'normal',
        textSize: true,
        dx5: true,
      });
      for (const f of res.faults) {
        total++;
        console.log(`${id}.${state} ${width}px ${world}: [${f.rule}] ${f.label}: ${f.message}`);
      }
      if (!res.faults.length) console.log(`ok   ${id}.${state} ${width}px ${world}`);
    }
  }
}
await browser.close();
console.log(total ? `\n${total} fault(s)` : '\nNo faults.');
process.exit(total ? 1 : 0);
