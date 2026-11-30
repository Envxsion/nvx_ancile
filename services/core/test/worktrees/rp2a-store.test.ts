/**
 * RP2a: the small real things under the service. The records survive a restart (a new service over the same
 * folder finds the run's folder again), the lookup by run does not depend on every file being read, and the
 * port check the wiring uses says "busy" for a port something is listening on.
 */
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { portFree } from '../../src/wiring/rp2a';
import { WorktreeService } from '../../src/worktrees/service';
import { type Fixture, fixture } from './helpers';

let fx: Fixture;
afterEach(() => fx.cleanup());

describe('records and ports', { timeout: 60_000 }, () => {
  it("a new service over the same data folder finds a run's folder again (a restart)", async () => {
    fx = await fixture();
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const req = (runId: string) => ({
      runId,
      engine: 'builtin',
      model: null,
      projectDir: fx.work,
      slug: 'x',
    });
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    const after = new WorktreeService({
      dataDir: fx.data,
      runState: async (id) => fx.runs.get(id) ?? 'unknown',
      gate: async () => ({ outcome: 'allow' }),
      graceMs: 0,
    });
    expect(await after.folderOfRun('run_bravo2')).toBe(b.folder);
    // Asking again for the same run (a resumed run) gives the same folder, not a second worktree.
    expect((await after.acquire(req('run_bravo2'))).folder).toBe(b.folder);
    expect((await after.list({ run: 'run_bravo2' }))[0]?.id).toBe(b.worktree_id);
  });

  it('a run with no worktree has none, and an unknown id is not found', async () => {
    fx = await fixture();
    expect(await fx.service.folderOfRun('run_nothing')).toBeNull();
    expect(await fx.service.list({ run: 'run_nothing' })).toEqual([]);
    await expect(fx.service.card('wt_unknown00')).rejects.toMatchObject({ code: 'worktree.not_found' });
  });

  it('portFree says yes for a free port and no for one something is listening on', async () => {
    fx = await fixture();
    const srv = net.createServer();
    const port = await new Promise<number>((resolve) =>
      srv.listen(0, '127.0.0.1', () => resolve((srv.address() as net.AddressInfo).port)),
    );
    expect(await portFree(port)).toBe(false);
    await new Promise((r) => srv.close(r));
    expect(await portFree(port)).toBe(true);
  });
});
