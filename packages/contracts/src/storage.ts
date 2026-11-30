/**
 * ------------------------------------------------------------------
 *  Title    |  Storage limits
 *  Ref      |  docs/storage.md · NB2 (Recently deleted) · SR2 (earlier
 *           |  source versions)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Let the person choose how many GB Ancile keeps, so it
 *           |  does not hog the disk: one limit for Recently deleted,
 *           |  one for earlier versions of sources. Live and archived
 *           |  threads are never removed by a limit; the view only
 *           |  shows their size.
 *  How      |  GET /storage reports what uses space and where each
 *           |  limit stands. PUT /storage/limits saves them (the paired
 *           |  browser only: a limit deletes data). With dry_run it
 *           |  saves nothing and says what the next daily pass would
 *           |  remove at those limits. A lower limit never removes
 *           |  anything at once; the daily pass does.
 *  Note     |  The Knowledge shapes at the bottom are the agreement
 *           |  between Core and the knowledge service:
 *           |  GET /kn/v1/storage, POST /kn/v1/maintenance/versions/
 *           |  purge (with a byte budget and a protect list) and
 *           |  POST /kn/v1/passages/versions.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const STORAGE_LIMIT_MIN_GB = 0.5;
export const STORAGE_LIMIT_MAX_GB = 100;
export const STORAGE_LIMIT_DEFAULT_GB = 2;
export const GIB = 1024 * 1024 * 1024;

const Gb = z.number().min(STORAGE_LIMIT_MIN_GB).max(STORAGE_LIMIT_MAX_GB);

/** A limit in GB, or null for "No limit". */
export const StorageLimits = z
  .object({
    recently_deleted_gb: Gb.nullable(),
    earlier_versions_gb: Gb.nullable(),
  })
  .strict();
export type StorageLimits = z.infer<typeof StorageLimits>;

export const DEFAULT_STORAGE_LIMITS: StorageLimits = {
  recently_deleted_gb: STORAGE_LIMIT_DEFAULT_GB,
  earlier_versions_gb: STORAGE_LIMIT_DEFAULT_GB,
};

export const StorageSectionId = z.enum([
  'threads',
  'sources',
  'earlier_versions',
  'recently_deleted',
  'logs',
  'backups',
]);
export type StorageSectionId = z.infer<typeof StorageSectionId>;

export const StorageSection = z.object({
  id: StorageSectionId,
  /** Bytes in use; null when it could not be read now (the knowledge service is down). */
  bytes: z.number().int().nonnegative().nullable(),
});
export type StorageSection = z.infer<typeof StorageSection>;

/** Where one limit stands. */
export const StorageLimitState = z.object({
  /** The limit in bytes; null: no limit. */
  limit_bytes: z.number().int().nonnegative().nullable(),
  used_bytes: z.number().int().nonnegative().nullable(),
  /** Bytes over the limit (0 when under or unlimited). */
  over_bytes: z.number().int().nonnegative(),
  /**
   * Earlier versions only: bytes the pass must keep whatever the limit says, because an answer
   * still cites them, and how many versions that is. When these alone exceed the limit the view
   * says so ("1.4 GB over because 12 cited versions are kept").
   */
  held_bytes: z.number().int().nonnegative(),
  held_versions: z.number().int().nonnegative(),
});
export type StorageLimitState = z.infer<typeof StorageLimitState>;

/** GET /storage */
export const StorageReport = z.object({
  limits: StorageLimits,
  sections: z.array(StorageSection),
  recently_deleted: StorageLimitState,
  earlier_versions: StorageLimitState,
  /** `ok`, `down` (not answering) or `unsupported` (an older knowledge service without the storage routes). */
  knowledge: z.enum(['ok', 'down', 'unsupported']),
  retention_days: z.number().int(),
});
export type StorageReport = z.infer<typeof StorageReport>;

/** PUT /storage/limits */
export const SetStorageLimitsRequest = z
  .object({
    limits: StorageLimits,
    /** Save nothing; answer what the next pass would remove at these limits. */
    dry_run: z.boolean().optional(),
  })
  .strict();
export type SetStorageLimitsRequest = z.infer<typeof SetStorageLimitsRequest>;

export const StoragePreview = z.object({
  recently_deleted: z.object({
    items: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
  }),
  earlier_versions: z.object({
    versions: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
  }),
  /** False when the knowledge service could not be asked: the versions part is not counted. */
  versions_known: z.boolean(),
});
export type StoragePreview = z.infer<typeof StoragePreview>;

