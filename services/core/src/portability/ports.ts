/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import: what they read and write
 *  Ref      |  0.2.0 row EX1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The few things an export reads and an import writes
 *           |  that no existing repository covers (sources live in
 *           |  Knowledge, memory in git, flows and settings in their
 *           |  own stores), behind small interfaces so the round trip
 *           |  is tested without Postgres, Knowledge or git.
 *  How      |  adapters.ts builds the real ones in main.ts; the tests
 *           |  build in-memory ones. Threads, notebooks, notes, branches
 *           |  and images use the repositories Core already has.
 *  Note     |  Nothing here lets an import write memory directly: it can
 *           |  only propose (GR3).
 * ------------------------------------------------------------------
 */

import type { Readable } from 'node:stream';

export interface SourceInfo {
  id: string;
  kind: 'file' | 'url' | 'text' | 'thread';
  title: string;
  uri: string | null;
  mime: string | null;
  bytes: number | null;
  tags: string[];
  /** How the notebook uses it (full, summary...) per notebook it is linked to. */
  notebooks: { id: string; context_level: string | null }[];
}

export interface SourcePort {
  /** Sources linked to these notebooks (all of them when `notebookIds` is null), once each. */
  list(notebookIds: string[] | null): Promise<SourceInfo[]>;
  /** The original file as a stream, with its name; null when the source has none. */
  original(id: string): Promise<{ name: string; body: Readable } | null>;
  /** The text Knowledge took from the source; null when it is not ready. */
  text(id: string): Promise<string | null>;
  /** Add a source to a notebook; returns its new id. */
  addFile(f: {
    path: string;
    name: string;
    title: string;
    mime: string | null;
    notebookIds: string[];
  }): Promise<string>;
  addText(t: { title: string; text: string; notebookIds: string[] }): Promise<string>;
  addUrl(u: { title: string; url: string; notebookIds: string[] }): Promise<string>;
}

export interface MemoryFile {
  /** The path in the memory repository, such as `PROJECTS/design.md`. */
  path: string;
  content: string;
  /** The notebook it belongs to, or null for your own and shared memory. */
  notebook_id: string | null;
}

export interface MemoryPort {
  /** Memory files for the export: one notebook's, or all; private notebooks' only when asked. */
  files(o: { notebookId: string | null; includePrivate: boolean }): Promise<MemoryFile[]>;
  /**
   * Imported memory only ever becomes proposals to accept in Memory (GR3). `target` is where the
   * entries would go. Answers how many entries were proposed.
   */
  propose(o: {
    text: string;
    filename: string;
    target: { kind: 'user' } | { kind: 'agents' } | { kind: 'notebook'; notebook_id: string };
  }): Promise<{ proposed: number }>;
}

export interface SettingsPort {
  all(): Promise<{ key: string; value: unknown }[]>;
  has(key: string): Promise<boolean>;
  set(key: string, value: unknown): Promise<void>;
}

export interface FlowItem {
  id: string;
  name: string;
  description: string;
  scope: 'workspace' | 'notebook' | 'thread';
  scope_ref: string | null;
  graph: unknown;
}

export interface FlowPort {
  /** Every flow when `notebookIds` is null (workspace and all notebooks); else only those notebooks' flows. */
  list(notebookIds: string[] | null): Promise<FlowItem[]>;
  /** Created inactive; false when this flow is already there (same name and home). */
  add(f: Omit<FlowItem, 'id'>): Promise<boolean>;
}

export interface AutomationItem {
  id: string;
  kind: string;
  title: string | null;
  cron: string | null;
  config: unknown;
}

export interface AutomationPort {
  /** Your own automations (the built-in ones are in every install). */
  list(): Promise<AutomationItem[]>;
  /** Created switched off; false when the id is already there. */
  add(a: AutomationItem): Promise<boolean>;
}

/** Heavy work stops when this throws; set by Cancel. */
export interface Cancel {
  check(): void;
}
