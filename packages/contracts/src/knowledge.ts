/**
 * ------------------------------------------------------------------
 *  Title    |  Notebooks, sources, search and notes
 *  Ref      |  DESIGN.md §3.2, §4.1, §4.2 · ROADMAP.md Phase 3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One set of shapes for both hops: Cockpit ↔ Core
 *           |  (/api/v1) and Core ↔ Knowledge (/kn/v1). Core owns
 *           |  notebooks and notes; Knowledge owns sources, chunks,
 *           |  embeddings and search.
 *  How      |  Offsets are into the source's extracted markdown, so a
 *           |  citation opens the exact span: markdown.slice(char_start,
 *           |  char_end) is the quoted text. PDFs also map offsets to
 *           |  pages.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import { SourcesMode } from './source-tools';

/* ---- Notebooks (Core) ---------------------------------------------------- */

export const Notebook = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  /** An icon name from the Cockpit's set; null shows the default. */
  icon: z.string().nullable(),
  /** A hue token name (violet, gilt, sky…); null shows the default. */
  color: z.string().nullable(),
  pinned: z.boolean().default(false),
  /** Grounded mode: every answer here is fact-checked when it finishes. */
  grounded: z.boolean().default(false),
  /**
   * Fact-checks here look a claim up on the web when the sources do not cover it (FC4). On unless switched
   * off. A private notebook only when Settings → Private notebooks allows it; a keep-local one never.
   */
  check_on_web: z.boolean().default(true),
  /** Mission-critical: fact-checks here use standard-tier models or better and two independent checkers (TR3). */
  critical: z.boolean().default(false),
  /** Verdicts from this notebook are reused by your other notebooks (SI1). Off keeps them here. */
  share_checks: z.boolean().default(false),
  /** S1: how sources reach the model. Null follows the model (both for a model that calls tools well, else up front). */
  sources_mode: SourcesMode.nullable().default(null),
  /** S2: the sources marked "Always include", oldest mark first. */
  always_include: z.array(z.string()).default([]),
  archived_at: z.string().nullable(),
  last_opened_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  counts: z.object({
    sources: z.number().int(),
    threads: z.number().int(),
    notes: z.number().int(),
  }),
});
export type Notebook = z.infer<typeof Notebook>;

export const CreateNotebookRequest = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).nullable().optional(),
    icon: z.string().max(40).nullable().optional(),
    color: z.string().max(40).nullable().optional(),
  })
  .strict();

export const PatchNotebookRequest = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).nullable(),
    icon: z.string().max(40).nullable(),
    color: z.string().max(40).nullable(),
    pinned: z.boolean(),
    archived: z.boolean(),
    grounded: z.boolean(),
    check_on_web: z.boolean(),
    critical: z.boolean(),
    sources_mode: SourcesMode.nullable(),
  })
  .partial()
  .strict();

/* ---- Sources (Knowledge) ------------------------------------------------- */

export const SourceKind = z.enum(['file', 'url', 'text', 'thread']);
export type SourceKind = z.infer<typeof SourceKind>;

export const SourceStatus = z.enum(['queued', 'extracting', 'enriching', 'embedding', 'ready', 'failed']);
export type SourceStatus = z.infer<typeof SourceStatus>;

/** What a notebook's questions may draw from one source. */
export const ContextLevel = z.enum(['off', 'insights', 'full']);
export type ContextLevel = z.infer<typeof ContextLevel>;

export const SourceProgress = z.object({
  stage: SourceStatus,
  /** "Extracting page 14 of 52", "Embedding 1,204 chunks". */
  message: z.string(),
  done: z.number().int().nullable().default(null),
  total: z.number().int().nullable().default(null),
});

export const SourceError = z.object({ code: z.string(), title: z.string(), hint: z.string() });

