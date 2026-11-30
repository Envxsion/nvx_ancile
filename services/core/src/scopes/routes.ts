/**
 * ------------------------------------------------------------------
 *  Title    |  /notebooks/:id/scope and /threads/:id/scope
 *  Ref      |  docs/scopes.md · docs/api.md (Scopes)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read and change what a notebook or a thread may use,
 *           |  and show the effective scope with the level behind
 *           |  each field.
 *  How      |  A notebook PATCH may set anything, except that a private
 *           |  notebook cannot switch cloud engines or data leaving the
 *           |  machine back on. A thread PATCH may only narrow its
 *           |  notebook: a widening field is refused (scope.widen)
 *           |  rather than silently clamped, so what you saw is what
 *           |  you get. /tool-presets lists the built-in presets and
 *           |  keeps your own; a level chooses one with `tool_preset`,
 *           |  which must exist when chosen (tool_preset.not_found). A
 *           |  preset in use cannot be deleted (tool_preset.in_use).
 *           |  When a change stops data leaving the machine (private,
 *           |  or data_leaves_machine off), what had already left is
 *           |  recorded (history.ts) and shown with the scope.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  BUILTIN_TOOL_PRESETS,
  CreateToolPresetRequest,
  PatchNotebookScopeRequest,
  PatchThreadScopeRequest,
  type ScopeField,
  type StoredScope,
  type ToolPreset,
  type ToolPresetList,
  UpdateToolPresetRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { ulid } from 'ulid';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import type { Labels } from '../safety/labels';
import type { SharedHistory } from './history';
import { allPresets, getEffectiveScope, listPresets } from './index';
import { privateConflicts, widenedFields } from './resolve';
import type { ScopeStore } from './store';

export interface ScopeRouteDeps {
  store: ScopeStore;
  /** A scope changed: drop anything cached from the old one. */
  onChange?: (ref: { notebookId?: string; threadId?: string; privacy?: boolean }) => void;
  /** What had left the machine before a level became private or local only. */
  history?: SharedHistory;
  /** A notebook just became private: take back what it shared (verdicts) and stop sharing. */
  onPrivate?: (notebookId: string) => Promise<void>;
  /** SC4: the notebook's label (Normal, Sensitive, Private); each change is recorded. Absent: no label shown. */
  labels?: Labels;
}

/** May data leave the machine under this effective scope? */
const leaves = (e: { private: boolean; scope: { data_leaves_machine: boolean } }) =>
  e.scope.data_leaves_machine && !e.private;

const FIELD_NAMES: Record<ScopeField, string> = {
  engines: 'engines',
  models_allow: 'allowed models',
  models_deny: 'blocked models',
  data_leaves_machine: 'data leaving this machine',
  sources: 'sources',
  context_links: 'context links',
  memory_read: 'reading memory',
  memory_write: 'writing memory',
  tools_allow: 'allowed tools',
  tools_deny: 'blocked tools',
  mcp_servers_allow: 'allowed MCP servers',
  mcp_servers_deny: 'blocked MCP servers',
  folders: 'folders',
  network: 'the network',
  tool_preset: 'the tool preset',
  local_hosts: 'local addresses',
};

const isBuiltin = (id: string) => BUILTIN_TOOL_PRESETS.some((p) => p.id === id);

export function presetNotFoundError(id: string): AncileError {
  return new AncileError({
    code: 'tool_preset.not_found',
    title: 'That tool preset does not exist',
    hint: 'It may have been deleted. Choose another preset, or none.',
    status: 422,
    errorClass: 'permanent',
    context: { fields: ['tool_preset'], id },
  });
}

export function presetBuiltinError(): AncileError {
  return new AncileError({
    code: 'tool_preset.builtin',
    title: 'Built-in tool presets cannot be changed',
    hint: 'Make your own preset instead, starting from the rules you want.',
    status: 409,
    errorClass: 'permanent',
  });
}

export function presetInUseError(uses: number): AncileError {
  return new AncileError({
    code: 'tool_preset.in_use',
    title: 'This tool preset is still in use',
    hint: `${uses} ${uses === 1 ? 'notebook or thread uses' : 'notebooks and threads use'} it. Choose another preset there first, then delete it.`,
    status: 409,
    errorClass: 'permanent',
    context: { uses },
  });
}

const names = (fields: ScopeField[]) => fields.map((f) => FIELD_NAMES[f]).join(', ');

export function widenError(fields: ScopeField[]): AncileError {
  return new AncileError({
    code: 'scope.widen',
    title: 'A thread can only narrow its notebook',
    hint: `This would allow more than the notebook does (${names(fields)}). Change the notebook's scope first, or choose less.`,
    status: 422,
    errorClass: 'permanent',
    context: { fields },
  });
}

export function privateError(fields: ScopeField[]): AncileError {
  return new AncileError({
    code: 'scope.private_conflict',
    title: 'A private notebook keeps everything on this machine',
    hint: `Turn off "Private" for this notebook first if it should use ${names(fields)}.`,
    status: 422,
    errorClass: 'permanent',
    context: { fields },
  });
}

