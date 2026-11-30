/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks reached from A2UI
 *  Ref      |  roadmap XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A2UI that arrives from outside (a file, an MCP result)
 *           |  gains the compose blocks: a component named Stat,
 *           |  Progress, Callout, Checklist, Kv, Timeline and the
 *           |  rest is drawn as the block, not as a line of text.
 *  How      |  The renderer's `default` case hands the component here.
 *           |  Its properties are read through the same normaliser
 *           |  and checker a model's card goes through, so a secret
 *           |  field, a gate-like button or a script address is held
 *           |  back exactly as it is there. A button reports a
 *           |  `press` event with the kept values; nothing else
 *           |  leaves, and the host decides what a press may do.
 * ------------------------------------------------------------------
 */

import { type A2uiComponent, cleanLooseBlock, resolveValue, type ValueCtx } from '@nvx/contracts';
import { type ReactNode, useMemo } from 'react';
import type { A2uiActionRequest } from '../A2uiRenderer';
import { blockFor } from '.';
import { createKeep } from './keep';
import type { BlockEnv } from './types';

const SKIP = new Set(['component', 'id', 'children', 'child', 'weight']);

function childIds(c: A2uiComponent): string[] {
  const ids: string[] = [];
  if (typeof c.child === 'string') ids.push(c.child);
  const k = c.children as unknown;
  if (Array.isArray(k)) for (const x of k) if (typeof x === 'string') ids.push(x);
  const list = (k as { explicitList?: unknown } | null)?.explicitList;
  if (Array.isArray(list)) for (const x of list) if (typeof x === 'string') ids.push(x);
  return ids.slice(0, 200);
}

export function ExtraBlock({
  c,
  ctx,
  surfaceId,
  busy,
  act,
  child,
  fallback,
}: {
  c: A2uiComponent;
  ctx: ValueCtx;
  surfaceId: string;
  busy: boolean;
  act(a: A2uiActionRequest): void;
  child(id: string, index: number): ReactNode;
  fallback: ReactNode;
}) {
  const keep = useMemo(() => createKeep(`a2.${surfaceId}`), [surfaceId]);
  const raw: Record<string, unknown> = { type: String(c.component).toLowerCase() };
  for (const [k, v] of Object.entries(c)) if (!SKIP.has(k)) raw[k] = resolveValue(v, ctx);
  const key = JSON.stringify(raw);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the resolved text is the trigger
  const block = useMemo(() => cleanLooseBlock(raw, { tainted: true }), [key]);
  const kids = childIds(c).map((id, i) => child(id, i));
  const env: BlockEnv = useMemo(
    () => ({
      surfaceId,
      keep,
      isPrivate: false,
      busy,
      canSend: true,
      send: (label) => act({ componentId: c.id, name: 'press', context: { label, values: keep.all() } }),
      // An outside surface can never run a registry action; the checker already turned such a button into text.
      act: () => undefined,
      render: () => kids,
    }),
    [surfaceId, keep, busy, act, c.id, kids],
  );
  const Block = block ? blockFor(block.type) : undefined;
  if (!block || !Block) return <>{fallback}</>;
  return <Block b={block} env={env} kids={kids} />;
}
