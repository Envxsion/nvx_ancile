/**
 * ------------------------------------------------------------------
 *  Title    |  Sample-data seeder: the shapes of the world and of a
 *           |  seeding run
 *  Ref      |  LF1 · moved out of seed.ts unchanged ·
 *           |  scripts/seed/world.mjs (data)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name the notebooks, threads, claims, memory and
 *           |  permissions world.mjs describes, the manifest a seeding
 *           |  leaves, and the context each step of a run shares.
 *  How      |  Types only, so importing this file runs nothing.
 *           |  seed-env.ts loads the data and seed.ts reads it through
 *           |  these shapes.
 *  Note     |  Keep these in step with scripts/seed/world.mjs; the
 *           |  seeder is not type-checked against it.
 * ------------------------------------------------------------------
 */

import type { SearchHit } from '@nvx/contracts';
import type { VerifierVerdict } from '../src/factcheck/score';

export type ModelKey = 'sonnet' | 'opus' | 'haiku' | 'gpt' | 'gemini';
export type Cite = [sourceKey: string, query: string];

export interface SeedSource {
  key: string;
  file: string;
  title: string;
  upload?: string;
}
export interface SeedNotebook {
  key: string;
  title: string;
  slug: string;
  color: string;
  description: string;
  daysAgo: number;
  pinned?: boolean;
  grounded?: boolean;
  sources: SeedSource[];
}
export interface SeedMessage {
  k: string;
  p: string | null;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  model?: ModelKey;
  editOf?: string;
  cites?: Record<string, Cite>;
  fallback?: { from: ModelKey; reason: string; detail: string };
  tools?: { tool: string; args: unknown; ok: boolean; result: unknown }[];
  compacted?: boolean;
}
export interface SeedClaim {
  text: string;
  importance: number;
  verdict: VerifierVerdict;
  evidence: [
    sourceKey: string,
    query: string,
    stance: 'supports' | 'contradicts' | 'neutral',
    score: number,
  ][];
  rationale: string;
}
export interface SeedThread {
  key: string;
  notebook: string | null;
  title: string;
  daysAgo: number;
  hour: number;
  head: string;
  pinned?: boolean;
  archived?: boolean;
  draft?: string;
  messages: SeedMessage[];
  branches?: { name: string; color: string; fork: string; head: string }[];
  merge?: { title: string; a: string; b: string; picks: string[] };
  compaction?: { upto: string; summary: string; tokensBefore: number; tokensAfter: number };
  factchecks?: { message: string; verifier: ModelKey; claims: SeedClaim[] }[];
  approval?: { ask: string; intro: string; path: string; content: string };
}
export interface World {
  MODELS: Record<ModelKey, string>;
  NOTEBOOKS: SeedNotebook[];
  THREADS: SeedThread[];
  MEMORY: {
    user: Record<string, (string | number)[][]>;
    projects: Record<string, Record<string, string[]>>;
    failures: Record<string, { title: string; lessons: string[] }>;
    models: Record<string, { title: string; quirks: string[] }>;
  };
  PROPOSALS: {
    kind: string;
    target: string;
    section: string;
    text: string;
    rationale: string;
    confidence: number;
    provenance: string;
    thread: string;
    message: string;
    hoursAgo: number;
  }[];
  NOTES: {
    notebook: string;
    title: string;
    daysAgo: number;
    kind?: 'human';
    content?: string;
    pinned?: boolean;
    fromThread?: string;
    fromMessage?: string;
  }[];
  GRANTS: {
    action: string;
    resource: string;
    scope: string;
    uses: number;
    daysAgo: number;
    effect?: 'deny';
    notebook?: string;
  }[];
  DECISIONS: {
    action: string;
    resource: string;
    tier: string;
    outcome: string;
    daysAgo: number;
    grant?: number;
  }[];
  NOTIFICATIONS: {
    kind: string;
    level: string;
    title: string;
    body: string;
    hoursAgo: number;
    read?: boolean;
  }[];
}

export interface Manifest {
  version: 1;
  seeded_at: string;
  sources: string[];
  threads: string[];
  memory_created: string[];
}

export interface Ctx {
  userId: string;
  workspaceId: string;
  notebooks: Map<string, { id: string; slug: string; sources: Map<string, { id: string; title: string }> }>;
  /** thread key → { id, message key → id } */
  threads: Map<string, { id: string; msgs: Map<string, string>; texts: Map<string, string> }>;
  manifest: Manifest;
  searchCache: Map<string, SearchHit[]>;
}
