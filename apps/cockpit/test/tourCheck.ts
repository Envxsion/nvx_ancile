/**
 * The tour check (H4, extended by H5a): everything a tour says about a screen is true of the screen.
 * Not a test file: test/tours.test.ts runs it over every real tour, test/tourCheck.test.ts over tours that are
 * wrong in each way, to prove it can fail.
 *
 * How it reads a screen: a route's screen is every source file reachable from the route's component by
 * relative imports (the lazy ones included), plus the frame around every screen (AppShell). A target is
 * drawn when a component of that screen sets `data-tour` to it, or passes it on (`tour="x"` on a settings
 * Block, `tour: 'x'` in an Aperture Tabs entry). A mention in a comment, a story or a test is not drawing.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { entryById, resolveAddress } from '@nvx/contracts/settings-registry';
import { paramOf, placeOf, routeMatches } from '../src/help/tourPlace';
import type { Tour } from '../src/help/tourTypes';

const SRC = resolve(__dirname, '../src');
const DRAWER_TABS = ['sources', 'notes', 'tree', 'evidence', 'task', 'repo', 'branches'];

const files = new Map<string, string>();
const read = (f: string) => {
  const known = files.get(f);
  if (known !== undefined) return known;
  const text = readFileSync(f, 'utf8');
  files.set(f, text);
  return text;
};

/** Source without its comments: a block comment, or a line comment that starts a line or follows a space. */
export function stripComments(text: string): string {
  return text.replace(/(^|[\s{(])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|\s)\/\/[^\n]*/g, '$1');
}
const code = new Map<string, string>();
const codeOf = (f: string) => {
  const known = code.get(f);
  if (known !== undefined) return known;
  const text = stripComments(read(f));
  code.set(f, text);
  return text;
};

function resolveImport(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const f of [base, `${base}.tsx`, `${base}.ts`, join(base, 'index.ts'), join(base, 'index.tsx')])
    if (existsSync(f) && /\.tsx?$/.test(f)) return f;
  return null;
}

/** Every source file reachable from `entry` by relative imports, stopping at `stop`. */
const closures = new Map<string, Set<string>>();
export function closure(entry: string, stop: Set<string> = new Set()): Set<string> {
  const cached = stop.size ? undefined : closures.get(entry);
  if (cached) return cached;
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const f = queue.pop() as string;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of read(f).matchAll(/(?:from\s+|import\s*\(\s*)'(\.{1,2}\/[^']+)'/g)) {
      const next = resolveImport(f, m[1] as string);
      if (next && !seen.has(next) && !stop.has(next)) queue.push(next);
    }
  }
  if (!stop.size) closures.set(entry, seen);
  return seen;
}

/** Routes in router.tsx: full path → the file that draws it. */
function routes(): Map<string, string> {
  const file = join(SRC, 'router.tsx');
  const text = read(file);
  const imports = new Map<string, string>();
  for (const m of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*'(\.[^']+)'/g))
    for (const name of (m[1] as string).split(',').map((n) => n.trim()))
      if (name) imports.set(name, resolveImport(file, m[2] as string) ?? '');
  const byVar = new Map<string, { path: string; parent: string; file: string | null }>();
  for (const m of text.matchAll(/const (\w+) = createRoute\(\{([\s\S]*?)\n?\}\);/g)) {
    const body = m[2] as string;
    const path = /path: '([^']*)'/.exec(body)?.[1] ?? '';
    const parent = /getParentRoute: \(\) => (\w+)/.exec(body)?.[1] ?? 'rootRoute';
    const lazy = /lazyRouteComponent\(\(\) => import\('([^']+)'\)/.exec(body)?.[1];
    const comp = /component: (\w+)/.exec(body)?.[1];
    const f = lazy ? resolveImport(file, lazy) : comp ? (imports.get(comp) ?? null) : null;
    byVar.set(m[1] as string, { path, parent, file: f });
  }
  const full = (v: string): string => {
    const r = byVar.get(v);
    if (!r) return '';
    const head = r.parent === 'rootRoute' ? '' : full(r.parent);
    const joined = r.path.startsWith('/') ? `${head}${r.path}` : `${head}/${r.path}`;
    return joined.length > 1 ? joined.replace(/\/+$/, '') : joined;
  };
  const out = new Map<string, string>();
  for (const [v, r] of byVar) if (r.file) out.set(full(v), r.file);
  return out;
}