export function scopeRoutes(deps: ScopeRouteDeps) {
  const r = new Hono<AppEnv>();
  const { store } = deps;

  const notebookOut = async (id: string): Promise<StoredScope> => {
    const [stored, priv, effective, shared, label] = await Promise.all([
      store.getPatch('notebook', id),
      store.isPrivate(id),
      getEffectiveScope(store, { notebookId: id }),
      deps.history?.list([{ level: 'notebook', refId: id }]),
      deps.labels?.notebook(id),
    ]);
    return {
      level: 'notebook',
      id,
      private: priv,
      patch: stored.patch,
      effective,
      updated_at: stored.updated_at,
      ...(shared && { shared_before_local: shared }),
      ...(label && { label }),
    };
  };

  const threadOut = async (id: string): Promise<StoredScope> => {
    const [stored, effective] = await Promise.all([
      store.getPatch('thread', id),
      getEffectiveScope(store, { threadId: id }),
    ]);
    const shared = await deps.history?.list([
      { level: 'thread', refId: id },
      ...(effective.notebook_id ? [{ level: 'notebook' as const, refId: effective.notebook_id }] : []),
    ]);
    return {
      level: 'thread',
      id,
      private: false,
      patch: stored.patch,
      effective,
      updated_at: stored.updated_at,
      ...(shared && { shared_before_local: shared }),
    };
  };

  const needNotebook = async (id: string) => {
    if (!(await store.notebookExists(id))) throw notFound('That notebook');
  };
  const needThread = async (id: string) => {
    const nb = await store.threadNotebook(id);
    if (nb === undefined) throw notFound('That thread');
    return nb;
  };
  /** A chosen preset must exist when it is chosen; one deleted later fails closed at resolve. */
  const needPreset = async (id: string | null | undefined) => {
    if (!id || isBuiltin(id)) return;
    if (!(await allPresets(store)).has(id)) throw presetNotFoundError(id);
  };
  const needOwnPreset = async (id: string): Promise<ToolPreset> => {
    if (isBuiltin(id)) throw presetBuiltinError();
    const p = (await store.listPresets()).find((x) => x.id === id);
    if (!p) throw notFound('That tool preset');
    return p;
  };

  r.get('/tool-presets', async (c) => {
    const out: ToolPresetList = { presets: await listPresets(store) };
    return c.json(out);
  });

  r.post('/tool-presets', async (c) => {
    const req = await body(c, CreateToolPresetRequest);
    const created = await store.putPreset({
      ...req,
      id: `tp_${ulid().toLowerCase()}`,
      builtin: false,
      updated_at: null,
    });
    deps.onChange?.({});
    return c.json(created, 201);
  });

  r.patch('/tool-presets/:id', async (c) => {
    const id = c.req.param('id');
    const patch = await body(c, UpdateToolPresetRequest);
    const cur = await needOwnPreset(id);
    const next = await store.putPreset({ ...cur, ...patch });
    deps.onChange?.({});
    return c.json(next);
  });

  r.delete('/tool-presets/:id', async (c) => {
    const id = c.req.param('id');
    await needOwnPreset(id);
    const uses = await store.presetUsage(id);
    if (uses > 0) throw presetInUseError(uses);
    await store.deletePreset(id);
    deps.onChange?.({});
    return c.body(null, 204);
  });

  r.get('/notebooks/:id/scope', async (c) => {
    const id = c.req.param('id');
    await needNotebook(id);
    return c.json(await notebookOut(id));
  });

  r.patch('/notebooks/:id/scope', async (c) => {
    const id = c.req.param('id');
    await needNotebook(id);
    const { private: priv, label, ...patch } = await body(c, PatchNotebookScopeRequest);
    await needPreset(patch.tool_preset);
    const wasPrivate = await store.isPrivate(id);
    const willBePrivate = priv ?? wasPrivate;
    if (willBePrivate) {
      const conflicts = privateConflicts(patch);
      if (conflicts.length) throw privateError(conflicts);
    }
    const before = deps.history ? await getEffectiveScope(store, { notebookId: id }) : null;
    if (priv !== undefined) await store.setPrivate(id, priv);
    if (priv === true && !wasPrivate) await deps.onPrivate?.(id);
    if (Object.keys(patch).length) await store.mergePatch('notebook', id, patch);
    // SC4: the Sensitive label and its options; a change of label (Private included) is recorded.
    await deps.labels?.apply(id, label, { was: wasPrivate, now: willBePrivate });
    if (before && leaves(before) && !leaves(await getEffectiveScope(store, { notebookId: id })))
      await deps.history?.record('notebook', id, willBePrivate && !wasPrivate ? 'private' : 'local_only');
    deps.onChange?.({ notebookId: id, ...(willBePrivate !== wasPrivate && { privacy: true }) });
    return c.json(await notebookOut(id));
  });

  r.get('/threads/:id/scope', async (c) => {
    const id = c.req.param('id');
    await needThread(id);
    return c.json(await threadOut(id));
  });

  r.get('/threads/:id/scope/effective', async (c) => {
    const id = c.req.param('id');
    await needThread(id);
    return c.json(await getEffectiveScope(store, { threadId: id }));
  });

  r.patch('/threads/:id/scope', async (c) => {
    const id = c.req.param('id');
    const notebookId = await needThread(id);
    const patch = await body(c, PatchThreadScopeRequest);
    // A preset only narrows, so a thread may always choose one; it must exist.
    await needPreset(patch.tool_preset);
    // Narrowing is checked against the notebook alone, so the thread's own
    // earlier choices never block widening back up to the notebook.
    const parent = await getEffectiveScope(store, { notebookId });
    const wider = widenedFields(parent.scope, patch);
    if (wider.length) throw widenError(wider);
    const before = deps.history ? await getEffectiveScope(store, { threadId: id }) : null;
    await store.mergePatch('thread', id, patch);
    if (before && leaves(before) && !leaves(await getEffectiveScope(store, { threadId: id })))
      await deps.history?.record('thread', id, 'local_only');
    deps.onChange?.({ threadId: id });
    return c.json(await threadOut(id));
  });

  return r;
}
