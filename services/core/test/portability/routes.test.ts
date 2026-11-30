/**
 * EX1 routes: every write is the paired browser's alone, and the jobs answer in the shapes
 * the contract names (a started job, the listing, a refusal with a code and a hint).
 */
import { ExportListing, PortabilityJob } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { portabilityRoutes } from '../../src/portability/routes';
import { finished, WS, world } from './world';

describe('portability access', () => {
  it('needs the paired browser for every write', () => {
    for (const path of [
      '/portability/exports',
      '/portability/imports',
      '/portability/imports/check',
      '/portability/jobs/pjob_1/cancel',
    ])
      expect(accessFor('POST', `/api/v1${path}`)).toBe('session');
    expect(accessFor('GET', '/api/v1/portability/jobs')).toBe('any');
  });
});

describe('portability routes', () => {
  async function app() {
    const w = await world();
    await w.notebooks.create({ id: 'nb_a', workspace_id: WS, title: 'Notes' });
    const a = new Hono<AppEnv>();
    a.onError(errorHandler);
    a.route(
      '/',
      portabilityRoutes({
        portability: w.service,
        notebookExists: async (id) => !!(await w.notebooks.get(id)),
      }),
    );
    const post = (path: string, body: unknown) =>
      a.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    return { w, a, post };
  }

  it('starts an export, follows it and lists the folder', async () => {
    const { w, a, post } = await app();
    const res = await post('/portability/exports', { scope: { kind: 'workspace' } });
    expect(res.status).toBe(202);
    const started = PortabilityJob.parse(await res.json());
    expect(started.kind).toBe('export');
    const done = await finished(w.service, started.id);
    expect(done.status).toBe('done');
    const one = await a.request(`/portability/jobs/${started.id}`);
    expect(PortabilityJob.parse(await one.json()).status).toBe('done');
    const listing = ExportListing.parse(await (await a.request('/portability/exports')).json());
    expect(listing.items).toHaveLength(1);
    expect(listing.items[0]?.counts.notebooks).toBe(1);
  });

  it('answers a plain refusal for a folder that is not an export, an unknown notebook and an unknown job', async () => {
    const { w, a, post } = await app();
    const bad = await post('/portability/imports/check', { path: w.dir });
    expect(bad.status).toBe(422);
    const body = (await bad.json()) as { error: { code: string; title: string; hint: string } };
    expect(body.error).toMatchObject({ code: 'portability.not_an_export' });
    expect(body.error.hint.length).toBeGreaterThan(5);
    expect(
      (await post('/portability/exports', { scope: { kind: 'notebook', notebook_id: 'nb_gone' } })).status,
    ).toBe(404);
    expect((await a.request('/portability/jobs/pjob_none')).status).toBe(404);
    expect(
      (await post('/portability/exports', { scope: { kind: 'workspace' }, surprise: true })).status,
    ).toBe(400);
  });

  it('refuses a second job while one runs', async () => {
    const { a, post } = await app();
    const first = await post('/portability/exports', {});
    expect(first.status).toBe(202);
    const second = await post('/portability/exports', {});
    expect(second.status).toBe(409);
    expect(((await second.json()) as { error: { code: string } }).error.code).toBe('portability.busy');
    void a;
  });
});