export const Source = z.object({
  id: z.string(),
  kind: SourceKind,
  title: z.string(),
  /** The URL, the original file name, or the thread id. */
  uri: z.string().nullable(),
  mime: z.string().nullable(),
  bytes: z.number().int().nullable(),
  status: SourceStatus,
  progress: SourceProgress.nullable(),
  error: SourceError.nullable(),
  tags: z.array(z.string()),
  /** Short summary, once one exists. */
  summary: z.string().nullable(),
  chunks: z.number().int(),
  pages: z.number().int().nullable(),
  /** A URL source whose page changed since it was fetched. */
  stale: z.boolean(),
  fetched_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  /** Present when listed inside a notebook. */
  context_level: ContextLevel.optional(),
  /** An existing source this one duplicates, until merged or dismissed. */
  duplicate_of: z
    .object({
      source_id: z.string(),
      title: z.string(),
      kind: z.enum(['duplicate', 'near_duplicate', 'new_version']),
      score: z.number(),
    })
    .nullable()
    .default(null),
  /** ISO 639-1 code of the source's main language, detected at ingest; null until known. */
  language: z.string().nullable().default(null),
  /** Who wrote it, as typed (ROADMAP S6); null when unknown. */
  author: z.string().nullable().default(null),
  /** The date it was published, YYYY-MM-DD; null when unknown. */
  published_on: z.string().nullable().default(null),
  /** SR2: the version answers read now (0 until the first is ready), and how many versions are listed. */
  version: z.number().int().nonnegative().default(0),
  versions: z.number().int().nonnegative().default(0),
  /**
   * The version being read to replace the current one (a replaced file, a page fetched again). While it is
   * set the current version still answers; if reading it failed, `error` says why and Try again re-runs it.
   */
  pending_version: z.number().int().nullable().default(null),
});
export type Source = z.infer<typeof Source>;

/* ---- Versions of a source: replace a file, compare, use one again (SR2) ----------- */

/** One version in the list under Versions. Older ones keep their date and size after their files are removed. */
export const SourceVersion = z.object({
  version: z.number().int().positive(),
  /** Answers read this one now. */
  current: z.boolean(),
  /** Being read to replace the current one. */
  pending: z.boolean(),
  extracted_at: z.string(),
  /** The file as it was named and typed (null for pasted text and for versions from before this was recorded). */
  filename: z.string().nullable(),
  mime: z.string().nullable(),
  extractor: z.string(),
  origin: z.enum(['upload', 'replace', 'refetch', 'restore', 'paste', 'edit']),
  /** Set when this version was made by "Use this version" from an earlier one. */
  restored_from: z.number().int().nullable(),
  /** The original file's size, when it is kept. */
  bytes: z.number().int().nonnegative().nullable(),
  /** The extracted text's size. */
  body_bytes: z.number().int().nonnegative().nullable(),
  pages: z.number().int().nullable(),
  chars: z.number().int().nullable(),
  /** Words added and removed since the version before it; null when it was too long to count. */
  added_words: z.number().int().nonnegative().nullable(),
  removed_words: z.number().int().nonnegative().nullable(),
  /** Its original file is kept, so "Use this version" and "Open the original" can offer it. */
  has_original: z.boolean(),
  /** Its text, pages and original were removed to save space. Only the date and size remain. */
  purged: z.boolean(),
});
export type SourceVersion = z.infer<typeof SourceVersion>;

/** GET /sources/:id/versions, newest first. */
export const SourceVersions = z.object({
  items: z.array(SourceVersion),
  /** What the earlier versions use (text plus originals, purged ones nothing): the figure in the footer. */
  earlier_bytes: z.number().int().nonnegative(),
});
export type SourceVersions = z.infer<typeof SourceVersions>;

/**
 * POST /sources/:id/replace and /versions/:v/use. `unchanged`: the file or its text was the same as the
 * current version, so nothing was stored; `message` says so ("No changes found. The text matches version 3.").
 */
export const ReplaceResult = z.object({
  unchanged: z.boolean(),
  message: z.string().nullable(),
  source: Source,
});
export type ReplaceResult = z.infer<typeof ReplaceResult>;

/** POST /sources/:id/edit (S5): new text for a pasted-text source. It answers with a ReplaceResult. */
export const EditSourceRequest = z.object({ text: z.string().min(1).max(2_000_000) });
export type EditSourceRequest = z.infer<typeof EditSourceRequest>;

