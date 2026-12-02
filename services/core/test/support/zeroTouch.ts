/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: the harness the zero-touch tests share
 *  Ref      |  plan row AZ1 · test/autonomy/zero-touch*.test.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The real gate with scripted reviewers, so a test can say
 *           |  how sure each model is and how often it was asked, and
 *           |  the request builders the tests make their calls with.
 *  How      |  `build` makes a gate in a preset with the models, Undo
 *           |  and the person's words a test gives it; `rev` is a
 *           |  reviewer that answers the same each time and counts.
 * ------------------------------------------------------------------
 */
import { AutoReview, MemoryPlanStore, type Reviewer } from '../../src/permissions/auto';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import type { FixedCheck } from '../../src/permissions/fixed';
import { createGate, type GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { resolveScope } from '../../src/scopes';

export type Scripted = Reviewer & { calls: number; seen: unknown[] };

/** A reviewer that answers the same every time and counts how often it was asked. */
export const rev = (
  p_fits: number,
  p_injection = 0,
  id: Reviewer['id'] = 'fake',
  local = true,
): Scripted => ({
  id,
  local,
  calls: 0,
  seen: [],
  async available() {
    return true;
  },
  async review(input) {
    this.calls++;
    this.seen.push(input);
    return { p_fits, p_injection, cost_usd: 0 };
  },
});
export const SURE = 0.97;
export const UNSURE = 0.7;
export const NO = 0.2;
/** A model that is set up but fails every time. */
export const broken = (id: Reviewer['id'] = 'utility_model'): Scripted => ({
  ...rev(0),
  id,
  local: false,
  async review() {
    this.calls++;
    throw new Error('down');
  },
});
/** Two sure models: the decision model and a stronger one. */
export const twoKeys = () => ({ small: rev(SURE), larger: [rev(SURE, 0, 'utility_model')] });

export function build(
  o: {
    small?: Reviewer;
    larger?: Reviewer[];
    preset?: 'auto' | 'balanced' | 'careful';
    /** What Undo says: can it hold the file, and can a checkpoint be taken. Absent: no Undo at all. */
    undo?: { holds?: boolean; checkpoint?: boolean };
    /** What the person wrote in this run (trust `person`). */
    own?: string[];
    fixed?: FixedCheck;
  } = {},
) {
  const preset = o.preset ?? 'auto';
  const store = new MemoryPermissionStore();
  const checkpoints: unknown[] = [];
  const gate = createGate({
    policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax(preset)),
    store,
    workspaceRoot: '/workspace',
    scopes: {
      effective: async (ref) =>
        resolveScope({
          notebookId: ref.notebookId ?? null,
          threadId: ref.threadId ?? null,
          private: ref.notebookId === 'nbk_private',
          notebook: null,
          thread: null,
        }),
    },
    auto: {
      review: new AutoReview({
        reviewers: o.small ? [o.small] : [],
        larger: o.larger ?? [],
        plans: new MemoryPlanStore(),
        ...(o.own && {
          runContext: async () => ({
            goal: null,
            decisions: [],
            inputs: [],
            leftOut: 0,
            ownWords: o.own as string[],
          }),
        }),
      }),
      enabled: () => preset === 'auto',
    },
    ...(o.fixed && { fixed: o.fixed }),
    ...(o.undo && {
      undo: {
        holds: async () => o.undo?.holds === true,
        checkpoint: async (c) => {
          checkpoints.push(c);
          return o.undo?.checkpoint === true;
        },
      },
    }),
  });
  return { gate, store, checkpoints };
}

let n = 0;
export const base = (over: Partial<GateRequest> = {}): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'shell.exec',
  resource: 'shell:ls',
  toolTier: 'gated',
  destructive: false,
  scope: { threadId: 'thr_z', notebookId: null, workspaceId: 'w' },
  runId: `run_z${++n}`,
  traceId: 't',
  ...over,
});
export const sh = (command: string, over: Partial<GateRequest> = {}) =>
  base({ action: 'shell.exec', resource: `shell:${command}`, tool: 'Bash', args: { command }, ...over });
export const write = (path: string, content = 'x', over: Partial<GateRequest> = {}) =>
  base({ action: 'fs.write', resource: `fs:${path}`, tool: 'fs_write', args: { path, content }, ...over });
export const read = (path: string, over: Partial<GateRequest> = {}) =>
  base({
    action: 'fs.read',
    resource: `fs:${path}`,
    tool: 'fs_read',
    toolTier: 'auto',
    args: { path },
    ...over,
  });
export const email = (over: Partial<GateRequest> = {}) =>
  base({
    action: 'email.send',
    resource: 'email:to/pat@example.com',
    tool: 'email',
    toolTier: 'critical',
    args: { to: 'pat@example.com', body: 'The report is attached.' },
    ...over,
  });
export const del = (path = '/workspace/notes/old.md', over: Partial<GateRequest> = {}) =>
  base({
    action: 'fs.delete',
    resource: `fs:${path}`,
    tool: 'fs_delete',
    toolTier: 'critical',
    destructive: true,
    args: { path },
    ...over,
  });
export const page = (url: string, over: Partial<GateRequest> = {}) =>
  base({ action: 'web.fetch', resource: `http:${url}`, tool: 'WebFetch', args: { url }, ...over });
export const policyOf = (d: { outcome: string }) => (d as { policyId?: string }).policyId;
