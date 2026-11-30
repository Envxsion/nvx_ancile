/**
 * ------------------------------------------------------------------
 *  Title    |  Pro's own Beam on Core's real seam (B2)
 *  Ref      |  DESIGN.md §9 · pro/core/beam · services/core/src/pro/answers.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run Pro's real BeamService (not a replay of its calls)
 *           |  over Core's real answers seam and check the fused
 *           |  answer carries its members: the one test that fails if
 *           |  Pro's orchestrator and the seam stop agreeing.
 *  How      |  Skipped when pro/ is absent (the free build, and every
 *           |  worktree), so it runs where Pro is mounted. Pro's
 *           |  table is replaced by two queries over a map; nothing
 *           |  else of Pro is faked, and nothing touches a network.
 * ------------------------------------------------------------------
 */
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { proai } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeModel } from '../../src/gateway/fake';
import { proAnswers } from '../../src/pro/answers';
import { type Harness, harness, WORKSPACE_ID } from '../support/harness';

// PRO_BEAM_FILE points at another checkout's pro/core/beam/index.ts (a worktree has no pro/).
const proBeam =
  process.env.PRO_BEAM_FILE ?? fileURLToPath(new URL('../../../../pro/core/beam/index.ts', import.meta.url));

interface BeamLike {
  start(req: Record<string, unknown>): Promise<proai.Beam>;
  get(id: string): Promise<proai.Beam | null>;
}

let h: Harness;
afterEach(async () => h?.close());

describe.skipIf(!existsSync(proBeam))("Pro's Beam, over the real seam", () => {
  it('asks two models, fuses, and the fused answer carries its members in the order asked', async () => {
    const { BeamService } = (await import(/* @vite-ignore */ pathToFileURL(proBeam).href)) as {
      BeamService: new (ctx: unknown) => BeamLike;
    };
    h = await harness({
      models: [
        fakeModel('good', 'say:Paris.'),
        fakeModel('tooly', 'script'),
        fakeModel('fuser', 'say:Paris, said both.'),
      ],
    });
    const answers = proAnswers({
      workspaceId: WORKSPACE_ID,
      repo: h.repo,
      runs: h.runs,
      worker: h.worker,
      registry: h.registry,
      gateway: h.flows.deps.gateway,
      flows: h.flows,
      flowStore: h.flowStore,
      notebooks: { list: async () => [] },
      pollMs: 10,
    });
    // Pro's table, as the two queries Beam makes of it here.
    const rows = new Map<string, Record<string, unknown>>();
    const db = {
      async query(sql: string, p: unknown[] = []) {
        if (/insert into pro\.beams/.test(sql)) {
          const [id, thread_id, user_message_id, set, candidates, fuse, status, created_at] = p as string[];
          rows.set(id as string, {
            id,
            thread_id,
            user_message_id,
            set,
            candidates,
            fuse,
            status,
            created_at,
          });
          return [];
        }
        if (/from pro\.beams where id/.test(sql)) {
          const r = rows.get(p[0] as string);
          return r ? [r] : [];
        }
        throw new Error(`Beam asked for something this test does not answer: ${sql}`);
      },
    };
    const svc = new BeamService({
      host: { log: { warn: () => undefined }, AncileError: Error },
      svc: { answers, db },
      memberSeats: () => 1,
    });

    const t = await h.newThread();
    // The question calls a tool, so the second model's answer has one step in it.
    const asked = await h.send(t, '/tool fs_read {"path":"notes.md"}');
    await h.settle(asked.run_id);
    const beam = await svc.start({
      set: {
        members: [
          { kind: 'model', model: 'fake/good' },
          { kind: 'model', model: 'fake/tooly' },
        ],
        fuser: 'fake/fuser',
      },
      text: 'unused: the question is already in the thread',
      threadId: t,
      notebookId: null,
      parentId: undefined,
      questionId: asked.user_message_id,
      fuse: true,
    });
    let b: proai.Beam | null = beam;
    for (let i = 0; i < 400 && b?.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 20));
      b = await svc.get(beam.id);
    }
    expect(b?.status).toBe('done');
    expect(b?.fuse.status).toBe('done');

    const fused = await answers.threads.message(b?.fuse.assistant_message_id as string);
    const prov = fused?.provenance.beam as proai.BeamProvenance;
    expect(prov.role).toBe('fused');
    expect(prov.members?.map((m) => m.message_id)).toEqual(b?.candidates.map((c) => c.assistant_message_id));
    expect(prov.members?.[0]).toMatchObject({ outcome: 'done', model_id: 'fake/good', tool_calls: 0 });
    expect(prov.members?.[1]).toMatchObject({ outcome: 'done', model_id: 'fake/tooly', tool_calls: 1 });
    // What the dialog keeps and what the thread keeps tell the same story.
    expect(b?.candidates.map((c) => c.status)).toEqual(['done', 'done']);
  });
});
