/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: what a block is handed
 *  Ref      |  roadmap DI1, XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One shape for every block, so a compose card and an
 *           |  A2UI surface that names the same component draw it the
 *           |  same way, and a new block is one file and one line in
 *           |  the registry.
 *  How      |  A block is a component of `{ b, env, kids }`: its
 *           |  checked props, what the card around it offers (the kept
 *           |  values, how to answer back, how to run a registry
 *           |  action) and its children, already drawn.
 * ------------------------------------------------------------------
 */

import type { ComposeBlock } from '@nvx/contracts';
import type { ReactNode } from 'react';
import type { Keep } from './keep';

export interface BlockEnv {
  surfaceId: string;
  keep: Keep;
  /** The thread keeps its data on this computer: nothing is fetched from outside. */
  isPrivate: boolean;
  /** An answer or an action is in flight. */
  busy: boolean;
  /** There is somewhere to send an answer back to (a thread). A card in the bar has none, so its send buttons wait. */
  canSend: boolean;
  /** Send the person's kept choices back to the model as the hidden structured answer. */
  send(label: string): void;
  /** Run a registry action; the permission gate decides. */
  act(blockId: string, registryAction: string): void;
  /** Draw nested blocks. */
  render(blocks: ComposeBlock[] | undefined): ReactNode;
}

export interface BlockProps {
  b: ComposeBlock;
  env: BlockEnv;
  kids: ReactNode;
}

export type BlockComponent = (p: BlockProps) => ReactNode;

/** A prop as a string, number or list, whatever a block was handed. */
export const s = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
export const n = (v: unknown, dflt = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);
export const list = <T = Record<string, unknown>>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