export const SetStorageLimitsResult = z.object({
  saved: z.boolean(),
  limits: StorageLimits,
  preview: StoragePreview,
});
export type SetStorageLimitsResult = z.infer<typeof SetStorageLimitsResult>;

/* ---- Core ↔ Knowledge (/kn/v1) ------------------------------------------- */

/** GET /kn/v1/storage?workspace_id= : what sources use. */
export const KnowledgeStorage = z.object({
  /** Everything the sources hold: originals, current text, earlier versions. */
  sources_bytes: z.number().int().nonnegative(),
  /** The part of it that is earlier versions of a source's text. */
  earlier_versions_bytes: z.number().int().nonnegative(),
  earlier_versions: z.number().int().nonnegative(),
});
export type KnowledgeStorage = z.infer<typeof KnowledgeStorage>;

/** One version of a source, named for the protect list. */
export const SourceVersionRef = z.object({ source_id: z.string(), version: z.number().int() });
export type SourceVersionRef = z.infer<typeof SourceVersionRef>;

/**
 * What a purge pass at a limit would do, in the terms the storage settings show. Knowledge's own
 * request and answer are VersionsPurgeRequest and VersionsPurgeResponse (knowledge.ts); Core's
 * StoragePolicy turns the answer into this.
 */
export const VersionsPurgeResult = z.object({
  removed: z.number().int().nonnegative(),
  freed_bytes: z.number().int().nonnegative(),
  /** Earlier-version bytes left after the pass. */
  remaining_bytes: z.number().int().nonnegative(),
  /** Bytes (and versions) kept only because of `protect` or because they are being read. */
  held_bytes: z.number().int().nonnegative(),
  held_versions: z.number().int().nonnegative(),
});
export type VersionsPurgeResult = z.infer<typeof VersionsPurgeResult>;

/** POST /kn/v1/passages/versions : which version of its source each cited chunk belongs to. */
export const PassageVersionsRequest = z.object({
  workspace_id: z.string(),
  refs: z.array(z.string()).max(500),
});
export type PassageVersionsRequest = z.infer<typeof PassageVersionsRequest>;

export const PassageVersionsResponse = z.object({
  items: z.array(z.object({ ref: z.string(), source_id: z.string(), version: z.number().int() })),
});
export type PassageVersionsResponse = z.infer<typeof PassageVersionsResponse>;

/* ---- Core ↔ Knowledge: deleted sources ------------------------------------ */

/** One source in Knowledge's own Recently deleted, as Core lists, restores and purges it. */
export const DeletedSource = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.string().nullable(),
  deleted_at: z.string(),
  /** `deleted` by a person; `merged` away by a merge (not a deletion, never listed). Null: older, ask the tombstone. */
  deleted_reason: z.enum(['deleted', 'merged']).nullable(),
  /** The notebooks it was in, and at which context level. Empty for older rows. */
  links: z.array(z.object({ notebook_id: z.string(), context_level: z.string() })),
  /** Bytes it still uses on disk. */
  bytes: z.number().int().nonnegative(),
});
export type DeletedSource = z.infer<typeof DeletedSource>;

/** POST /kn/v1/sources/{id}/restore */
export const RestoreSourceRequest = z.object({
  workspace_id: z.string(),
  /** Of its remembered notebooks, the ones that are live now. */
  notebook_ids: z.array(z.string()),
});
export type RestoreSourceRequest = z.infer<typeof RestoreSourceRequest>;

export const RestoreSourceResult = z.object({
  id: z.string(),
  /** The notebooks it was linked into again. */
  linked: z.array(z.string()),
});
export type RestoreSourceResult = z.infer<typeof RestoreSourceResult>;

/** POST /kn/v1/sources/purge */
export const PurgeSourcesRequest = z.object({
  workspace_id: z.string(),
  ids: z.array(z.string()).min(1).max(100),
});
export type PurgeSourcesRequest = z.infer<typeof PurgeSourcesRequest>;

export const PurgeSourcesResult = z.object({
  purged: z.array(z.string()),
  /** Folders that could not be removed now (a lock); the next pass retries them. */
  folders_left: z.number().int().nonnegative(),
});
export type PurgeSourcesResult = z.infer<typeof PurgeSourcesResult>;
