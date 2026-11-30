/**
 * ------------------------------------------------------------------
 *  Title    |  Export and import: your data, in open formats
 *  Ref      |  0.2.0 row EX1 · docs/api.md (Portability)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes of an export folder and of the jobs that
 *           |  write and read it, so nothing you keep is locked in.
 *  How      |  An export is a plain folder: manifest.json (format,
 *           |  version, counts, what was left out and why), files.jsonl
 *           |  (one line per file: path, bytes, sha256), Markdown and
 *           |  JSON per thread and note, mbox for mail, the original
 *           |  source files and images. POST /portability/exports and
 *           |  /portability/imports answer a PortabilityJob at once;
 *           |  the work runs in the background and can be cancelled.
 *  Note     |  Secrets and keys are never exported. Private notebooks
 *           |  are left out unless chosen. A newer format version is
 *           |  refused; a file whose hash does not match is skipped
 *           |  and reported, never half-imported.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The marker in manifest.json, so a stray folder is never read as an export. */
export const EXPORT_FORMAT = 'ancile-export';
/** Bumped when the layout changes in a way an older reader cannot follow. */
export const EXPORT_VERSION = 1;

export const ExportScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace') }).strict(),
  z.object({ kind: z.literal('notebook'), notebook_id: z.string().min(1) }).strict(),
]);
export type ExportScope = z.infer<typeof ExportScope>;

export const ExportRequest = z
  .object({
    scope: ExportScope.default({ kind: 'workspace' }),
    /** Private notebooks are left out unless this is true. */
    include_private: z.boolean().default(false),
  })
  .strict();
export type ExportRequest = z.infer<typeof ExportRequest>;

/** One thing the export did not take, and the reason, in words the person can read. */
export const LeftOut = z.object({ what: z.string(), why: z.string() });
export type LeftOut = z.infer<typeof LeftOut>;

export const ExportCounts = z.object({
  notebooks: z.number().int().nonnegative(),
  threads: z.number().int().nonnegative(),
  messages: z.number().int().nonnegative(),
  branches: z.number().int().nonnegative(),
  notes: z.number().int().nonnegative(),
  sources: z.number().int().nonnegative(),
  mail: z.number().int().nonnegative(),
  images: z.number().int().nonnegative(),
  memory_files: z.number().int().nonnegative(),
  flows: z.number().int().nonnegative(),
  automations: z.number().int().nonnegative(),
  settings: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type ExportCounts = z.infer<typeof ExportCounts>;

export const EMPTY_COUNTS: ExportCounts = {
  notebooks: 0,
  threads: 0,
  messages: 0,
  branches: 0,
  notes: 0,
  sources: 0,
  mail: 0,
  images: 0,
  memory_files: 0,
  flows: 0,
  automations: 0,
  settings: 0,
  files: 0,
  bytes: 0,
};

/** One line of files.jsonl. */
export const ManifestFile = z.object({
  path: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ManifestFile = z.infer<typeof ManifestFile>;

export const ExportManifest = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.number().int().positive(),
  /** Stable for this export. */
  export_id: z.string().min(1),
  created_at: z.string(),
  scope: ExportScope,
  include_private: z.boolean(),
  counts: ExportCounts,
  left_out: z.array(LeftOut),
  /** sha256 of files.jsonl, so the index itself cannot be swapped. */
  files_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Pro data goes in extra sections, named here. TODO(phase-6): Pro seam. */
  sections: z.array(z.string()).default([]),
});
export type ExportManifest = z.infer<typeof ExportManifest>;

export const PortabilityKind = z.enum(['export', 'import']);
export type PortabilityKind = z.infer<typeof PortabilityKind>;

export const PortabilityStatus = z.enum(['running', 'done', 'failed', 'cancelled']);
export type PortabilityStatus = z.infer<typeof PortabilityStatus>;

export const PortabilityJob = z.object({
  id: z.string(),
  kind: PortabilityKind,
  status: PortabilityStatus,
  /** What it is doing now, in a few words ("Threads", "Files"). */
  phase: z.string(),
  done: z.number().int().nonnegative(),
  /** Known up front for threads; 0 until counted. */
  total: z.number().int().nonnegative(),
  /** Export: the folder written. Import: the folder read. */
  path: z.string().nullable(),
  counts: ExportCounts,
  /** Import only: what was already here and left alone. */
  already_here: z.number().int().nonnegative(),
  left_out: z.array(LeftOut),
  /** Files that failed their hash or could not be read, skipped and named. */
  skipped: z.array(LeftOut),
  error: z.object({ code: z.string(), title: z.string(), hint: z.string() }).nullable(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
});
export type PortabilityJob = z.infer<typeof PortabilityJob>;

export const ExportListing = z.object({
  /** The folder exports are written to. */
  folder: z.string(),
  items: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      created_at: z.string(),
      scope: ExportScope,
      counts: ExportCounts,
    }),
  ),
});
export type ExportListing = z.infer<typeof ExportListing>;

export const ImportRequest = z
  .object({
    /** An export folder: a name from the listing, or a full path on this computer. */
    path: z.string().min(1).max(1024),
    /** Bring everything into this notebook instead of recreating the exported ones. */
    into_notebook_id: z.string().min(1).optional(),
  })
  .strict();
export type ImportRequest = z.infer<typeof ImportRequest>;

/** What an import would do, from the manifest alone (nothing is read in full or written). */
export const ImportCheck = z.object({
  path: z.string(),
  created_at: z.string(),
  scope: ExportScope,
  counts: ExportCounts,
  left_out: z.array(LeftOut),
});
export type ImportCheck = z.infer<typeof ImportCheck>;