export const DiffOp = z.object({ op: z.enum(['eq', 'ins', 'del']), text: z.string() });
export type DiffOp = z.infer<typeof DiffOp>;

/** A place in a version's text, in UTF-16 units like every other offset. */
const DiffSpan = z.object({ start: z.number().int(), end: z.number().int() });

/** One stretch of a comparison: unchanged paragraphs folded together, or one changed paragraph. */
export const DiffHunk = z.object({
  kind: z.enum(['same', 'changed', 'added', 'removed']),
  /** How many paragraphs are in it (all of a folded `same` run; 1 otherwise). */
  blocks: z.number().int().positive(),
  from: DiffSpan.nullable(),
  to: DiffSpan.nullable(),
  /** The paragraph as runs: words that stayed, were added, were removed. Empty for `same`. */
  ops: z.array(DiffOp),
});
export type DiffHunk = z.infer<typeof DiffHunk>;

/**
 * GET /sources/:id/diff?from=&to=. `words`: changed paragraphs are compared word by word. `blocks`: too long
 * for that, so changed paragraphs are shown whole. `none`: too long even for that; counts only, and `note` says so.
 */
export const SourceDiff = z.object({
  source_id: z.string(),
  from_version: z.number().int(),
  to_version: z.number().int(),
  mode: z.enum(['words', 'blocks', 'none']),
  /** There are more changes than the hunks show. */
  truncated: z.boolean(),
  stats: z.object({
    from_words: z.number().int().nonnegative(),
    to_words: z.number().int().nonnegative(),
    added_words: z.number().int().nonnegative(),
    removed_words: z.number().int().nonnegative(),
    changed_blocks: z.number().int().nonnegative(),
    unchanged_blocks: z.number().int().nonnegative(),
  }),
  note: z.string().nullable(),
  hunks: z.array(DiffHunk),
});
export type SourceDiff = z.infer<typeof SourceDiff>;

/** JSON body for url, text and thread sources; files go as multipart (field "file", plus "notebook_id"). */
export const AddSourceRequest = z
  .object({
    kind: z.enum(['url', 'text', 'thread']),
    notebook_id: z.string().optional(),
    url: z.string().url().max(4000).optional(),
    text: z.string().max(5_000_000).optional(),
    thread_id: z.string().optional(),
    title: z.string().max(400).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    const need = { url: b.url, text: b.text, thread: b.thread_id }[b.kind];
    if (!need)
      ctx.addIssue({
        code: 'custom',
        message: `${b.kind} sources need their ${b.kind === 'thread' ? 'thread_id' : b.kind}`,
      });
  });
export type AddSourceRequest = z.infer<typeof AddSourceRequest>;

export const PatchSourceRequest = z
  .object({
    title: z.string().trim().min(1).max(400),
    tags: z.array(z.string().max(60)).max(40),
    /** Null or empty clears it. */
    author: z.string().trim().max(200).nullable(),
    /** YYYY-MM-DD; null clears it. */
    published_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    /** ISO 639-1 (two letters). Set by hand it stays; null hands the guess back to detection. */
    language: z
      .string()
      .regex(/^[a-z]{2}$/)
      .nullable(),
  })
  .partial()
  .strict();

export const NotebookSourceRequest = z
  .object({ source_id: z.string(), context_level: ContextLevel.optional() })
  .strict();

export const PatchNotebookSourceRequest = z.object({ context_level: ContextLevel }).strict();

export const SourcePage = z.object({
  page: z.number().int(),
  char_start: z.number().int(),
  char_end: z.number().int(),
});

/** The extracted text a source viewer shows, with page boundaries for PDFs. */
export const SourceContent = z.object({
  source_id: z.string(),
  version: z.number().int(),
  markdown: z.string(),
  pages: z.array(SourcePage),
  /** Headings with offsets, for the viewer's outline. */
  outline: z.array(z.object({ level: z.number().int(), title: z.string(), char_start: z.number().int() })),
});
export type SourceContent = z.infer<typeof SourceContent>;