export const ROUTES = routes();
const routeFiles = new Set(ROUTES.values());
/**
 * What a route's screen draws: its component and what that imports, without walking into another route's
 * own component (a shared helper that happens to import another screen does not make it part of this one).
 */
const screens = new Map<string, Set<string>>();
export function screenOf(route: string): Set<string> | null {
  const file = ROUTES.get(route);
  if (!file) return null;
  const known = screens.get(file);
  if (known) return known;
  const others = new Set([...routeFiles].filter((f) => f !== file));
  const set = closure(file, others);
  screens.set(file, set);
  return set;
}

/** What the frame around every screen draws. */
export const SHELL = closure(join(SRC, 'app/AppShell.tsx'), routeFiles);

/** Does this source draw the target: a `data-tour`, a `tour` passed on to one, or a Tabs entry's `tour`. */
export function drawsIn(text: string, target: string): boolean {
  const re = new RegExp(
    `(?:(?:data-tour|\\btour)=(?:"${target}"|\\{[^}]*'${target}')|\\btour:[^,}\\n]*'${target}')`,
  );
  return re.test(stripComments(text));
}
export const draws = (fs: Iterable<string>, target: string): boolean => {
  const re = new RegExp(
    `(?:(?:data-tour|\\btour)=(?:"${target}"|\\{[^}]*'${target}')|\\btour:[^,}\\n]*'${target}')`,
  );
  for (const f of fs) if (re.test(codeOf(f))) return true;
  return false;
};

export interface Issue {
  /** Which step, counting from 1; 0 is the tour's start. */
  step: number;
  what: string;
}

/** Screens a tour goes to: real routes, filled by something, at a row that is a row. */
export function routeIssues(tour: Tour): Issue[] {
  const out: Issue[] = [];
  tour.steps.forEach((s, i) => {
    const place = placeOf(tour, i);
    if (s.tab && !DRAWER_TABS.includes(s.tab))
      out.push({ step: i + 1, what: `the drawer has no tab "${s.tab}"` });
    if (!place) return;
    if (!ROUTES.has(place.route)) {
      out.push({ step: i + 1, what: `${place.route} is not a route` });
      return;
    }
    // A parameter is filled by picking something (needs) or by a fixed address (exact), and only then.
    if (!!paramOf(place.route) !== !!(place.needs ?? place.exact))
      out.push({
        step: i + 1,
        what: `${place.route}: a parameter needs something to fill it, and only a parameter does`,
      });
    if (place.exact && !routeMatches(place.route, place.exact))
      out.push({ step: i + 1, what: `${place.exact} is not on ${place.route}` });
    if (place.hash) {
      const group = (place.exact ?? '').split('/')[2] ?? '';
      if (!resolveAddress(group, place.hash)?.entry)
        out.push({ step: i + 1, what: `#${place.hash} is not a row of ${group}` });
    }
  });
  return out;
}

/** Targets: each is drawn by the screen its step is on (or the frame), or is a row of the group it is on. */
export function targetIssues(tour: Tour): Issue[] {
  const out: Issue[] = [];
  tour.steps.forEach((s, i) => {
    for (const target of [s.target, ...(s.also ?? [])]) {
      if (!target) continue;
      const place = placeOf(tour, i);
      if (target.startsWith('setting:')) {
        const entry = entryById(target.slice('setting:'.length));
        if (!entry) out.push({ step: i + 1, what: `${target} is not a row of Settings` });
        else if (place?.exact !== `/settings/${entry.group}`)
          out.push({
            step: i + 1,
            what: `${target} is in ${entry.group}, and the step is on ${place?.exact ?? place?.route ?? 'no screen'}`,
          });
        continue;
      }
      const screen = place ? screenOf(place.route) : null;
      const fs = screen ? new Set([...screen, ...SHELL]) : SHELL;
      if (!draws(fs, target))
        out.push({
          step: i + 1,
          what: `[data-tour="${target}"] is not drawn by ${place?.route ?? 'the frame around every screen'}`,
        });
    }
  });
  return out;
}
