// biome-ignore-all lint/suspicious/noExplicitAny: the A2UI messages are read as plain JSON
/**
 * ------------------------------------------------------------------
 *  Title    |  XP7a item 1: GET /surfaces/:id/a2ui?catalog=basic
 *  Ref      |  roadmap XP7 · services/core/src/surfaces/routes.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The route a client (and the Cockpit's "Copy as A2UI")
 *           |  calls: our own catalogue stays the default, `basic`
 *           |  lowers the surface to A2UI's basic catalogue, anything
 *           |  else is refused in plain words. An answer already given
 *           |  is in the messages a late client reads.
 * ------------------------------------------------------------------
 */

import {
  A2UI_BASIC_CATALOG_ID,
  checkSurface,
  SURFACE_CATALOG,
  SURFACE_CATALOG_ID,
  type Surface,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import type { SurfaceService } from '../../src/surfaces/ask';
import { surfaceRoutes } from '../../src/surfaces/routes';

const make = (kind: 'choices' | 'form' | 'compare', over: Partial<Surface> = {}): Surface => {
  const r = checkSurface(SURFACE_CATALOG[kind].example, {
    actions: { has: () => true, destructive: () => false },
  });
  if (!r.ok) throw new Error('example should pass');
  return {
    id: 'sf_0123456789abcdef',
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: 'run_1',
    kind,
    spec: r.call.spec as never,
    catalog: 0,
    source: 'model',
    origin: null,
    private: false,
    tainted: false,
    status: 'shown',
    wait: false,
    deadline: null,
    behind_gate: false,
    answer: null,
    created_at: new Date().toISOString(),
    answered_at: null,
    ...over,
  };
};

const app = (s: Surface) => {
  const service = { read: async (id: string) => (id === s.id ? s : null) } as unknown as SurfaceService;
  const a = new Hono();
  a.route('/', surfaceRoutes({ service }));
  a.onError(errorHandler as never);
  return a;
};

describe('GET /surfaces/:id/a2ui', () => {
  it('writes our own catalogue by default, as before', async () => {
    const s = make('choices');
    const body = (await (await app(s).request(`/surfaces/${s.id}/a2ui`)).json()) as { messages: any[] };
    expect(body.messages[0].createSurface.catalogId).toBe(SURFACE_CATALOG_ID);
  });

  it('lowers to the basic catalogue with ?catalog=basic: a Card of Text, a ChoicePicker and a Button', async () => {
    const s = make('choices');
    const res = await app(s).request(`/surfaces/${s.id}/a2ui?catalog=basic`);
    expect(res.status).toBe(200);
    const { messages } = (await res.json()) as { messages: any[] };
    const c = messages[0].createSurface;
    expect(c.catalogId).toBe(A2UI_BASIC_CATALOG_ID);
    const kinds = c.components.map((x: any) => x.component);
    expect(kinds[0]).toBe('Card');
    expect(kinds).toEqual(expect.arrayContaining(['Text', 'ChoicePicker', 'Button']));
    // The messages carry no extra of ours that names a run, a notebook or the private flag.
    expect(JSON.stringify(messages)).not.toMatch(/run_1|thr_1|sh_nvx_ancile_(private|taint|origin)/);
  });

  it('a late client sees an answer already given', async () => {
    const s = make('choices', { status: 'answered', answer: { picked: 'fade' } });
    const { messages } = (await (await app(s).request(`/surfaces/${s.id}/a2ui?catalog=basic`)).json()) as {
      messages: any[];
    };
    expect(messages[1].updateDataModel).toMatchObject({ path: '/picked', value: ['fade'] });
  });

  it('lowers a form and a comparison too', async () => {
    for (const kind of ['form', 'compare'] as const) {
      const s = make(kind);
      const { messages } = (await (await app(s).request(`/surfaces/${s.id}/a2ui?catalog=basic`)).json()) as {
        messages: any[];
      };
      expect(messages[0].createSurface.components.length).toBeGreaterThan(2);
    }
  });

  it('refuses another catalogue in plain words, and an unknown surface is not found', async () => {
    const s = make('choices');
    const a = app(s);
    const bad = await a.request(`/surfaces/${s.id}/a2ui?catalog=vega`);
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain('surface.bad_catalog');
    expect((await a.request('/surfaces/sf_0000000000000000/a2ui?catalog=basic')).status).toBe(404);
  });
});
