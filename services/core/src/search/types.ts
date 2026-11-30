/**
 * ------------------------------------------------------------------
 *  Title    |  The search layer's types
 *  Ref      |  WB2 §3 · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the layer is given (LayerDeps), what a place
 *           |  allows (Privacy), what a caller can pass to a query
 *           |  (QueryCtx), and the hooks Pro will use.
 *  How      |  Types only. layer.ts re-exports them, so every import
 *           |  of them from './layer' still works. Split from layer.ts
 *           |  for the long-file ratchet.
 * ------------------------------------------------------------------
 */

import type {
  CredentialId,
  DdgsReply,
  DdgsRequestInput,
  WebEngineId,
  WebOutgoing,
  WebPage,
  WebSearchKind,
  WebSearchQuery,
  WebSearchReply,
} from '@nvx/contracts';
import type { Resolve } from '../net/pinned';
import type { SearchCache } from './cache';
import type { Engine, RawResult } from './engine';
import type { EngineKey } from './engines';
import type { EngineHealth } from './health';
import type { Quotas } from './quota';
import type { RateGates } from './rate';
import type { Reliability } from './reliability';
import type { SearchRotation } from './rotation';
import type { SearchSettingsStore } from './settings';
import type { Connect } from './transport';

/** Where a query is asked from, and what its notebook allows. */
export interface Privacy {
  private: boolean;
  /** The web may be searched (a private notebook allowed it in Settings › Private notebooks). */
  allowed: boolean;
  /** Why not, in words, when a scope refuses it (network off, web.search not allowed). */
  reason?: string | null;
}

/** A model's own web search (the rotation's second step): results and what it cost. */
export type ModelSearch = (
  query: string,
  signal: AbortSignal,
) => Promise<{ results: RawResult[]; costUsd: number; label: string } | null>;

/** TODO(phase-6): Pro seam. */
export interface SearchProHooks {
  /** Route across paid engines by quality and price for each kind (Pro). */
  route?(kind: WebSearchKind, paid: readonly Engine[]): readonly Engine[];
  /** Research-grade deep search: many rounds, more pages read (Pro). */
  deep?(query: WebSearchQuery): Promise<WebSearchReply | null>;
}

export interface LayerDeps {
  version: string;
  settings: SearchSettingsStore;
  /** The person's key for a credential, or undefined. */
  keyOf: (id: CredentialId) => Promise<string | undefined>;
  /** Whether this place may search the web. */
  privacy: (
    where: { notebookId: string | null; threadId: string | null },
    leaveOk?: boolean,
  ) => Promise<Privacy>;
  health?: EngineHealth;
  reliability?: Reliability;
  cache?: SearchCache;
  quotas?: Quotas;
  rates?: RateGates;
  modelSearch?: ModelSearch;
  /** A paid query's cost, for Usage (purpose `web`). */
  spent?: (engine: WebEngineId, usd: number) => void;
  /** Free web search: one DDGS search in the Knowledge service (its call is retried through resilience there). */
  ddgs?: (req: DdgsRequestInput, signal: AbortSignal) => Promise<DdgsReply>;
  /** Which engine was asked and answered last, kept across restarts. */
  rotation?: SearchRotation;
  pro?: SearchProHooks;
  now?: () => number;
  /** Tests: the request itself and DNS. */
  connect?: Connect;
  resolve?: Resolve;
  /** Tests: other engines. */
  engines?: Partial<Record<EngineKey, Engine>>;
}

export interface QueryCtx {
  signal?: AbortSignal;
  /** Who asks; a critical query never explores. */
  critical?: boolean;
  /**
   * The query is about to leave from a place that shows it first and no token came back: the caller shows it
   * (a fact check records it on the check). True lets it go; absent or false, the reply is `needs_confirm`.
   */
  confirm?: (outgoing: WebOutgoing) => Promise<boolean>;
  onResults?: (reply: WebSearchReply) => void;
  onPage?: (page: WebPage) => void;
  /**
   * A fact-check lookup that Settings › Private notebooks allowed, as the gate already decided (its leaveOk
   * rule for factcheck.web). Internal only: no route sets it.
   */
  leaveOk?: boolean;
}