export const MergeSourcesRequest = z
  .object({
    /** The source to keep. */
    keep_id: z.string(),
    /** The source folded into it and removed. */
    drop_id: z.string(),
  })
  .strict();

export const DismissDuplicateRequest = z.object({ a_id: z.string(), b_id: z.string() }).strict();

/* ---- Search -------------------------------------------------------------- */

export const SearchMode = z.enum(['hybrid', 'vector', 'text']);

export const SearchRequest = z
  .object({
    query: z.string().trim().min(1).max(4000),
    notebook_id: z.string().optional(),
    source_ids: z.array(z.string()).max(200).optional(),
    k: z.number().int().min(1).max(100).default(12),
    mode: SearchMode.default('hybrid'),
    rerank: z.boolean().default(true),
  })
  .strict();
export type SearchRequest = z.infer<typeof SearchRequest>;

/**
 * What Core sends Knowledge for a search. `local_only` is Core's, from the reader's scope (SR4):
 * a private notebook, or a thread that keeps its data on this computer, embeds the query on this
 * computer and reads only the vectors made there. The Cockpit cannot send it.
 */
export const KnowledgeSearchRequest = SearchRequest.extend({
  workspace_id: z.string(),
  local_only: z.boolean().default(false),
});
export type KnowledgeSearchRequest = z.infer<typeof KnowledgeSearchRequest>;

export const SearchHit = z.object({
  /** A chunk, or a source's insight when its context level is "insights". */
  kind: z.enum(['chunk', 'insight']),
  chunk_id: z.string(),
  source_id: z.string(),
  source_title: z.string(),
  text: z.string(),
  heading_path: z.array(z.string()),
  page: z.number().int().nullable(),
  char_start: z.number().int(),
  char_end: z.number().int(),
  score: z.number(),
  rerank_score: z.number().nullable(),
  /** Ranks before fusion, for the "why" view. */
  ranks: z.object({ vector: z.number().int().nullable(), text: z.number().int().nullable() }),
  /** SR2: the version of the source this passage is from (null for a summary). */
  version: z.number().int().nullable().optional(),
});
export type SearchHit = z.infer<typeof SearchHit>;

export const SearchResponse = z.object({
  hits: z.array(SearchHit),
  mode: SearchMode,
  embedder: z.string().nullable(),
  ms: z.number(),
  /**
   * SR4: why a search that asked for meaning answered by keywords only. `embedder_unavailable`: the
   * model that made the stored vectors is not answering (Ollama is off); `kept_local`: the notebook
   * stays on this computer and no vectors were made here.
   */
  note: z.enum(['embedder_unavailable', 'kept_local']).nullable().optional(),
});
export type SearchResponse = z.infer<typeof SearchResponse>;

/* ---- Notes (Core) -------------------------------------------------------- */

