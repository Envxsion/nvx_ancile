/**
 * ------------------------------------------------------------------
 *  Title    |  Red team: the route inventory
 *  Ref      |  docs/redteam.md · SC3.md §6 (RT-07) · SC3 item 1 (GR9)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A new route that changes something must be decided on
 *           |  purpose: the paired browser's alone, or open to a script
 *           |  with the install key for a stated reason. Left undecided,
 *           |  it fails here, so a new settings route is never open by
 *           |  accident.
 *  How      |  Every route file under src/ is read for the routes it
 *           |  declares (post, put, patch, delete). accessFor() says what
 *           |  each needs. Whatever is not `session`, `key` or `open`
 *           |  must be in route-classes.ts. A route that is listed but no
 *           |  longer exists fails too, and so does a listed route that
 *           |  now needs the session (the list would be stale).
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import { ANY_ROUTES } from './route-classes';

const SRC = join(import.meta.dirname, '../../src');

function sources(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

const ROUTE = /\b\w+\.(post|put|patch|delete)\(\s*(['"`])(\/[^'"`]*)\2/g;

/** Every `METHOD /path` a route file under src/ declares, with the file. */
function declaredRoutes(root = SRC): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of sources(root)) {
    const text = readFileSync(file, 'utf8');
    if (!/\bHono\b/.test(text)) continue;
    for (const m of text.matchAll(ROUTE)) {
      const key = `${(m[1] as string).toUpperCase()} ${m[3]}`;
      if (!found.has(key)) found.set(key, file.slice(root.length + 1).replace(/\\/g, '/'));
    }
  }
  return found;
}

const accessOf = (key: string) => {
  const [method, path] = key.split(' ') as [string, string];
  return accessFor(method, path);
};

/** Routes that must never be listed as open to a script, whatever the reason given. */
const NEVER_ANY = [
  /^\/permissions/,
  /^\/approvals/,
  /^\/grants/,
  /^\/auto/,
  /^\/privacy/,
  /^\/license/,
  /^\/credentials/,
  /^\/mcp/,
  /^\/automations/,
  /^\/models/,
  /^\/tool-presets/,
  /\/scope$/,
  /^\/system\/restore/,
];

describe('RT-07: the route inventory', () => {
  const declared = declaredRoutes();
  const listed = new Map(ANY_ROUTES.map(([k, reason]) => [k, reason] as const));

  it('finds the routes (the scan itself works)', () => {
    expect(declared.size).toBeGreaterThan(200);
    expect(declared.has('PUT /permissions/preset')).toBe(true);
    expect(declared.has('PUT /permissions/safety-caps')).toBe(true);
  });

  it("every route that changes something is the browser session's alone, or listed with a reason", () => {
    const unclassified = [...declared]
      .filter(([key]) => accessOf(key) === 'any' && !listed.has(key))
      .map(([key, file]) => `${key}  (${file})`);
    expect(
      unclassified,
      'These routes change something and are open to a script with the install key, but nobody said so.\nIf they decide what agents may do, where data goes, what runs unattended, the licence, or delete in bulk, add the path to SESSION_WRITES in http/localAuth.ts.\nOtherwise list them in test/redteam/route-classes.ts with a reason.',
    ).toEqual([]);
  });

  it('nothing is listed that no longer exists, and nothing listed now needs the session', () => {
    const gone = [...listed.keys()].filter((k) => !declared.has(k));
    expect(gone, 'listed but no route declares them: remove from route-classes.ts').toEqual([]);
    const stale = [...listed.keys()].filter((k) => accessOf(k) !== 'any');
    expect(stale, 'listed as open but the guard now needs more: remove from route-classes.ts').toEqual([]);
  });

  it('no route that decides what an agent may do is listed as open', () => {
    const bad = [...listed.keys()].filter((k) => NEVER_ANY.some((re) => re.test(k.split(' ')[1] ?? '')));
    expect(bad).toEqual([]);
  });

  it('every route in the browser-only classes refuses a script with the key (the guard decides, by path)', () => {
    const sessionRoutes = [...declared.keys()].filter((k) => accessOf(k) === 'session');
    expect(sessionRoutes.length).toBeGreaterThan(80);
    for (const key of [
      'PUT /permissions/preset',
      'POST /approvals/:id',
      'POST /license/activate',
      'PUT /privacy/policy',
    ])
      expect(accessOf(key), key).toBe('session');
  });

  it('a new route that nobody classified would fail (proof with a made-up route)', () => {
    const fake = new Map([...declared, ['POST /widgets/self-destruct', 'throwaway']]);
    const unclassified = [...fake].filter(([key]) => accessOf(key) === 'any' && !listed.has(key));
    expect(unclassified.map(([k]) => k)).toEqual(['POST /widgets/self-destruct']);
  });
});