export const Note = z.object({
  id: z.string(),
  notebook_id: z.string(),
  kind: z.enum(['human', 'ai']),
  title: z.string(),
  content_md: z.string(),
  from_message_id: z.string().nullable(),
  pinned: z.boolean().default(false),
  /**
   * NB3: counts the saves of the note's words (title or text), from 1. A write names the revision it
   * was made from; Core refuses one made from an older revision and never writes over newer text.
   */
  revision: z.number().int().min(1).default(1),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Note = z.infer<typeof Note>;

export const CreateNoteRequest = z
  .object({
    title: z.string().trim().min(1).max(300),
    content_md: z.string().max(1_000_000).default(''),
  })
  .strict();

/**
 * A change to a note. Words (`title`, `content_md`) are saved from a revision: `base_revision` is the one
 * the writer last read, and a write without it is refused (`note.base_revision_required`). Pinning is not
 * words and needs no revision. A stale write is refused with `note.stale_revision`, whose
 * `error.context.note` is the note as it is now (NB3).
 */
export const PatchNoteRequest = z
  .object({
    title: z.string().trim().min(1).max(300),
    content_md: z.string().max(1_000_000),
    pinned: z.boolean(),
    base_revision: z.number().int().min(1),
  })
  .partial()
  .strict();
export type PatchNoteRequest = z.infer<typeof PatchNoteRequest>;

/** Who is writing a note: you, or an agent acting for you. Both go through the same revision check. */
export const NoteAuthor = z.enum(['person', 'agent']);
export type NoteAuthor = z.infer<typeof NoteAuthor>;

export const MessageToNoteRequest = z
  .object({ notebook_id: z.string(), title: z.string().trim().min(1).max(300).optional() })
  .strict();

/* ---- Embeddings: the model search reads, and a background re-embed ------ */

/**
 * GET /knowledge/embeddings. When the configured embedding model changes,
 * Knowledge re-embeds every current passage in the background; search keeps
 * reading the active model's vectors until the new ones are complete, then
 * swaps in one step (docs/configuration.md, Changing the embedding model).
 */
export const EmbeddingStatus = z.object({
  /** The model whose vectors search reads; null before any is adopted. */
  active_model_key: z.string().nullable(),
  /** The model ingestion uses now; null when none can be loaded. */
  configured_model_key: z.string().nullable(),
  /** SR4: the model that keeps kept-local sources searchable; the same as the active one when that is local. */
  local_model_key: z.string().nullable().default(null),
  reembed: z.object({
    /** `paused`: a model it needs is not answering (Ollama is off); it carries on by itself. `failed` needs a person. */
    status: z.enum(['idle', 'running', 'paused', 'failed']),
    target_model_key: z.string().nullable(),
    total: z.number().int(),
    done: z.number().int(),
    percent: z.number().int(),
    error: z.object({ code: z.string(), title: z.string(), hint: z.string() }).nullable(),
    /** Why it is paused or failed, as a code: ollama_down, model_missing, pro_needed, budget, unavailable. */
    reason: z.string().nullable().default(null),
    /** When a paused job looks again. */
    retry_at: z.string().nullable().default(null),
    started_at: z.string().nullable(),
    finished_at: z.string().nullable(),
    updated_at: z.string().nullable(),
  }),
  /** Passages that have no vector from the active model yet (new, or waiting for a model that was off). */
  waiting: z.number().int().nonnegative().default(0),
  /** The chunk context job: model-written lines that situate each passage (SR4). */
  context: z
    .object({
      enabled: z.boolean(),
      state: z.enum(['off', 'working', 'waiting', 'no_model', 'limit', 'done']),
      done: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      today: z.number().int().nonnegative(),
      per_day: z.number().int().positive(),
    })
    .nullable()
    .default(null),
});
export type EmbeddingStatus = z.infer<typeof EmbeddingStatus>;

/**
 * How to build one embedder, as Core resolves it from the model registry (SR4). Knowledge keeps no
 * registry: Core sends the whole config at start and after every change (PUT /kn/v1/embeddings/config).
 */
export const EmbedderSpec = z.object({
  /** The registry id, e.g. "ollama/bge-m3" or "local/bge-small-en-v1.5"; also what the gateway is asked for. */
  model_id: z.string(),
  /** fastembed runs inside Knowledge, on this computer's processor; gateway goes through Core. */
  via: z.enum(['fastembed', 'gateway']),
  /** The fastembed model name ("BAAI/bge-small-en-v1.5"); the provider's own name for a gateway model. */
  provider_model: z.string(),
  display_name: z.string(),
  dim: z.number().int().positive().nullable(),
  /** Runs on this computer or your own network (Core's isLocalModel with the Ollama address). */
  local: z.boolean(),
  multilingual: z.boolean(),
  max_tokens: z.number().int().positive().nullable().default(null),
});
export type EmbedderSpec = z.infer<typeof EmbedderSpec>;

export const KnowledgeEmbedConfig = z.object({
  /** What ordinary notebooks use. */
  primary: EmbedderSpec,
  /** What private and kept-local notebooks use; the same as `primary` when that is local. Always local. */
  local: EmbedderSpec,
});
export type KnowledgeEmbedConfig = z.infer<typeof KnowledgeEmbedConfig>;

/** One choice in Settings → Sources → Meaning search. */
export const EmbeddingOption = z.object({
  model_id: z.string(),
  name: z.string(),
  provider: z.string(),
  local: z.boolean(),
  /** fastembed weights downloaded, or Ollama has pulled it. */
  installed: z.boolean(),
  multilingual: z.boolean(),
  dim: z.number().int().positive().nullable(),
  /** Needs Pro (a provider or a GPU node) and this licence does not unlock it. */
  locked: z.boolean(),
  note: z.string().nullable().default(null),
});
export type EmbeddingOption = z.infer<typeof EmbeddingOption>;

/** GET /knowledge/embeddings/config. */
export const EmbeddingConfigView = z.object({
  model_id: z.string(),
  name: z.string(),
  /** The model private notebooks use. */
  local_model_id: z.string(),
  local_name: z.string(),
  options: z.array(EmbeddingOption),
  /** The licence unlocks embedding on a provider or a node (feature embed_remote). */
  remote_unlocked: z.boolean(),
});
export type EmbeddingConfigView = z.infer<typeof EmbeddingConfigView>;

/** PUT /knowledge/embeddings/config (browser session only: a provider or node moves passages off this computer). */
export const EmbeddingConfigRequest = z
  .object({
    model_id: z.string().min(1).max(200),
    /** From GET .../estimate; required for a model that costs money or runs on a node. */
    estimate_id: z.string().min(1).max(80).optional(),
  })
  .strict();
export type EmbeddingConfigRequest = z.infer<typeof EmbeddingConfigRequest>;

/** GET /knowledge/embeddings/estimate?model=: what switching would take, before anything is spent. */
export const EmbeddingEstimate = z.object({
  estimate_id: z.string(),
  model_id: z.string(),
  passages: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
  /** Extra disk until the old vectors are removed. */
  extra_disk_mb: z.number().nonnegative(),
  /** Free of charge: runs on this computer or your own network. */
  free: z.boolean(),
  /** What a provider will charge, list price; null for a model that is free or runs on a node. */
  cost_usd: z.number().nonnegative().nullable(),
  /** A GPU node: its hourly price and how long the job should take (null: not known yet). */
  node: z.object({ hourly_usd: z.number().nonnegative(), minutes: z.number().nullable() }).nullable(),
  /** "New sources add about 3 cents while it runs", in words. */
  new_sources_note: z.string(),
  expires_at: z.string(),
});
export type EmbeddingEstimate = z.infer<typeof EmbeddingEstimate>;

/* ---- OCR for scanned PDFs (SR1) ------------------------------------------- */

/**
 * PUT /knowledge/ocr: Settings → Sources. With OCR on, a PDF page that has no text layer is read
 * on this computer (RapidOCR, or Tesseract when the language needs it) and stays searchable and
 * citable on its own page. `language` is an ISO 639-1 code ("de"), a Tesseract code ("chi_sim"),
 * or several joined with "+".
 */
export const OcrSettings = z
  .object({
    enabled: z.boolean(),
    language: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[a-z]{2,3}(_[a-z]{2,8})?(\+[a-z]{2,3}(_[a-z]{2,8})?){0,3}$/,
        'Use a language code such as en, de or chi_sim',
      ),
  })
  .strict();
export type OcrSettings = z.infer<typeof OcrSettings>;

/** GET and PUT /knowledge/ocr: the settings, and which OCR engines this computer has. */
export const OcrView = z.object({
  enabled: z.boolean(),
  language: z.string(),
  installed: z.object({ rapidocr: z.boolean(), tesseract: z.boolean() }),
});
export type OcrView = z.infer<typeof OcrView>;

/* ---- Retrieval trace (Core writes it into an answer's provenance) -------- */

/** What a grounded answer was given and what it used: the "why" view reads this. */
export const RetrievalTrace = z.object({
  query: z.string(),
  /** The thread's notebook; null for a thread outside one that read through context links. */
  notebook_id: z.string().nullable(),
  mode: SearchMode,
  embedder: z.string().nullable(),
  ms: z.number(),
  /** Why a search that asked for meaning answered by keywords only (SearchResponse.note). */
  note: z.enum(['embedder_unavailable', 'kept_local']).nullable().optional(),
  hits: z.array(
    z.object({
      /** The number the model was told to cite this passage by. */
      marker: z.number().int(),
      kind: z.enum(['chunk', 'insight']),
      chunk_id: z.string(),
      source_id: z.string(),
      source_title: z.string(),
      page: z.number().int().nullable(),
      score: z.number(),
      rerank_score: z.number().nullable(),
      ranks: z.object({ vector: z.number().int().nullable(), text: z.number().int().nullable() }),
      cited: z.boolean(),
      /** Read through a context link from another notebook (docs/notebooks.md); absent for the thread's own. */
      via: z.object({ link_id: z.string(), notebook_id: z.string(), notebook_title: z.string() }).optional(),
    }),
  ),
  /** Citation numbers in the answer that matched no passage; stripped before it was saved. */
  invalid_markers: z.number().int().default(0),
  /** Every paragraph that states something carries at least one valid citation. */
  grounded: z.boolean().default(false),
});
export type RetrievalTrace = z.infer<typeof RetrievalTrace>;

/* ---- Source integrity: citations after a source is removed or changed ----- */

/**
 * What became of a cited passage since it was cited:
 * current  the source still holds exactly this text;
 * changed  the source was read again and the passage is different or gone;
 * removed  the source was deleted (or merged into another);
 * unknown  it could not be checked (the knowledge service is not answering).
 */
export const PassageState = z.enum(['current', 'changed', 'removed', 'unknown']);
export type PassageState = z.infer<typeof PassageState>;

/** Core → Knowledge: is each passage still what it was? */
export const PassageCheckRequest = z.object({
  workspace_id: z.string(),
  items: z
    .array(
      z.object({
        /** The chunk or insight id the passage was cited as. */
        ref: z.string(),
        source_id: z.string(),
        /** sha256 of the passage text when cited; null for citations older than the hash. */
        text_sha256: z.string().nullable(),
        /** SR2: the version it quoted; absent for older citations (Knowledge then reads it from the chunk id). */
        version: z.number().int().nullable().optional(),
      }),
    )
    .max(500),
});
export type PassageCheckRequest = z.infer<typeof PassageCheckRequest>;

export const PassageCheckResponse = z.object({
  items: z.array(
    z.object({
      ref: z.string(),
      source_id: z.string(),
      state: PassageState,
      /** The source's title now (or when it was removed); null when the source is gone entirely. */
      source_title: z.string().nullable(),
      deleted_at: z.string().nullable(),
      /** SR2: the version the passage quoted, the version answers read now, and whether the quoted one can still be opened. */
      cited_version: z.number().int().nullable().optional(),
      current_version: z.number().int().nullable().optional(),
      version_kept: z.boolean().optional(),
    }),
  ),
});
export type PassageCheckResponse = z.infer<typeof PassageCheckResponse>;

/** GET /messages/:id/citations: each citation of an answer, checked against its source now. */
export const CitationStatus = z.object({
  message_id: z.string(),
  items: z.array(
    z.object({
      marker: z.number().int(),
      chunk_id: z.string(),
      source_id: z.string(),
      state: PassageState,
      source_title: z.string().nullable(),
      /** When the source was removed; null unless state is "removed". */
      removed_at: z.string().nullable(),
      /** The source it was merged into, when a merge removed it. */
      merged_into: z.string().nullable(),
      /** SR2: the version it quoted, the version answers read now, and whether the quoted one can still be opened. */
      cited_version: z.number().int().nullable().default(null),
      current_version: z.number().int().nullable().default(null),
      version_kept: z.boolean().default(false),
    }),
  ),
});
export type CitationStatus = z.infer<typeof CitationStatus>;

/* ---- Languages in a notebook ---------------------------------------------- */

/** GET /notebooks/:id/languages: what its sources are written in, and whether search reads them all well. */
export const NotebookLanguages = z.object({
  languages: z.array(z.object({ code: z.string(), sources: z.number().int() })),
  /** More than one language among the notebook's ready sources. */
  mixed: z.boolean(),
  embedder: z.object({
    model: z.string(),
    /** False for an English-only model (the default). */
    multilingual: z.boolean(),
  }),
  /** A local multilingual model that can be chosen instead; null when the current one already is. */
  multilingual_option: z.string().nullable(),
});
export type NotebookLanguages = z.infer<typeof NotebookLanguages>;

/* ---- Earlier versions and the disk they use (SR2) -------------------------- */

/** A count of things and the bytes they take. */
export const ByteCount = z.object({
  count: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type ByteCount = z.infer<typeof ByteCount>;

/** Versions of one source that must not be removed (Core works them out: an answer cites them). */
export const VersionsProtect = z
  .object({
    source_id: z.string().min(1).max(200),
    versions: z.array(z.number().int().positive()).max(2000),
  })
  .strict();
export type VersionsProtect = z.infer<typeof VersionsProtect>;

/**
 * POST /kn/v1/maintenance/versions/purge (Core → Knowledge; Core owns the policy and the schedule).
 * Removes the text, pages and original of earlier versions, oldest first, and keeps each version's
 * row (date, hash, size) marked `purged_at`, so the Versions list still tells the story.
 * Never touches a source's current or pending version, nor anything in `protect`. `protect` must be
 * sent, even empty: a call without it is refused (422), so no caller can forget the citations.
 * At least one of `keep_last` and `max_bytes` is needed.
 */
export const VersionsPurgeRequest = z
  .object({
    /** Per source, this many of the newest EARLIER versions stay, besides the current one. */
    keep_last: z.number().int().min(0).max(1000).optional(),
    /** Remove the oldest earlier versions (across sources) until what is left is at most this many bytes. */
    max_bytes: z.number().int().min(0).optional(),
    protect: z.array(VersionsProtect).max(50_000),
    /** Work out and answer what would be removed, and remove nothing. */
    dry_run: z.boolean().default(false),
  })
  .strict()
  .refine((r) => r.keep_last !== undefined || r.max_bytes !== undefined, {
    message: 'send keep_last, max_bytes, or both',
  });
export type VersionsPurgeRequest = z.infer<typeof VersionsPurgeRequest>;

export const VersionsPurgeResponse = z.object({
  dry_run: z.boolean(),
  /** What was removed (or, in a dry run, would be). */
  removed: ByteCount.extend({
    /** The first 200, oldest first. */
    versions: z.array(
      z.object({ source_id: z.string(), version: z.number().int(), bytes: z.number().int() }),
    ),
  }),
  /** Earlier versions kept only because `protect` named them. */
  held_by_protect_count: z.number().int().nonnegative(),
  held_by_protect_bytes: z.number().int().nonnegative(),
  /** Earlier versions kept by `keep_last`. */
  held_by_keep_last_count: z.number().int().nonnegative(),
  held_by_keep_last_bytes: z.number().int().nonnegative(),
  /** What earlier versions took before and after (after: once the removal is done). */
  earlier_bytes_before: z.number().int().nonnegative(),
  earlier_bytes_after: z.number().int().nonnegative(),
  max_bytes: z.number().int().nullable(),
  /** How far above `max_bytes` earlier versions still are because of protect and keep_last; 0 when within it. */
  over_budget_bytes: z.number().int().nonnegative(),
});
export type VersionsPurgeResponse = z.infer<typeof VersionsPurgeResponse>;

/**
 * GET /kn/v1/storage and GET /api/v1/knowledge/storage: what the sources use on disk, in bytes.
 * Knowledge measures; `held_by_citations` is Core's to fill (Knowledge cannot know what an answer
 * cites), from a dry-run purge with every protected version listed.
 */
export const StorageUsage = z.object({
  /** Text, pages and originals of each live source's current version. */
  current_versions: ByteCount,
  /** Earlier versions whose files are still kept (purged ones take nothing). */
  earlier_versions: ByteCount,
  held_by_citations: ByteCount.nullable().default(null),
  /** Files of deleted sources, kept for recovery until they are purged. */
  deleted_sources: ByteCount,
  /** The knowledge schema in Postgres; null when it was not cheap to ask. */
  database_bytes: z.number().int().nonnegative().nullable(),
  measured_at: z.string(),
});
export type StorageUsage = z.infer<typeof StorageUsage>;
