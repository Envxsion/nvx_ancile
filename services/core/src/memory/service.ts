/**
 * ------------------------------------------------------------------
 *  Title    |  Memory service
 *  Ref      |  DESIGN.md §6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one way memory is read and written: the editor's
 *           |  saves, the inbox's decisions, what capture learns after a
 *           |  turn, and the pack injected before every model call.
 *  How      |  Files in git (repo.ts) are the truth; the index
 *           |  (index.ts) is derived and refreshed after every write.
 *           |  A change capture wants to make becomes a proposal row
 *           |  first, then (if the policy says so) a commit, so every
 *           |  automatic change has an id, a reason and an Undo.
 *  Note     |  Capture runs after the answer is saved and never throws
 *           |  into the turn: a broken utility model means nothing is
 *           |  learned this time, not a failed reply.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type AutonomyTier,
  authorshipTrailers,
  type CompareRequest,
  type CompareResponse,
  type DeleteEntryRequest,
  type EditEntryRequest,
  type EntryChangeResponse,
  type EntryResolveRequest,
  type EntryStateRequest,
  type ExplainMemoryUsed,
  type HindsightResponse,
  type MemoryCommit,
  type MemoryFileContent,
  type MemoryFileList,
  type MemoryFile as MemoryFileSchema,
  type MemoryFileSummary,
  type MemoryKind,
  type MemoryPreview,
  type MemoryProposal,
  type MemoryProposalList,
  type MemoryStalenessResult,
  type MoveEntryRequest,
  type Part,
  type ProposalDecisionRequest,
  type ProposalScope,
  type PutMemoryFileResponse,
  parseAuthorship,
} from '@nvx/contracts';
import { MemoryConflict } from '@nvx/plugin-sdk';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { pathFor } from '../conductor/context';
import { claimKey } from '../efficiency/facts';
import type { EventBus } from '../events/bus';
import { logFor } from '../obs/logger';
import { injectionHit } from '../permissions/auto/floors';
import type { PrivacyPolicies } from '../privacy/policy';
import { SETTING, type SettingsStore } from '../settings';
import { type ThreadRepo, textOf } from '../threads/repo';
import {
  applyPolicy,
  asEntry,
  type CaptureCandidate,
  CorrectionDetection,
  checkDecision,
  contrast,
  correctionSignal,
  FailureLesson,
  failureEpisodes,
  formatNeighbours,
  lessonLocally,
  lessonText,
  ownWords,
  PROMPTS,
  ReconcileOutput,
  reconcileLocally,
  reversalSignal,
  reversalStatement,
  scrubPaths,
  staleStatement,
  topicSlug,
} from './capture';
import { extractCite, probeCite } from './citations';
import { EntryChanged, normaliseEntryText, type Reach, sectionForPath, verifyWrite, widens } from './entries';
import { entryView } from './entry-view';
import {
  COMPARE_CHARS,
  COMPARE_PROMPT,
  COMPARE_TOKENS,
  CompareResult,
  checkRubric,
  detectExample,
  differenceText,
  type ExampleDetection,
  exampleBlock,
  STANDARD_PROMPT,
  StandardRubric,
  standardPath,
  standardText,
} from './examples';
import { detectExplicit, explicitTarget } from './explicit';
import {
  addEntry,
  type EntryBlock,
  type EntryMeta,
  entries as entriesOf,
  entryIndex,
  keyCount,
  parseMemory,
  removeEntryAt,
  renderMemory,
  rewriteEntryAt,
  squash,
  supersedeEntry,
  updateEntry,
} from './format';
import {
  episodeVerified,
  findWatch,
  lapsed,
  laterSuccesses,
  needsSightings,
  SIGHTINGS_NEEDED,
  uncertaintyFor,
  watchExpiry,
} from './gates';
import { checkReview, condense, HINDSIGHT_PROMPT, HindsightReview, turnsOf } from './hindsight';
import { type IndexedEntry, indexFile, isGuideFile, type MemoryIndex, similarity, words } from './index';
import { indexPack } from './index-pack';
import {
  approxTokens,
  buildMemoryPack,
  CAPTURE_NOTE,
  type InjectFile,
  type MemoryPack,
  memoryBudget,
} from './inject';
import { ASKED_NOTE, fileLabel, globToRegExp, kindLabel, reversalOnly, summarise } from './labels';
import type { Utility, UtilityOutcome } from './llm';
import { type Embedder, Neighbours, type VectorStore } from './neighbours';
import {
  condensePassive,
  emptyLedger,
  IDLE_MS,
  type Ledger,
  type Mention,
  PASSIVE_MAX_ITEMS,
  PASSIVE_PROMPT,
  PassiveReview,
  parseLedger,
  passiveTurns,
  recordMention,
  SweepLimiter,
  statementsIn,
  worthAsking,
} from './passive';
import { retrievedPasses, retrievedScore } from './picked';
import type { ProposalStore } from './proposals';
import { KeyedQueue, Queue } from './queue';
import {
  formatCommitMessage,
  type GitMemoryProvider,
  MemoryMergeConflict,
  mergeFile,
  safeMemoryPath,
  scopeOf,
} from './repo';
import { mergeThreadScope, retireTask, type ScopeHost, TurnQueue } from './scopeOps';
import { parseScopePath, scopePath, withScopeCheck } from './scopes';
import { entryExists, entryGone, fileGone, supersededEntry } from './serviceErrors';
import { resolvePair, setState, stampStates, verifyStateWrite } from './state-ops';
import {
  applyPatch,
  contradictionNote,
  dayOf,
  injectable,
  type Origin,
  startingState,
  statePatch,
  statusOf,
} from './states';

/** Characters of the user's own words beyond which a message reads as a paste (DESIGN.md §6.3). */
const LONG_MESSAGE = 600;

const log = logFor('memory');

/** A change the person made by hand: named, so History never has to guess (RL1). */
const PERSON = authorshipTrailers({ author: 'person' });

/**
 * Who a proposal's commit names (RL1). An auto-applied one is the agent's own change; an
 * accepted one is the person's, with the agent that proposed it beside. Ids only. With no
 * run on the evidence (a thread-level capture) the author is `agent:memory` and no run is named.
 * TODO(phase-5): capture the answering model on evidence so Ancile-Model is filled.
 */
export function proposalAuthorship(p: MemoryProposal, auto: boolean): Record<string, string> {
  const ev = p.evidence.find((e) => e.run_id) ?? p.evidence[0];
  const run = ev?.run_id ?? null;
  const model = ev?.model_id ?? null;
  return auto
    ? authorshipTrailers({ run, author: `agent:${run ?? 'memory'}`, model })
    : authorshipTrailers({ run, author: 'person', model, proposedByRun: run });
}

export type MemoryConfig = z.infer<typeof MemoryFileSchema>;
export type CaptureMode = MemoryConfig['capture'];
type TypeSpec = MemoryConfig['types'][string];

/** config/memory.yaml as shipped, for when no file is loaded (tests, a bare build). */
export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
  version: 1,
  budget: { share_of_context: 0.08, max_tokens: 4000 },
  capture: 'auto_confident',
  remote: null,
  types: {
    agents: { path: 'AGENTS.md', scope: 'global', priority: 100, budget_share: 0.25, auto_apply: null },
    user: { path: 'USER.md', scope: 'user', priority: 90, budget_share: 0.25, auto_apply: 0.85 },
    projects: {
      path: 'PROJECTS/{notebook}.md',
      scope: 'notebook',
      priority: 80,
      budget_share: 0.3,
      auto_apply: 0.85,
    },
    failures: {
      path: 'FAILURES/*.md',
      scope: 'retrieved',
      priority: 60,
      budget_share: 0.12,
      auto_apply: 0,
      top_k: 5,
    },
    standards: {
      path: 'STANDARDS/*.md',
      scope: 'retrieved',
      priority: 55,
      budget_share: 0.1,
      auto_apply: null,
      top_k: 3,
    },
    models: { path: 'MODELS/{model}.md', scope: 'model', priority: 50, budget_share: 0.08, auto_apply: 0.9 },
    threads: {
      path: 'THREADS/{thread}.md',
      scope: 'thread',
      priority: 85,
      budget_share: 0.1,
      auto_apply: 0.9,
    },
    tasks: { path: 'TASKS/{task}.md', scope: 'task', priority: 88, budget_share: 0.1, auto_apply: 0.9 },
  },
};

export interface NotebookInfo {
  id: string;
  slug: string;
  title: string;
}

export interface MemoryServiceDeps {
  /** RF1b: claims (efficiency/facts.ts claimKey) that a request must not carry yet: lessons not applying often enough. */
  hiddenEntries?: (notebookId: string | null) => Promise<Set<string>>;
  /** C2: memory learning is background work: it waits here while memory is low (guard/). Absent: no wait. */
  guardWait?: () => Promise<void>;
  provider: GitMemoryProvider;
  index: MemoryIndex;
  proposals: ProposalStore;
  config: MemoryConfig;
  /** The person, for edits made in the editor. */
  user: { name: string; email: string };
  settings?: SettingsStore;
  /**
   * R1 (GR3): the autonomy tier of the thread or notebook a candidate came from (permissions/tiers.ts). Manual
   * proposes everything; Auto applies on its own (outside facts only once the injection check clears them).
   * Absent: Balanced, as before.
   */
  autonomyOf?: (q: { threadId: string | null; notebookId: string | null }) => Promise<AutonomyTier>;
  bus?: EventBus;
  /**
   * HO2b: a proposal that came from a run, for the run's task state (the proposal id, and the note and commit
   * when it was applied). The state never writes memory: it only remembers that the run proposed it.
   */
  onRunProposal?: (e: {
    runId: string;
    proposalId: string;
    targetPath: string;
    commit: string | null;
    applied: boolean;
  }) => Promise<unknown> | undefined;
  utility?: Utility;
  threads?: Pick<ThreadRepo, 'messages' | 'getMessage' | 'getThread'>;
  notebook?: (id: string) => Promise<NotebookInfo | null>;
  /**
   * M6: every notebook with whether it is private, to tell whose a PROJECTS file is. Without it
   * a notebook's file is not marked and nothing is treated as private; if it throws, the file is
   * treated as private, the safe side.
   */
  notebooks?: () => Promise<(NotebookInfo & { private: boolean })[]>;
  /** The clock, so watch items can be aged in tests. */
  now?: () => Date;
  /** Private notebooks: may passive memory learn here, and must it use a model on this machine? */
  privacy?: Pick<PrivacyPolicies, 'resolve'>;
  /**
   * How long a thread is quiet before it is looked at for things said in passing, in
   * milliseconds. 0 turns the timer off (tests call passiveSweep themselves). Default: IDLE_MS.
   */
  idleMs?: number;
  embedder?: Embedder | null;
  vectors?: VectorStore | null;
  batchCapture?: boolean;
  /**
   * M10: the folder whose files entries may cite (the project folder), for staleness from files. Null or
   * absent: nothing is cited and no entry goes stale because of a file.
   */
  workFolder?: () => Promise<string | null>;
}

/** What the conductor hands over after a turn. */
export interface TurnRecord {
  threadId: string;
  notebookId: string | null;
  userMessageId: string;
  assistantMessageId: string;
  runId: string;
  parts: Part[];
}

export interface PackRequest {
  notebookId: string | null;
  modelId: string;
  contextWindow: number;
  /** The current request, for picking relevant lessons. */
  query: string;
  /**
   * CA2: only the notes that do not depend on the question ('pinned'), or only
   * those ranked for it ('ranked'). Absent: both, as one block.
   */
  part?: 'pinned' | 'ranked';
  /**
   * TX1b (Saver): above this many tokens the pinned part is sent as a one-line index, except the person's
   * own notes, which stay whole. Absent: the pack as before.
   */
  index?: { over: number };
  /**
   * Whether memory may be written from this thread's scope. False: the one-line capture note is left
   * out, so the model is never told Ancile saves things it will not. Absent: allowed (a preview).
   */
  memoryWrite?: boolean;
  threadId?: string | null;
  taskId?: string | null;
  compile?: import('../context-compiler/memory').PackCompile | undefined;
  picked?: ReadonlyMap<string, number> | undefined;
}

/** {model} in a path: the model id with "/" replaced by "__". */
export const modelSlug = (id: string) => id.replace(/[/\\:]/g, '__');

const today = () => new Date().toISOString().slice(0, 10);

/** Entry text that cannot break the file: one line, no comment markers. */
export function cleanEntry(text: string): string {
  return text
    .replace(/<!--|-->/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

/** A key for an entry that needs one of its own: a ulid's tail, as capture mints them. */
const freshKey = () => ulid().slice(-8).toLowerCase();

export class MemoryService {
  private privacy: MemoryServiceDeps['privacy'];
  private readonly decisions = new KeyedQueue();
  private readonly filing = new Queue();
  private lastCitationCheck = 0;

  private readonly near: Neighbours;
  private readonly queue = new TurnQueue<TurnRecord>(
    (t) => this.capture(t),
    (err, id) => log.warn({ err, thread_id: id }, 'memory capture failed'),
  );

  constructor(private readonly deps: MemoryServiceDeps) {
    this.privacy = deps.privacy;
    this.near = new Neighbours(deps.embedder ?? null, undefined, undefined, deps.vectors ?? null);
  }

  /** Where private-notebook rules come from; set once the privacy policies exist (and by tests). */
  setPrivacy(privacy: MemoryServiceDeps['privacy']): void {
    this.privacy = privacy;
  }

  get provider() {
    return this.deps.provider;
  }

  /** Create the repository, write what onboarding was told, index everything. */
  async start(): Promise<void> {
    await this.deps.provider.ensure();
    await this.seedAbout().catch((err) => log.warn({ err }, 'could not write the onboarding note to memory'));
    await this.deps.index.rebuild();
    // M10: entries that were here before states existed are stamped once, in one commit. A fault here
    // never stops start-up: an unstamped entry reads as confirmed anyway.
    await this.migrateStates().catch((err) =>
      log.warn({ err }, 'could not mark existing memory as confirmed'),
    );
    await this.checkCitations().catch((err) => log.warn({ err }, 'could not check the files memory cites'));
  }

  private async seedAbout(): Promise<void> {
    const s = this.deps.settings;
    if (!s) return;
    const about = await s.get<string>(SETTING.memoryAbout);
    if (!about?.trim() || (await s.get<boolean>('memory.about.written'))) return;
    const meta = {
      m: ulid().slice(-8).toLowerCase(),
      src: 'onboarding',
      at: today(),
      ...statePatch({ state: 'confirmed', label: 'you' }),
    };
    // start() indexes everything next, so there is nothing to refresh here.
    await this.deps.provider.update(
      'USER.md',
      ({ content }) =>
        renderMemory(addEntry(parseMemory(content ?? '# About me\n'), 'About', cleanEntry(about), meta)),
      formatCommitMessage({
        scope: 'user',
        summary: 'what you said about yourself at setup',
        body: [],
        trailers: PERSON,
      }),
      this.deps.user,
    );
    await s.set('memory.about.written', true);
  }

  async captureMode(): Promise<CaptureMode> {
    const set = await this.deps.settings?.get<CaptureMode>(SETTING.memoryCapture).catch(() => undefined);
    return set ?? this.deps.config.capture;
  }

  async setCaptureMode(mode: CaptureMode): Promise<void> {
    await this.deps.settings?.set(SETTING.memoryCapture, mode);
  }

  typeOf(path: string): { name: string; spec: TypeSpec } | null {
    for (const [name, spec] of Object.entries(this.deps.config.types))
      if (globToRegExp(spec.path).test(path)) return { name, spec };
    return null;
  }

  private kindOf(path: string): MemoryKind {
    const n = this.typeOf(path)?.name;
    return n === 'agents' || n === 'user' || n === 'projects' || n === 'failures' || n === 'models'
      ? n
      : 'other';
  }

  /* ---- Files ----------------------------------------------------------------- */

  async files(): Promise<MemoryFileList> {
    await this.checkCitationsSoon();
    const listed = await this.deps.provider.list();
    const books = await this.notebookList();
    return {
      head: await this.deps.provider.head(),
      items: listed.map((f) => {
        const ix = this.deps.index.file(f.path);
        const t = this.typeOf(f.path);
        const notebook = this.notebookOf(f.path, books);
        return {
          path: f.path,
          kind: this.kindOf(f.path),
          title: ix?.title ?? f.path.replace(/\.md$/, ''),
          version: f.version,
          updated_at: f.updatedAt,
          bytes: f.bytes,
          entries: ix?.entries.filter((e) => !e.superseded).length ?? 0,
          auto: !!t && t.spec.auto_apply !== null && !isGuideFile(f.path),
          ...(notebook !== undefined && { notebook }),
        };
      }),
    };
  }

  /** The notebooks, or null when the lookup is missing, or `'failed'` when it threw (treated as private). */
  private async notebookList(): Promise<(NotebookInfo & { private: boolean })[] | null | 'failed'> {
    if (!this.deps.notebooks) return null;
    return this.deps.notebooks().catch((err) => {
      log.warn({ err }, 'could not look up the notebooks to tell whose memory files are private');
      return 'failed' as const;
    });
  }

  /**
   * The notebook files the backup may push: those of notebooks that are not private. Null when there is
   * no lookup (nothing is held back). Throws when the lookup failed: a push that cannot tell waits.
   */
  async shareableFiles(): Promise<string[] | null> {
    const books = await this.notebookList();
    if (books === null) return null;
    if (books === 'failed') throw new Error('The notebooks could not be read.');
    return books.filter((n) => !n.private).map((n) => `PROJECTS/${n.slug}.md`);
  }

  /**
   * Whose a notebook's file is. Undefined when that cannot be told (no lookup); a file whose
   * notebook is gone, or a lookup that failed, counts as private: the safe side of sharing.
   */
  private notebookOf(
    path: string,
    books: Awaited<ReturnType<MemoryService['notebookList']>>,
  ): MemoryFileSummary['notebook'] | undefined {
    if (!/^PROJECTS\/[^/]+\.md$/.test(path)) return null;
    if (books === null) return undefined;
    const gone = { id: null, title: null, private: true, gone: true };
    if (books === 'failed') return gone;
    const nb = books.find((n) => `PROJECTS/${n.slug}.md` === path);
    return nb ? { id: nb.id, title: nb.title, private: nb.private, gone: false } : gone;
  }

  async file(path: string, version?: string): Promise<MemoryFileContent> {
    const r = await this.deps.provider.read(path, version);
    const ix = indexFile(path, r.content, r.version);
    return {
      path: ix.path,
      content: r.content,
      version: r.version,
      entries: ix.entries.map((e) => entryView(e)),
    };
  }

  async save(
    path: string,
    req: { content: string; base_sha: string | null; message?: string | undefined },
  ): Promise<PutMemoryFileResponse> {
    try {
      const r = await this.deps.provider.writeDetailed({
        path,
        content: req.content,
        baseVersion: req.base_sha,
        message: formatCommitMessage({
          scope: scopeOf(path),
          summary: req.message?.trim() || 'edited by hand',
          body: [],
          trailers: PERSON,
        }),
        author: this.deps.user,
      });
      if (r.changed) await this.deps.index.refresh(path);
      return r;
    } catch (err) {
      if (err instanceof MemoryMergeConflict) {
        throw new AncileError({
          code: 'memory.conflict',
          title: 'This file changed while you were editing it',
          hint: 'Both versions are shown. Keep the lines you want, then save again.',
          status: 409,
          errorClass: 'permanent',
          context: {
            path: err.path,
            base: err.baseVersion,
            current: err.currentVersion,
            current_content: err.currentContent,
            merged_with_markers: err.mergedWithMarkers,
          },
        });
      }
      if (err instanceof MemoryConflict) {
        throw new AncileError({
          code: 'memory.conflict',
          title: 'This file changed while you were editing it',
          hint: 'Reload the file and make your change again.',
          status: 409,
          errorClass: 'permanent',
        });
      }
      throw err;
    }
  }

  private commitView(c: {
    version: string;
    at: string;
    author: string;
    message: string;
    body?: string;
  }): MemoryCommit {
    const body = c.body ?? '';
    const op = /^Ancile-Op: (edit|move|delete|state|resolve|migrate-states|staleness)$/m.exec(body)?.[1] as
      | NonNullable<MemoryCommit['op']>
      | undefined;
    const from = /^Ancile-From: (.+)$/m.exec(body)?.[1];
    const to = /^Ancile-To: (.+)$/m.exec(body)?.[1];
    return {
      sha: c.version,
      at: c.at,
      author: c.author,
      summary: c.message,
      body,
      automatic: c.author === this.deps.provider.author.name,
      proposal_id: /Ancile-Proposal: (mpr_[0-9A-Z]+)/.exec(body)?.[1] ?? null,
      authorship: parseAuthorship(body),
      op: op ?? null,
      moved: op === 'move' && from && to ? { from: from.trim(), to: to.trim() } : null,
    };
  }

  async history(path: string, limit = 50): Promise<MemoryCommit[]> {
    const p = safeMemoryPath(path);
    return (await this.deps.provider.log(['--', p], limit)).map((c) => this.commitView(c));
  }

  async log(limit = 50): Promise<MemoryCommit[]> {
    return (await this.deps.provider.log([], limit)).map((c) => this.commitView(c));
  }

  async diff(a: string, b: string, path?: string): Promise<string> {
    return this.deps.provider.diff(a, b, path);
  }

  /** What a single commit changed. */
  async commitDiff(sha: string, path?: string): Promise<{ a: string; patch: string }> {
    const parent = await this.deps.provider.parentOf(sha);
    if (!parent) return { a: sha, patch: '' };
    return { a: parent, patch: await this.deps.provider.diff(parent, sha, path) };
  }

  /**
   * Delete a memory file. AGENTS.md, USER.md and the guide files stay: every
   * pack is built around them. The commit can be reverted from History.
   */
  async remove(path: string): Promise<{ version: string }> {
    // Case-blind: on Windows and macOS "user.md" is the same file as USER.md.
    const lower = path.toLowerCase();
    if (lower === 'agents.md' || lower === 'user.md' || isGuideFile(path))
      throw new AncileError({
        code: 'memory.protected',
        title: `${path} can't be deleted`,
        hint: 'Every answer is built around it. Edit it instead, or clear the entries you no longer want.',
        status: 409,
        errorClass: 'permanent',
      });
    const r = await this.deps.provider.remove(
      path,
      formatCommitMessage({ scope: scopeOf(path), summary: 'deleted by hand', body: [], trailers: {} }),
      this.deps.user,
    );
    await this.deps.index.refresh(path);
    await this.withdrawAbout(path, { all: true }).catch(() => undefined);
    return r;
  }

  async revert(sha: string): Promise<{ version: string }> {
    const files = await this.deps.provider.filesOf(sha);
    const r = await this.deps.provider.revert(sha, this.deps.user);
    for (const f of files) if (f.endsWith('.md')) await this.deps.index.refresh(f);
    // A proposal whose change was just reverted is no longer in effect.
    for (const p of await this.deps.proposals.withCommit(sha))
      if (p.commit_sha === sha) await this.deps.proposals.update(p.id, { status: 'undone', decided: true });
    return r;
  }

  /* ---- One entry, by hand (M6) ------------------------------------------------ */

  /** A path for an entry call: a safe one, in the case the file really has, and never a guide. */
  private entryPath(p: string): string {
    const path = safeMemoryPath(p);
    if (isGuideFile(path))
      throw new AncileError({
        code: 'memory.protected',
        title: `${path} is a guide, not memory`,
        hint: 'Guide files explain the folder and hold no entries.',
        status: 409,
        errorClass: 'permanent',
      });
    const lower = path.toLowerCase();
    return this.deps.index.paths().find((x) => x.toLowerCase() === lower) ?? path;
  }

  /**
   * Both wordings of an entry that changed since it was read. For an edit that could not be merged
   * `markers` holds the entry with conflict markers; `now_by` says whether NVX Ancile or a person
   * saved the file last.
   */
  private async entryConflict(info: EntryChanged['info'], base: string | null): Promise<AncileError> {
    const last = (await this.deps.provider.log(['--', info.path], 1).catch(() => []))[0];
    const nowBy = last ? (last.author === this.deps.provider.author.name ? 'ancile' : 'you') : null;
    const text = {
      edit: [
        'This entry changed while you were editing it',
        'Both wordings are shown. Keep one, or combine them, then save again.',
      ],
      move: [
        'This entry changed before you moved it',
        'Check the new wording, then move it anyway or keep it where it is.',
      ],
      delete: [
        'This entry changed before you removed it',
        'Check the new wording, then remove it anyway or keep it.',
      ],
      proposal: [
        'That entry changed since this was suggested',
        'The suggestion now shows how the entry reads today. Keep it again to replace that, or turn it down.',
      ],
    }[info.op] as [string, string];
    return new AncileError({
      code: 'memory.conflict',
      title: text[0],
      hint: text[1],
      status: 409,
      errorClass: 'permanent',
      context: {
        path: info.path,
        base,
        current: info.version ?? 'uncommitted',
        current_content: info.content,
        merged_with_markers: info.markers,
        entry: {
          op: info.op,
          key: info.key,
          occurrence: info.occurrence,
          was: info.was,
          now: info.now ?? '',
          yours: info.yours,
          now_by: nowBy,
        },
      },
    });
  }

  /** The commit is made; bring the index, the inbox and other windows up to date. */
  private async entryWritten(
    op: 'edit' | 'move' | 'delete',
    path: string,
    toPath: string | null,
    askedKey: string,
    key: string,
    commit: string,
  ): Promise<void> {
    for (const p of toPath ? [path, toPath] : [path]) await this.deps.index.refresh(p);
    // A suggestion about this entry is out of date now: the person changed it themselves.
    await this.withdrawAbout(path, { key: askedKey }).catch(() => undefined);
    await this.deps.bus
      ?.publish({
        type: 'memory.entry.edited',
        op,
        path,
        ...(toPath && { to_path: toPath }),
        key,
        commit_sha: commit,
      })
      .catch(() => undefined);
  }

  /**
   * Edit one entry's wording. Inside the write queue it is looked up by key, compared with the
   * wording the person saw, and rewritten alone: every other line keeps its bytes. The entry is
   * stamped with its key (`m:`) the first time, so nothing that points at it loses it.
   */
  async editEntry(req: EditEntryRequest): Promise<EntryChangeResponse> {
    const path = this.entryPath(req.path);
    const text = normaliseEntryText(req.text);
    const st = { key: req.key, merged: false, minted: false };
    try {
      const r = await this.deps.provider.update(
        path,
        async ({ content, version }) => {
          if (content === null) throw fileGone(path);
          const doc = parseMemory(content);
          const at = entryIndex(doc, req.key, req.occurrence);
          const e = at < 0 ? undefined : (doc.blocks[at] as EntryBlock);
          if (!e) throw entryGone(path, req.key);
          if (e.superseded) throw supersededEntry();
          let next = text;
          if (squash(e.text) !== squash(req.text_was)) {
            // It changed since the person looked: the same words are nothing to do, line-level
            // changes that do not touch each other are merged, anything else is theirs to settle.
            if (squash(e.text) === squash(text)) return null;
            const m = await mergeFile(`${e.text}\n`, `${req.text_was}\n`, `${text}\n`);
            if (!m.clean)
              throw new EntryChanged({
                op: 'edit',
                path,
                key: req.key,
                occurrence: req.occurrence,
                was: req.text_was,
                now: e.text,
                yours: text,
                version,
                content,
                markers: m.text.replace(/\n$/, ''),
              });
            next = normaliseEntryText(m.text);
            st.merged = true;
          }
          if (entriesOf(doc).some((o) => o !== e && squash(o.text) === squash(next))) throw entryExists(path);
          st.minted = keyCount(doc, req.key) > 1;
          st.key = st.minted ? freshKey() : (e.meta.m ?? e.key);
          const meta: EntryMeta = {
            ...e.meta,
            m: st.key,
            at: this.now().toISOString().slice(0, 10),
            by: 'you',
            ed: this.now().toISOString(),
            ...statePatch({ state: 'confirmed', label: 'you', why: null }),
          };
          // A new wording is looked at afresh: the file it cites is read again.
          const folder = await this.deps.workFolder?.().catch(() => null);
          const cite = folder ? await extractCite(folder, next).catch(() => null) : null;
          Object.assign(meta, statePatch({ cites: cite }));
          for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k];
          const out = renderMemory(rewriteEntryAt(doc, at, next, meta));
          verifyWrite(doc, out, { kind: 'rewrite', index: at, key: st.key, text: next });
          return out;
        },
        () =>
          formatCommitMessage({
            scope: scopeOf(path),
            summary: `edit entry: ${summarise(text)}`,
            body: [
              'Changed by hand.',
              ...(st.merged ? ['A change made meanwhile was merged in.'] : []),
              ...(st.minted ? [`Key: ${req.key} -> ${st.key}`] : []),
            ],
            trailers: { ...PERSON, 'Ancile-Op': 'edit', 'Ancile-Entry': st.key },
          }),
        this.deps.user,
      );
      if (r.changed) await this.entryWritten('edit', path, null, req.key, st.key, r.version);
      return {
        version: r.version,
        path,
        key: r.changed ? st.key : req.key,
        from_path: null,
        merged: r.changed && st.merged,
        changed: r.changed,
      };
    } catch (err) {
      if (err instanceof EntryChanged) throw await this.entryConflict(err.info, req.base_sha);
      throw err;
    }
  }

  /**
   * M10: the person settles an entry (confirm it, dispute it against another, mark it stale or refuted, say
   * another entry replaces it). One commit; Undo is POST /memory/revert with the version. Only a person's
   * request reaches here: no tool call writes a state.
   */
  async setEntryState(req: EntryStateRequest): Promise<EntryChangeResponse> {
    const path = this.entryPath(req.path);
    const st = { key: req.key, text: '' };
    try {
      const r = await this.deps.provider.update(
        path,
        ({ content }) => {
          if (content === null) throw fileGone(path);
          const doc = parseMemory(content);
          const at = entryIndex(doc, req.key, req.occurrence);
          const e = at < 0 ? undefined : doc.blocks[at];
          if (e?.kind !== 'entry') throw entryGone(path, req.key);
          if (squash(e.text) !== squash(req.text_was))
            throw new EntryChanged({
              op: 'edit',
              path,
              key: req.key,
              occurrence: req.occurrence,
              was: req.text_was,
              now: e.text,
              yours: e.text,
              version: null,
              content,
              markers: '',
            });
          st.text = e.text;
          st.key = e.meta.m ?? e.key;
          const next = setState(doc, {
            key: req.key,
            occurrence: req.occurrence,
            state: req.state,
            ...(req.against && { against: req.against }),
            ...(req.valid_to !== undefined && { validTo: req.valid_to }),
            ...(req.valid_from !== undefined && { validFrom: req.valid_from }),
            today: dayOf(this.now()),
          });
          const out = renderMemory(next);
          verifyStateWrite(doc, out);
          return out;
        },
        () =>
          formatCommitMessage({
            scope: scopeOf(path),
            summary: `mark ${req.state === 'superseded' ? 'replaced' : req.state}: ${summarise(st.text)}`,
            body: [`Marked ${req.state} by hand.`],
            trailers: { ...PERSON, 'Ancile-Op': 'state', 'Ancile-Entry': st.key, 'Ancile-State': req.state },
          }),
        this.deps.user,
      );
      if (r.changed) await this.entryWritten('edit', path, null, req.key, st.key, r.version);
      return { version: r.version, path, key: st.key, from_path: null, merged: false, changed: r.changed };
    } catch (err) {
      if (err instanceof EntryChanged) throw await this.entryConflict(err.info, req.base_sha);
      throw err;
    }
  }

  /**
   * M10: a new entry against an old one; the person chose. `new` supersedes the old (struck, in Superseded, linked
   * to the new); `old` refutes the new (kept where it is, linked to the one that held). Nothing is dropped:
   * History keeps both.
   */
  async resolveEntry(req: EntryResolveRequest): Promise<EntryChangeResponse> {
    const path = this.entryPath(req.path);
    const st = { key: req.key, text: '' };
    try {
      const r = await this.deps.provider.update(
        path,
        ({ content }) => {
          if (content === null) throw fileGone(path);
          const doc = parseMemory(content);
          const at = entryIndex(doc, req.key, req.occurrence);
          const e = at < 0 ? undefined : (doc.blocks[at] as EntryBlock);
          if (!e) throw entryGone(path, req.key);
          if (squash(e.text) !== squash(req.text_was))
            throw new EntryChanged({
              op: 'edit',
              path,
              key: req.key,
              occurrence: req.occurrence,
              was: req.text_was,
              now: e.text,
              yours: e.text,
              version: null,
              content,
              markers: '',
            });
          st.text = e.text;
          st.key = e.meta.m ?? e.key;
          const out = renderMemory(
            resolvePair(doc, {
              key: req.key,
              occurrence: req.occurrence,
              against: req.against,
              holds: req.holds,
              today: dayOf(this.now()),
            }),
          );
          verifyStateWrite(doc, out);
          return out;
        },
        () =>
          formatCommitMessage({
            scope: scopeOf(path),
            summary: `${req.holds === 'new' ? 'new entry holds' : 'old entry holds'}: ${summarise(st.text)}`,
            body: [
              req.holds === 'new'
                ? 'You chose the new entry; the one it contradicted is kept as an earlier belief.'
                : 'You chose the old entry; the new one is marked refuted.',
            ],
            trailers: {
              ...PERSON,
              'Ancile-Op': 'resolve',
              'Ancile-Entry': st.key,
              'Ancile-Against': req.against,
            },
          }),
        this.deps.user,
      );
      if (r.changed) await this.entryWritten('edit', path, null, req.key, st.key, r.version);
      return { version: r.version, path, key: st.key, from_path: null, merged: false, changed: r.changed };
    } catch (err) {
      if (err instanceof EntryChanged) throw await this.entryConflict(err.info, req.base_sha);
      throw err;
    }
  }

  /**
   * M10 migration: every entry that has no state written becomes confirmed, "you said it", in ONE commit
   * across all files, so one Undo puts every file back. Safe to run again: stamped entries are left alone.
   */
  async migrateStates(): Promise<{ version: string | null; stamped: number }> {
    const files = (await this.deps.provider.list()).map((f) => f.path).filter((p) => !isGuideFile(p));
    let stamped = 0;
    const r = await this.deps.provider.writeMany(
      files,
      (cur) => {
        stamped = 0;
        const out = new Map<string, string>();
        for (const [path, text] of cur) {
          if (text === null) continue;
          const before = parseMemory(text);
          const res = stampStates(before);
          if (!res.stamped) continue;
          const written = renderMemory(res.doc);
          verifyStateWrite(before, written);
          stamped += res.stamped;
          out.set(path, written);
        }
        return out;
      },
      () =>
        formatCommitMessage({
          scope: 'memory',
          summary: `mark ${stamped} ${stamped === 1 ? 'entry' : 'entries'} as confirmed`,
          body: [
            'Every entry that was already in memory is marked confirmed and labelled as yours, so nothing changes in what is used.',
          ],
          trailers: { ...authorshipTrailers({ author: 'service:core' }), 'Ancile-Op': 'migrate-states' },
        }),
      this.deps.provider.author,
    );
    if (r.changed.length) for (const p of r.changed) await this.deps.index.refresh(p);
    return { version: r.changed.length ? r.version : null, stamped };
  }

  /** checkCitations at most once a minute (opening Memory and every request ask); a fault never stops either. */
  private async checkCitationsSoon(): Promise<void> {
    if (!this.deps.workFolder || this.now().getTime() - this.lastCitationCheck <= 60_000) return;
    this.lastCitationCheck = this.now().getTime();
    await this.checkCitations().catch(() => undefined);
  }

  /**
   * M10: entries that cite a file go stale when the file changed or was deleted; a renamed file is
   * followed. Reads the folder's files and git history; writes (one commit, trailers only) only if
   * something moved. Never un-stales anything: that is the person's call.
   */
  async checkCitations(): Promise<MemoryStalenessResult> {
    const none = { checked: 0, stale: 0, followed: 0, version: null };
    const folder = await this.deps.workFolder?.().catch(() => null);
    if (!folder) return none;
    const probes = new Map<string, Awaited<ReturnType<typeof probeCite>>>();
    for (const path of this.deps.index.paths()) {
      for (const e of this.deps.index.file(path)?.entries ?? []) {
        const c = statusOf(e).cites;
        if (!c || e.superseded) continue;
        const k = `${c.path}\0${c.hash}`;
        if (!probes.has(k)) probes.set(k, await probeCite(folder, c));
      }
    }
    const counts = { checked: probes.size, stale: 0, followed: 0 };
    const files = this.deps.index
      .paths()
      .filter((p) => this.deps.index.file(p)?.entries.some((e) => !e.superseded && statusOf(e).cites));
    if (!files.length) return { ...counts, version: null };
    const r = await this.deps.provider.writeMany(
      files,
      (cur) => {
        counts.stale = 0;
        counts.followed = 0;
        const out = new Map<string, string>();
        for (const [path, text] of cur) {
          if (text === null) continue;
          const before = parseMemory(text);
          let doc = before;
          let touched = false;
          for (let i = 0; i < doc.blocks.length; i++) {
            const b = doc.blocks[i];
            if (b?.kind !== 'entry' || b.superseded) continue;
            const s = statusOf(b);
            if (!s.cites) continue;
            const pr = probes.get(`${s.cites.path}\0${s.cites.hash}`);
            if (!pr || pr.kind === 'same' || pr.kind === 'unknown') continue;
            if (s.state === 'refuted' || s.state === 'stale') {
              // Already out of every request. A rename can still be followed so the path stays true.
              if (pr.kind !== 'renamed') continue;
            }
            const patch =
              pr.kind === 'deleted'
                ? statePatch({ state: 'stale', why: 'file_deleted' })
                : pr.kind === 'changed'
                  ? statePatch({
                      state: 'stale',
                      why: 'file_changed',
                      cites: { path: s.cites.path, hash: pr.hash },
                    })
                  : statePatch({
                      cites: { path: pr.path, hash: pr.hash },
                      ...(pr.changed && { state: 'stale', why: 'file_changed' }),
                    });
            // Only the trailer changes: the words keep their bytes.
            const meta = applyPatch({ ...b.meta, m: b.meta.m ?? b.key }, patch);
            doc = rewriteEntryAt(doc, i, b.text, meta);
            touched = true;
            if (pr.kind === 'renamed') counts.followed++;
            if (pr.kind !== 'renamed' || pr.changed) counts.stale++;
          }
          if (!touched) continue;
          const written = renderMemory(doc);
          verifyStateWrite(before, written);
          out.set(path, written);
        }
        return out;
      },
      () =>
        formatCommitMessage({
          scope: 'memory',
          summary: `${counts.stale} ${counts.stale === 1 ? 'entry' : 'entries'} out of date after file changes`,
          body: ['A file that memory cites changed, moved or was deleted since the entry was written.'],
          trailers: { ...authorshipTrailers({ author: 'service:core' }), 'Ancile-Op': 'staleness' },
        }),
      this.deps.provider.author,
    );
    for (const p of r.changed) await this.deps.index.refresh(p);
    return { ...counts, version: r.changed.length ? r.version : null };
  }

  /** Take one entry out of its file, in a commit of its own (History keeps it, so Undo brings it back). */
  async removeEntry(req: DeleteEntryRequest): Promise<EntryChangeResponse> {
    const path = this.entryPath(req.path);
    const st = { text: '' };
    try {
      const r = await this.deps.provider.update(
        path,
        ({ content, version }) => {
          if (content === null) throw fileGone(path);
          const doc = parseMemory(content);
          const at = entryIndex(doc, req.key, req.occurrence);
          const e = at < 0 ? undefined : (doc.blocks[at] as EntryBlock);
          if (!e) throw entryGone(path, req.key);
          st.text = e.text;
          if (squash(e.text) !== squash(req.text_was))
            throw new EntryChanged({
              op: 'delete',
              path,
              key: req.key,
              occurrence: req.occurrence,
              was: req.text_was,
              now: e.text,
              yours: '',
              version,
              content,
              markers: '',
            });
          const out = renderMemory(removeEntryAt(doc, at));
          verifyWrite(doc, out, { kind: 'remove', index: at });
          return out;
        },
        () =>
          formatCommitMessage({
            scope: scopeOf(path),
            summary: `remove entry: ${summarise(st.text)}`,
            body: ['Removed by hand. History keeps it, so Undo brings it back.'],
            trailers: { ...PERSON, 'Ancile-Op': 'delete', 'Ancile-Entry': req.key },
          }),
        this.deps.user,
      );
      if (r.changed) await this.entryWritten('delete', path, null, req.key, req.key, r.version);
      return { version: r.version, path, key: req.key, from_path: null, merged: false, changed: r.changed };
    } catch (err) {
      if (err instanceof EntryChanged) throw await this.entryConflict(err.info, req.base_sha);
      throw err;
    }
  }

  /**
   * Move one entry to another memory file, in ONE commit that touches both: a revert of it puts
   * both files back together, and a git refusal leaves both as they were. The key travels with
   * the entry. Leaving a private notebook's file for any other asks first (`confirm_wider`).
   */
  async moveEntry(req: MoveEntryRequest): Promise<EntryChangeResponse> {
    const from = this.entryPath(req.path);
    const to = this.entryPath(req.to_path);
    if (to === from)
      throw new AncileError({
        code: 'memory.invalid_entry',
        title: 'That entry is already in that file',
        hint: 'Pick another file to move it to.',
        status: 422,
        errorClass: 'permanent',
      });
    if (!this.typeOf(to))
      throw new AncileError({
        code: 'memory.file_unknown',
        title: `${req.to_path} is not a memory file`,
        hint: 'Choose USER.md, AGENTS.md, a notebook file under PROJECTS, or a topic under FAILURES.',
        status: 400,
        errorClass: 'permanent',
      });
    // A notebook that is gone has nobody to read what is put in its file.
    const books = await this.notebookList();
    const target = this.notebookOf(to, books);
    if (target?.gone)
      throw new AncileError({
        code: 'memory.notebook_gone',
        title: 'That notebook no longer exists',
        hint: 'Choose another file. Nothing is written.',
        status: 409,
        errorClass: 'permanent',
        context: { path: to },
      });
    if (!(await this.deps.provider.exists(to))) throw fileGone(to);
    const source = this.notebookOf(from, books);
    const reach: Reach = source?.private ? 'private' : 'notebook';
    if (widens(reach, from, to) && !req.confirm_wider)
      throw new AncileError({
        code: 'memory.move_widens',
        title: "This would share a private notebook's entry more widely",
        hint: `Moving it to ${fileLabel(to)} lets other notebooks use it, including ones that use models off this computer. Confirm to move it.`,
        status: 409,
        errorClass: 'permanent',
        context: { from, to },
      });

    const st = { key: req.key, minted: false, text: '' };
    try {
      const r = await this.deps.provider.writeMany(
        [from, to],
        async (cur) => {
          const fromText = cur.get(from);
          const toText = cur.get(to);
          if (fromText == null) throw fileGone(from);
          if (toText == null) throw fileGone(to);
          const fdoc = parseMemory(fromText);
          const at = entryIndex(fdoc, req.key, req.occurrence);
          const e = at < 0 ? undefined : (fdoc.blocks[at] as EntryBlock);
          if (!e) throw entryGone(from, req.key);
          if (e.superseded) throw supersededEntry();
          st.text = e.text;
          if (squash(e.text) !== squash(req.text_was))
            throw new EntryChanged({
              op: 'move',
              path: from,
              key: req.key,
              occurrence: req.occurrence,
              was: req.text_was,
              now: e.text,
              yours: '',
              version: null,
              content: fromText,
              markers: '',
            });
          const tdoc = parseMemory(toText);
          if (entriesOf(tdoc).some((o) => squash(o.text) === squash(e.text))) throw entryExists(to);
          // The key travels. Two lines sharing it in the source, or a different entry already
          // using it in the target, would leave it ambiguous: this one gets a fresh key.
          const own = e.meta.m ?? e.key;
          st.key = keyCount(fdoc, req.key) > 1 || keyCount(tdoc, own) > 0 ? freshKey() : own;
          st.minted = st.key !== own;
          const meta: EntryMeta & { m: string } = {
            ...e.meta,
            m: st.key,
            // Out of the house rules, an entry stays "only you change it" wherever it lands.
            ...(from === 'AGENTS.md' && { by: 'you' }),
          };
          const heading = tdoc.blocks.some(
            (b) => b.kind === 'raw' && b.heading?.title.toLowerCase() === e.section?.toLowerCase(),
          );
          const section = req.section ?? (heading && e.section ? e.section : (sectionForPath(to) ?? 'Notes'));
          const added = addEntry(tdoc, section, e.text, meta);
          const taken = removeEntryAt(fdoc, at);
          const intoText = renderMemory(added);
          const fromOut = renderMemory(taken);
          verifyWrite(tdoc, intoText, { kind: 'add', key: st.key, text: e.text });
          verifyWrite(fdoc, fromOut, { kind: 'remove', index: at });
          return new Map([
            [from, fromOut],
            [to, intoText],
          ]);
        },
        () =>
          formatCommitMessage({
            scope: scopeOf(to),
            summary: `move entry from ${fileLabel(from)}: ${summarise(st.text)}`,
            body: [`Moved from ${from} to ${to}.`, st.minted ? `Key: ${req.key} -> ${st.key}` : 'Key kept.'],
            trailers: {
              ...PERSON,
              'Ancile-Op': 'move',
              'Ancile-Entry': st.key,
              'Ancile-From': from,
              'Ancile-To': to,
            },
          }),
        this.deps.user,
      );
      await this.entryWritten('move', from, to, req.key, st.key, r.version);
      return { version: r.version, path: to, key: st.key, from_path: from, merged: false, changed: true };
    } catch (err) {
      if (err instanceof EntryChanged) {
        const version = (await this.deps.provider.read(from).catch(() => null))?.version ?? null;
        throw await this.entryConflict({ ...err.info, version }, req.base_sha);
      }
      throw err;
    }
  }

  async search(q: string, limit = 20) {
    return {
      items: this.deps.index
        .search(q, { limit })
        .map((e) => ({ path: e.path, key: e.key, text: e.text, score: e.score })),
    };
  }

  /* ---- Proposals ------------------------------------------------------------- */

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** M8: watch items that were not seen again in time lapse. Returns how many. */
  async sweepWatches(): Promise<number> {
    const now = this.now();
    let n = 0;
    for (const w of await this.deps.proposals.watching())
      if (lapsed(w, now)) {
        await this.deps.proposals.update(w.id, { status: 'expired', decided: true });
        n++;
      }
    return n;
  }

  /** M3: where a proposal was learned, if the thread and notebook are still there. */
  private async sourceOf(p: MemoryProposal): Promise<NonNullable<MemoryProposal['source']> | null> {
    const ev = p.evidence.find((e) => e.thread_id);
    if (!ev?.thread_id || !this.deps.threads) return null;
    const thread = await this.deps.threads.getThread(ev.thread_id).catch(() => undefined);
    const nb = thread?.notebook_id ? await this.deps.notebook?.(thread.notebook_id).catch(() => null) : null;
    return {
      thread_id: ev.thread_id,
      thread_title: thread?.title ?? null,
      thread_deleted: !thread,
      message_id: ev.message_id ?? null,
      notebook: thread?.notebook_id ? { id: thread.notebook_id, title: nb?.title ?? null } : null,
    };
  }

  async proposals(status?: MemoryProposal['status'][]): Promise<MemoryProposalList> {
    await this.sweepWatches().catch((err) => log.warn({ err }, 'could not age the watch items'));
    const items = await this.deps.proposals.list({ ...(status && { status }), limit: 200 });
    const cache = new Map<string, Promise<NonNullable<MemoryProposal['source']> | null>>();
    const withSource = await Promise.all(
      items.map(async (p) => {
        const tid = p.evidence.find((e) => e.thread_id)?.thread_id;
        if (!tid) return p;
        const src = cache.get(tid) ?? this.sourceOf(p);
        cache.set(tid, src);
        const source = await src;
        return source
          ? {
              ...p,
              source: { ...source, message_id: p.evidence.find((e) => e.thread_id)?.message_id ?? null },
            }
          : p;
      }),
    );
    return { items: withSource, pending: await this.deps.proposals.pending() };
  }

  /**
   * M1: where an approved suggestion goes when the person chose a scope or a file.
   * Lessons keep their own file; everything else can be kept for you, for the
   * notebook it was learned in, or everywhere.
   */
  private async retarget(
    p: MemoryProposal,
    req: { scope?: ProposalScope | undefined; path?: string | undefined },
  ): Promise<{ proposal: MemoryProposal; notebook: NotebookInfo | null }> {
    let notebook: NotebookInfo | null = null;
    const fixed = p.kind === 'failure_lesson' || p.kind === 'model_quirk';
    if (req.scope && fixed && !req.path)
      throw new AncileError({
        code: 'memory.scope_fixed',
        title: 'That kind of note stays in its own file',
        hint: 'Lessons and model quirks are kept by topic. Choose a file instead, or approve it as it is.',
        status: 400,
        errorClass: 'permanent',
      });

    // The notebook the thread belongs to, for "This notebook".
    const needNotebook = req.scope === 'notebook' && !req.path;
    if (needNotebook) {
      const tid = p.evidence.find((e) => e.thread_id)?.thread_id;
      const thread = tid ? await this.deps.threads?.getThread(tid).catch(() => undefined) : undefined;
      if (!thread?.notebook_id)
        throw new AncileError({
          code: 'memory.scope_unavailable',
          title: tid && !thread ? 'The thread this came from is gone' : 'This was not learned in a notebook',
          hint: 'Keep it for you or everywhere instead, or choose a file.',
          status: 409,
          errorClass: 'permanent',
        });
      notebook = (await this.deps.notebook?.(thread.notebook_id).catch(() => null)) ?? null;
      if (!notebook)
        throw new AncileError({
          code: 'memory.notebook_gone',
          title: 'That notebook no longer exists',
          hint: 'Keep it for you or everywhere instead, or choose a file.',
          status: 409,
          errorClass: 'permanent',
        });
    }

    let path = p.target_path;
    let section = p.section;
    if (req.path) {
      path = safeMemoryPath(req.path);
      if (!path.endsWith('.md') || isGuideFile(path) || !this.typeOf(path))
        throw new AncileError({
          code: 'memory.file_unknown',
          title: `${req.path} is not a memory file`,
          hint: 'Choose USER.md, AGENTS.md, a notebook file under PROJECTS, or a topic under FAILURES.',
          status: 400,
          errorClass: 'permanent',
        });
      section = this.sectionFor(path, p);
    } else if (req.scope === 'user') {
      path = 'USER.md';
      section = 'Preferences';
    } else if (req.scope === 'everywhere') {
      path = 'AGENTS.md';
      section = 'Rules';
    } else if (notebook) {
      path = `PROJECTS/${notebook.slug}.md`;
      section = 'Decisions';
    }
    if (path === p.target_path) return { proposal: p, notebook };
    // A different file: whatever it would have updated is not there.
    return {
      proposal: { ...p, target_path: path, section, op: 'add', target_key: null, target_text: null },
      notebook,
    };
  }

  private sectionFor(path: string, p: MemoryProposal): string {
    return sectionForPath(path) ?? (p.section || 'Notes');
  }

  /**
   * One decision on a suggestion at a time. A double click on Approve, or two tabs, would
   * otherwise both find it waiting and both write it: the second now finds it already dealt with.
   */
  decide(id: string, req: ProposalDecisionRequest): Promise<MemoryProposal> {
    return this.decisions.run(id, () => this.decideNow(id, req));
  }

  private async decideNow(id: string, req: ProposalDecisionRequest): Promise<MemoryProposal> {
    const p = await this.deps.proposals.get(id);
    if (!p)
      throw new AncileError({
        code: 'memory.proposal_not_found',
        title: 'That memory suggestion does not exist',
        hint: 'Reload the inbox.',
        status: 404,
        errorClass: 'permanent',
      });
    const wrong = () =>
      new AncileError({
        code: 'memory.proposal_decided',
        title: 'That memory suggestion was already dealt with',
        hint: 'Reload the inbox to see where it stands.',
        status: 409,
        errorClass: 'permanent',
        context: { status: p.status },
      });

    // A watch item (M8) can be decided like any other: the person may trust it early or drop it.
    const open = p.status === 'proposed' || p.status === 'watching';
    if (req.decision === 'reject') {
      if (!open) throw wrong();
      return (await this.deps.proposals.update(id, { status: 'rejected', decided: true })) as MemoryProposal;
    }
    if (req.decision === 'approve') {
      if (!open) throw wrong();
      const text = req.text ? cleanEntry(req.text) : p.text;
      const moved = await this.retarget(p, req);
      let sha: string;
      try {
        sha = await this.applyProposal({ ...moved.proposal, text }, false, moved.notebook);
      } catch (err) {
        if (!(err instanceof EntryChanged)) throw err;
        // The entry it would change is not what it was: the card is brought up to date and the
        // person decides again, seeing both wordings. Nothing was written.
        await this.outOfDate(p, err);
        if (err.info.now === null)
          throw new AncileError({
            code: 'memory.entry_not_found',
            title: 'The entry this would change is gone',
            hint: 'Keep it again to add it as a new entry, or turn it down.',
            status: 404,
            errorClass: 'permanent',
            context: { path: err.info.path, key: err.info.key },
          });
        throw await this.entryConflict(err.info, null);
      }
      return (await this.deps.proposals.update(id, {
        status: 'applied',
        commit_sha: sha,
        text,
        target_path: moved.proposal.target_path,
        section: moved.proposal.section,
        op: moved.proposal.op,
        target_key: moved.proposal.target_key,
        target_text: moved.proposal.target_text,
        decided: true,
      })) as MemoryProposal;
    }
    // undo: a turned-down suggestion goes back to waiting (nothing was written, so nothing to revert)
    if (p.status === 'rejected') {
      return (await this.deps.proposals.update(id, { status: 'proposed' })) as MemoryProposal;
    }
    if ((p.status !== 'applied' && p.status !== 'auto_applied') || !p.commit_sha) throw wrong();
    await this.revert(p.commit_sha);
    return (await this.deps.proposals.get(id)) as MemoryProposal;
  }

  /** What a memory file starts as, before its first entry. */
  async newFileFor(path: string, notebook?: NotebookInfo | null): Promise<string> {
    const date = today();
    if (path.startsWith('PROJECTS/')) {
      const tpl = await this.deps.provider.read('PROJECTS/_template.md').catch(() => null);
      const title = notebook?.title ?? path.slice(9, -3);
      if (tpl)
        return tpl.content
          .replace(/\{\{notebook_id\}\}/g, notebook?.id ?? '')
          .replace(/\{\{notebook_title\}\}/g, title.replace(/"/g, "'"))
          .replace(/\{\{date\}\}/g, date);
      return `# ${title}\n\n## Decisions\n\n## Findings\n\n## Superseded\n`;
    }
    if (path.startsWith('FAILURES/')) {
      const topic = path.slice(9, -3).replace(/-/g, ' ');
      return `---\ntype: failures\nscope: retrieved\nupdated: ${date}\n---\n# ${topic.charAt(0).toUpperCase()}${topic.slice(1)}\n\n## Lessons\n`;
    }
    if (path.startsWith('STANDARDS/')) {
      const who = path.slice(10, -3).replace(/-/g, ' ');
      return `---\ntype: standards\nscope: retrieved\nupdated: ${date}\n---\n# Standard: ${who}\n\n## Standards\n`;
    }
    const narrow = parseScopePath(path);
    if (narrow)
      return `---\ntype: ${narrow.scope}s\nscope: ${narrow.scope}\nupdated: ${date}\n---\n# This ${narrow.scope}\n\n## Notes\n`;
    if (path.startsWith('MODELS/')) {
      return `---\ntype: models\nscope: model\nupdated: ${date}\n---\n# ${path.slice(7, -3).replace(/__/g, '/')}\n\n## Quirks\n`;
    }
    return `# ${path.replace(/\.md$/, '')}\n`;
  }

  /** Write a proposal's change and commit it. Returns the commit. */
  private async applyProposal(p: MemoryProposal, auto: boolean, nb?: NotebookInfo | null): Promise<string> {
    const provider = this.deps.provider;
    const path = p.target_path;
    const key = ulid().slice(-8).toLowerCase();
    const src = p.evidence.find((e) => e.message_id)?.message_id ?? p.evidence.find((e) => e.run_id)?.run_id;
    const meta: EntryMeta & { m: string } = {
      m: key,
      conf: Math.round(p.confidence * 100) / 100,
      ...(src && { src }),
      at: today(),
    };
    const text = cleanEntry(p.text);
    // M10: who is writing decides what this starts as. Only a person confirms: a tool, a source or a model
    // that is applied without a yes stays suggested, and a person's yes is the only way to `confirmed`.
    const asked = p.rationale.startsWith(ASKED_NOTE) && p.provenance === 'user_message';
    const origin: Origin = !auto
      ? 'person_approved'
      : asked
        ? 'person'
        : p.provenance === 'user_message'
          ? 'detected'
          : p.provenance === 'run_outcome'
            ? 'detected'
            : p.provenance === 'tool_output'
              ? 'tool'
              : p.provenance === 'source_content' || p.provenance === 'import'
                ? 'source'
                : 'model';
    const start = startingState(origin, undefined, p.provenance);
    const folder = await this.deps.workFolder?.().catch(() => null);
    const cite = folder ? await extractCite(folder, text).catch(() => null) : null;
    const stated = statePatch({
      state: start.state,
      label: start.label,
      ...(cite && { cites: cite }),
    });
    Object.assign(meta, stated);
    /** The file with this change made to it: built from the file as it is when the write's turn comes. */
    const change = async (current: { content: string | null; version: string | null }) => {
      let doc = parseMemory(current.content ?? (await this.newFileFor(path, nb)));
      // An update or a supersede is about an entry as it read when this was worked out. If it
      // has been edited or taken out since (by hand, or by another suggestion), writing on would
      // quietly undo that: nothing is written, and the caller says so. (M6)
      if ((p.op === 'update' || p.op === 'supersede') && p.target_key) {
        const live = entriesOf(doc).find((b) => b.key === p.target_key);
        if (!live || (p.target_text != null && squash(live.text) !== squash(p.target_text)))
          throw new EntryChanged({
            op: 'proposal',
            path,
            key: p.target_key,
            occurrence: 0,
            was: p.target_text ?? '',
            now: live?.text ?? null,
            yours: p.text,
            version: current.version,
            content: current.content ?? '',
            markers: '',
          });
      }
      const target = p.target_key && doc.blocks.some((b) => b.kind === 'entry' && b.key === p.target_key);
      if (p.op === 'update' && target) {
        // An update is new wording: it is looked at afresh, so an old file hash or reason does not carry over.
        doc = updateEntry(doc, p.target_key as string, text, {
          conf: meta.conf,
          ...(src && { src }),
          at: meta.at,
          ...stated,
          why: undefined,
          ...(!cite && { fp: undefined, fh: undefined }),
        });
      } else {
        // A supersede says what it replaces. The replaced entry is moved to "Superseded" just below.
        if (p.op === 'supersede' && target) meta.ln = `r:${p.target_key}`;
        doc = addEntry(doc, p.section, text, meta);
        if (p.op === 'supersede' && target)
          doc = supersedeEntry(doc, p.target_key as string, key, meta.at as string);
      }
      return renderMemory(doc);
    };
    const ev = p.evidence[0];
    const thread = ev?.thread_id
      ? await this.deps.threads?.getThread(ev.thread_id).catch(() => undefined)
      : undefined;
    // Said more than once (passive memory): every mention is listed, so the commit shows both.
    const later = p.evidence
      .slice(1)
      .filter((e) => e.thread_id || e.message_id)
      .map(
        (e) =>
          `Also said in thread ${e.thread_id ?? 'unknown'}${e.message_id ? `, message ${e.message_id}` : ''}.`,
      );
    const label = kindLabel(p, later.length > 0);
    const body = [
      ...(ev?.thread_id
        ? [
            `From thread "${thread?.title ?? 'Untitled'}" (${ev.thread_id})${ev.message_id ? `, message ${ev.message_id}` : ''}.`,
          ]
        : ev?.run_id
          ? [`From run ${ev.run_id}.`]
          : []),
      ...later,
      `${label === 'asked' ? 'You asked me to remember this' : `Detected: ${label}`} · confidence ${meta.conf} · ${auto ? 'auto-applied' : 'approved'}`,
    ];
    // Read, change and commit in one step in the repository's write queue (repo.ts update): a
    // change built here from a read made earlier would undo whatever was saved in between.
    const r = await provider.update(
      path,
      change,
      formatCommitMessage({
        scope: scopeOf(path),
        summary: summarise(text),
        body,
        trailers: {
          'Ancile-Proposal': p.id,
          ...proposalAuthorship(p, auto),
        },
      }),
      auto ? provider.author : this.deps.user,
    );
    await this.deps.index.refresh(path);
    await this.withdrawAbout(path, { key: p.target_key, saved: p }).catch(() => undefined);
    return r.version;
  }

  /**
   * A suggestion about an entry that is no longer what it was (M6): keep it, and bring its
   * "replaces" line up to date. If the entry is gone it becomes an addition, so keeping it
   * again says what it will do.
   */
  private async outOfDate(p: MemoryProposal, err: EntryChanged): Promise<MemoryProposal> {
    const patch =
      err.info.now !== null
        ? { target_text: err.info.now }
        : { op: 'add' as const, target_key: null, target_text: null };
    return (await this.deps.proposals.update(p.id, patch)) ?? p;
  }

  /**
   * Proposals still waiting that are about something that just changed are out of date: the
   * entry they would update was superseded or replaced, the file is gone, or the same thing was
   * just saved. They are withdrawn (as if declined) so the inbox never offers a stale change.
   */
  private async withdrawAbout(
    path: string,
    about: { key?: string | null; saved?: MemoryProposal; all?: boolean },
  ): Promise<void> {
    const waiting = await this.deps.proposals.list({ status: ['proposed'] });
    for (const w of waiting) {
      if (w.id === about.saved?.id || w.target_path !== path) continue;
      const sameEntry = !!about.key && w.target_key === about.key;
      const sameWords = !!about.saved && similarity(w.text, about.saved.text) >= 0.9;
      if (about.all || sameEntry || sameWords)
        await this.deps.proposals.update(w.id, { status: 'rejected', decided: true });
    }
  }

  /**
   * Reconcile a candidate with what is already remembered, then propose it, apply
   * it, or (M8) keep it as a watch item. Returns the proposal, or null when
   * nothing needed doing.
   *
   * GR3 lives in two places. Whether a candidate may be written without a yes is
   * decided by applyPolicy (capture.ts): only the person's own words qualify.
   * Whether a run-learned lesson is a rule yet is decided here, by sightings.
   */
  async consider(
    c0: CaptureCandidate,
    opts: { notebook?: NotebookInfo | null } = {},
  ): Promise<MemoryProposal | null> {
    let c = c0;
    const mode = await this.captureMode();
    const explicit = !!c.explicit && c.provenance === 'user_message';
    if (mode === 'off' && !explicit) return null;
    await this.sweepWatches().catch(() => undefined);
    // A reversal replaces the entry it contradicts, wherever that entry lives: "US-style dates"
    // against a USER.md date entry is that entry's business even when the detector guessed that
    // the new fact belonged to a notebook.
    if (c.reversal) {
      const best = this.deps.index.search(c.text, { min: 0.12, limit: 6 }).find(
        (e) =>
          !e.path.startsWith('FAILURES/') &&
          !e.path.startsWith('STANDARDS/') &&
          // Another notebook's decisions are not this person's to take back from here.
          (!e.path.startsWith('PROJECTS/') ||
            e.path === c.targetPath ||
            (!!opts.notebook && e.path === `PROJECTS/${opts.notebook.slug}.md`)),
      );
      if (best && best.path !== c.targetPath && this.typeOf(best.path))
        c = { ...c, targetPath: best.path, section: best.section ?? c.section };
    }
    const spec = this.typeOf(c.targetPath)?.spec;
    if (!explicit && !c.reversal) c = withScopeCheck(c);
    const pool = this.deps.index.search(c.text, { path: c.targetPath, limit: 40 });
    const neighbours = (await this.near.nearest(c.text, pool, (e) => e.text, { limit: 5, min: 0.1 })).map(
      (n) => ({
        key: n.item.key,
        text: n.item.text,
      }),
    );
    const out = neighbours.length
      ? await this.deps.utility
          ?.json(
            PROMPTS.reconcile,
            { candidate: c.text, neighbours: formatNeighbours(neighbours) },
            ReconcileOutput,
          )
          .catch(() => null)
      : null;
    let d = checkDecision(out ?? null, c.text, neighbours);
    // A reversal replaces the closest entry on the same subject, even when the words differ.
    if (c.reversal && (d.op === 'add' || d.op === 'update')) {
      const best = this.deps.index.search(c.text, { path: c.targetPath, limit: 1, min: 0.12 })[0];
      if (best)
        d = {
          op: 'supersede',
          targetKey: best.key,
          text: c.text,
          rationale: 'You took back or changed what was remembered, so this replaces it.',
        };
    }
    // R1 (GR3): the tier of the thread or notebook it came from decides between proposing and applying.
    const tier =
      (await this.deps
        .autonomyOf?.({
          threadId: c.evidence.find((e) => e.threadId)?.threadId ?? null,
          notebookId: opts.notebook?.id ?? null,
        })
        .catch(() => undefined)) ?? 'balanced';
    const cleared =
      (c.provenance === 'tool_output' || c.provenance === 'source_content') && injectionHit(c.text) === null;
    let verdict = applyPolicy(c, d, spec ? spec.auto_apply : null, mode, tier, cleared);
    if (verdict === 'skip' || d.op === 'noop') return null;
    // M10: nothing is replaced silently. A new entry that disagrees with an old one is shown beside it and
    // asked about, unless the person said outright that it replaces it ("scrap that", "remember that...").
    const sayso = !!c.explicit && c.provenance === 'user_message';
    const contradicts = d.op === 'supersede' && !c.reversal && !sayso;
    if (contradicts && verdict === 'auto_apply') verdict = 'propose';

    const target = d.targetKey ? this.deps.index.find(c.targetPath, d.targetKey) : undefined;
    // An entry in the person's own words (edited by hand) is only ever changed with their yes.
    // What they say outright ("remember that...") is still theirs to say. (M6)
    const yourWords = verdict === 'auto_apply' && !!target?.byYou && !explicit;
    if (yourWords) verdict = 'propose';
    const evidence = c.evidence.map((e) => ({
      ...(e.threadId && { thread_id: e.threadId }),
      ...(e.messageId && { message_id: e.messageId }),
      ...(e.runId && { run_id: e.runId }),
      ...(e.quote && { quote: e.quote.slice(0, 300) }),
    }));
    const fields = {
      op: d.op,
      text: asEntry(cleanEntry(d.text)),
      target_key: target?.key ?? null,
      target_text: target?.text ?? null,
      rationale: [
        c.note ?? (explicit ? ASKED_NOTE : ''),
        d.rationale,
        yourWords ? 'This entry is in your own words, so it is only suggested.' : '',
        contradicts ? 'This disagrees with an entry you already have. Choose which one holds.' : '',
      ]
        .filter(Boolean)
        .join(' '),
    };

    // M8, proved or suggested: a lesson from a run needs a second sighting or checked evidence.
    // Looking for the watch item and filing the new sighting happen as one step: two captures of
    // the same lesson at once would each find nothing and each file a first sighting, and it
    // would never count as seen twice. (Only the proposals store is touched here, so it is short.)
    const filed = await this.filing.run(async () => {
      let seen: MemoryProposal | undefined;
      if (needsSightings(c)) {
        seen = findWatch(await this.deps.proposals.watching(), c.targetPath, fields.text);
        const sightings = (seen?.sightings ?? 0) + 1;
        if (sightings < SIGHTINGS_NEEDED) {
          const w = await this.deps.proposals.create({
            kind: c.kind,
            target_path: c.targetPath,
            section: c.section,
            ...fields,
            confidence: c.confidence,
            provenance: c.provenance,
            evidence,
            status: 'watching',
            sightings,
            expires_at: watchExpiry(this.now()),
            uncertainty: uncertaintyFor({ kind: c.kind, text: fields.text }),
          });
          return { proposal: w, watching: true };
        }
      }
      if (seen) {
        // The second sighting: the watch item becomes an ordinary proposal, with both cases as evidence.
        const became =
          (await this.deps.proposals.update(seen.id, {
            status: 'proposed',
            ...fields,
            evidence: [...seen.evidence, ...evidence].slice(-6),
            sightings: (seen.sightings ?? 1) + 1,
            expires_at: null,
            uncertainty: null,
          })) ?? seen;
        return { proposal: became, watching: false };
      }
      const made = await this.deps.proposals.create({
        kind: c.kind,
        target_path: c.targetPath,
        section: c.section,
        ...fields,
        confidence: c.confidence,
        provenance: c.provenance,
        evidence,
        status: 'proposed',
      });
      return { proposal: made, watching: false };
    });
    if (filed.watching) {
      await this.announce(filed.proposal, c, false, true);
      return filed.proposal;
    }
    let p = filed.proposal;
    if (verdict === 'auto_apply') {
      try {
        const sha = await this.applyProposal(p, true, opts.notebook);
        p =
          (await this.deps.proposals.update(p.id, {
            status: 'auto_applied',
            commit_sha: sha,
            decided: true,
          })) ?? p;
      } catch (err) {
        if (!(err instanceof EntryChanged)) throw err;
        // The entry was edited or taken out in the moment between working this out and writing
        // it. Nothing is written: it waits in the inbox, showing how the entry reads now. (M6)
        p = await this.outOfDate(p, err);
      }
    }
    await this.announce(p, c, explicit, false);
    const fromRun = evidence.find((e) => e.run_id)?.run_id;
    if (fromRun && this.deps.onRunProposal)
      try {
        await this.deps.onRunProposal({
          runId: fromRun,
          proposalId: p.id,
          targetPath: p.target_path,
          commit: p.commit_sha ?? null,
          applied: p.status === 'auto_applied',
        });
      } catch {
        /* the task state is a record beside memory; a fault there never blocks it */
      }
    return p;
  }

  private async announce(p: MemoryProposal, c: CaptureCandidate, explicit: boolean, watching: boolean) {
    await this.deps.bus
      ?.publish({
        type: 'memory.proposal',
        proposal_id: p.id,
        target_path: p.target_path,
        auto_applied: p.status === 'auto_applied',
        text: p.text,
        kind: p.kind,
        ...(explicit && { explicit: true }),
        ...(watching && { watching: true }),
        // The answer and run it came from, so the tray under that answer shows it.
        ...(c.evidence.find((e) => e.messageId)?.messageId && {
          message_id: c.evidence.find((e) => e.messageId)?.messageId,
        }),
        ...(c.evidence.find((e) => e.runId)?.runId && { run_id: c.evidence.find((e) => e.runId)?.runId }),
      })
      .catch(() => undefined);
  }

  /* ---- Injection ------------------------------------------------------------- */

  async pack(req: PackRequest): Promise<MemoryPack & { budget: number }> {
    // M10: a file that changed since an entry was written makes it stale before it can be sent again.
    await this.checkCitationsSoon();
    const budget = memoryBudget(req.contextWindow, this.deps.config.budget);
    const nb = req.notebookId ? await this.deps.notebook?.(req.notebookId).catch(() => null) : null;
    const files: InjectFile[] = [];
    const ix = this.deps.index;
    const now = this.now();
    // M10: stale, refuted and superseded entries never go into a request; a disputed one goes in with its contradiction. RF1b: a project lesson not yet applying in enough threads, or retired, stays out.
    const hidden = (await this.deps.hiddenEntries?.(req.notebookId ?? null).catch(() => null)) ?? null;
    const live = (path: string) =>
      ix
        .file(path)
        ?.entries.filter(
          (e) =>
            !e.superseded &&
            injectable(statusOf(e, now)) &&
            !(hidden?.size && [...hidden].some((h) => claimKey(e.text).includes(h))),
        ) ?? [];
    const noteFor = (e: IndexedEntry): string | undefined => {
      const s = statusOf(e, now);
      if (s.effective === 'disputed')
        return (
          contradictionNote(
            s,
            (k) => ix.file(e.path)?.entries.find((o) => o.key === k && !o.superseded)?.text,
          ) ?? 'disputed'
        );
      return s.effective === 'suggested' ? 'unconfirmed' : undefined;
    };
    const asInject = (e: IndexedEntry, relevance?: number) => ({
      key: e.key,
      text: e.text,
      ...(noteFor(e) && { note: noteFor(e) as string }),
      ...(e.confidence !== null && { confidence: e.confidence }),
      ...(e.at && { at: e.at }),
      ...(relevance !== undefined && { relevance }),
      ...(e.byYou && { byYou: true }),
    });

    for (const spec of Object.values(this.deps.config.types)) {
      if (req.part === 'pinned' && spec.scope === 'retrieved') continue;
      if (req.part === 'ranked' && spec.scope !== 'retrieved') continue;
      if (spec.scope === 'thread' || spec.scope === 'task') {
        const id = spec.scope === 'thread' ? req.threadId : req.taskId;
        const own = id ? scopePath(spec.scope, id) : null;
        const f = own ? ix.file(own) : undefined;
        if (!own || !f) continue;
        files.push({
          path: own,
          commit: f.commit,
          title: f.title,
          priority: spec.priority,
          budgetShare: spec.budget_share,
          entries: live(own).map((e) => asInject(e)),
        });
        continue;
      }
      if (spec.scope === 'retrieved') {
        const re = globToRegExp(spec.path);
        const scored = ix
          .paths()
          .filter((p) => re.test(p) && !isGuideFile(p))
          .flatMap((p) => live(p).map((e) => ({ e, s: retrievedScore(req, p, e.key, e.text) })))
          // M8 abstain gate: a weak word-overlap match is worse than none. RX1: a picked note has passed its own.
          .filter((x) => retrievedPasses(req, x.s))
          .sort((a, b) => b.s - a.s)
          .slice(0, spec.top_k ?? 5);
        const byPath = new Map<string, typeof scored>();
        for (const x of scored) byPath.set(x.e.path, [...(byPath.get(x.e.path) ?? []), x]);
        for (const [path, xs] of byPath)
          files.push({
            path,
            commit: ix.file(path)?.commit ?? '',
            title: ix.file(path)?.title ?? path,
            priority: spec.priority,
            budgetShare: spec.budget_share / byPath.size,
            entries: xs.map((x) => asInject(x.e, x.s)),
          });
        continue;
      }
      let path = spec.path;
      if (spec.scope === 'notebook') {
        if (!nb) continue;
        path = path.replace(/\{notebook\}|<notebook>/, nb.slug);
      } else if (spec.scope === 'model') path = path.replace(/\{model\}|<model>/, modelSlug(req.modelId));
      const f = ix.file(path);
      if (!f || isGuideFile(path)) continue;
      files.push({
        path,
        commit: f.commit,
        title: f.title,
        priority: spec.priority,
        budgetShare: spec.budget_share,
        entries: live(path).map((e) => asInject(e)),
      });
    }
    const sel = (await req.compile?.(files, budget, req.index?.over)) ?? { files, budget };
    // M11: the compiler picks by section room. TX1b: with Saver on, a pack over its budget is a one-line index the model opens on demand.
    const built =
      (req.index && req.part !== 'ranked' ? indexPack(sel.files, sel.budget, req.index.over) : null) ??
      buildMemoryPack(sel.files, sel.budget);
    // The one-line note rides with the pinned part (stable, so a cached prefix stays valid), and
    // only while capture is on and the thread's scope lets memory be written: where it cannot be,
    // the note would promise a save that will not happen.
    if (req.part !== 'ranked' && req.memoryWrite !== false && (await this.captureMode()) !== 'off') {
      const text = built.text ? `${built.text}\n\n${CAPTURE_NOTE}` : CAPTURE_NOTE;
      return { ...built, text, tokens: built.tokens + approxTokens(CAPTURE_NOTE), budget };
    }
    return { ...built, budget };
  }

  /**
   * TX1b: one note by its id (`path#key`), for memory_open. Only a note the pack could have offered this
   * thread: a global, user or retrieved file, this notebook's own file, or the file of the model in use. Null
   * when there is no such live note or it is not this thread's to read.
   */
  async openEntry(
    id: string,
    req: {
      notebookId: string | null;
      modelId: string | null;
      threadId?: string | null;
      taskId?: string | null;
    },
  ): Promise<{ id: string; path: string; text: string; commit: string } | null> {
    // An id is `path#key`; the index writes the bare key when only one note carries it.
    const at = id.indexOf('#');
    const found = at < 0 ? this.deps.index.findByKey(id) : undefined;
    const path = at < 0 ? (found?.path ?? '') : id.slice(0, at);
    const key = at < 0 ? id : id.slice(at + 1);
    if (!path || !key) return null;
    const type = this.typeOf(path);
    const file = this.deps.index.file(path);
    if (!type || !file || isGuideFile(path)) return null;
    const { spec } = type;
    if (spec.scope === 'notebook') {
      const nb = req.notebookId ? await this.deps.notebook?.(req.notebookId).catch(() => null) : null;
      if (!nb || spec.path.replace(/\{notebook\}|<notebook>/, nb.slug) !== path) return null;
    } else if (spec.scope === 'thread' || spec.scope === 'task') {
      const want = spec.scope === 'thread' ? req.threadId : req.taskId;
      if (!want || scopePath(spec.scope, want) !== path) return null;
    } else if (spec.scope === 'model') {
      if (req.modelId && spec.path.replace(/\{model\}|<model>/, modelSlug(req.modelId)) !== path) return null;
    }
    const entry = file.entries.find(
      (e) => e.key === key && !e.superseded && injectable(statusOf(e, this.now())),
    );
    return entry ? { id, path, text: entry.text, commit: file.commit } : null;
  }

  async preview(req: PackRequest): Promise<MemoryPreview> {
    const p = await this.pack(req);
    return {
      text: p.text,
      tokens: p.tokens,
      files: p.files,
      truncated: p.truncated,
      budget: p.budget,
      model_id: req.modelId,
    };
  }

  /* ---- Hindsight pass (M9) --------------------------------------------------- */

  /**
   * Review a session for what it taught. Proposes only: each item is filed in
   * the inbox, citing the turn it came from, and nothing is written to memory
   * until the person approves it. The model call is a utility call through the
   * gateway, so it is costed like the others.
   */
  async hindsight(threadId: string): Promise<HindsightResponse> {
    const threads = this.deps.threads;
    const thread = await threads?.getThread(threadId).catch(() => undefined);
    if (!threads || !thread)
      throw new AncileError({
        code: 'memory.thread_not_found',
        title: 'That thread does not exist',
        hint: 'It may have been deleted. Open another thread and try again.',
        status: 404,
        errorClass: 'permanent',
      });
    const all = await threads.messages(threadId);
    const head = thread.active_head_id ?? all.at(-1)?.id;
    const turns = turnsOf(head ? pathFor(all, head) : []);
    if (turns.length === 0)
      return {
        nothing_worth_keeping: true,
        note: 'There is nothing in this thread to look back on yet.',
        proposals: [],
        turns_reviewed: 0,
        summarised: false,
      };

    const shown = condense(turns);
    const review = await this.deps.utility?.json(HINDSIGHT_PROMPT, { session: shown.text }, HindsightReview, {
      maxOutputTokens: 1_500,
    });
    if (!review)
      throw new AncileError({
        code: 'memory.hindsight_unavailable',
        title: 'The review could not be done',
        hint: 'No model answered, or its answer could not be read. Check that a utility or default model is set up, then try again.',
        status: 503,
        errorClass: 'transient',
      });

    const { items, dropped } = checkReview(review, turns, shown.shown);
    const nb = thread.notebook_id ? await this.deps.notebook?.(thread.notebook_id).catch(() => null) : null;
    const made: MemoryProposal[] = [];
    for (const it of items) {
      const lesson = it.kind === 'process_lesson';
      const targetPath = lesson
        ? `FAILURES/${topicSlug(it.topic)}.md`
        : nb
          ? `PROJECTS/${nb.slug}.md`
          : 'USER.md';
      const section = lesson ? 'Lessons' : nb ? 'Findings' : 'Environment';
      const text = asEntry(
        cleanEntry(
          scrubPaths(
            lesson && it.root_cause && !/^unclear/i.test(it.root_cause)
              ? `${it.text.replace(/\.$/, '')}. Cause: ${it.root_cause.replace(/\.$/, '')}`
              : it.text,
          ),
        ),
      );
      const neighbours = this.deps.index
        .search(text, { path: targetPath, limit: 5, min: 0.1 })
        .map((e) => ({ key: e.key, text: e.text }));
      const d = reconcileLocally(text, neighbours);
      if (d.op === 'noop') continue;
      const target = d.targetKey ? this.deps.index.find(targetPath, d.targetKey) : undefined;
      made.push(
        await this.deps.proposals.create({
          kind: lesson ? 'failure_lesson' : 'project_finding',
          target_path: targetPath,
          op: d.op,
          section,
          text: d.op === 'add' ? text : asEntry(cleanEntry(d.text)),
          target_key: target?.key ?? null,
          target_text: target?.text ?? null,
          rationale: `Hindsight pass, turn ${it.turn}: ${lesson ? 'process lesson' : 'environment fact'}${
            it.root_cause && !/^unclear/i.test(it.root_cause) ? `. ${it.root_cause.replace(/\.$/, '')}` : ''
          }.`,
          confidence: it.confidence,
          provenance: 'run_outcome',
          evidence: [{ thread_id: threadId, message_id: it.messageId, ...(it.quote && { quote: it.quote }) }],
          status: 'proposed',
        }),
      );
    }
    for (const p of made)
      await this.deps.bus
        ?.publish({
          type: 'memory.proposal',
          proposal_id: p.id,
          target_path: p.target_path,
          auto_applied: false,
          text: p.text,
          kind: p.kind,
        })
        .catch(() => undefined);

    const none = made.length === 0;
    log.info(
      {
        thread_id: threadId,
        turns: turns.length,
        proposals: made.length,
        dropped,
        summarised: shown.summarised,
      },
      'hindsight pass done',
    );
    return {
      nothing_worth_keeping: none,
      note: none
        ? dropped > 0
          ? 'The review suggested things it could not tie to a turn of this session, so none were kept.'
          : review.note || 'Nothing in this session is worth keeping.'
        : review.note,
      proposals: made,
      turns_reviewed: turns.length,
      summarised: shown.summarised,
    };
  }

  /* ---- Passive memory -------------------------------------------------------- */

  async passiveEnabled(): Promise<boolean> {
    return (await this.deps.settings?.get<boolean>(SETTING.memoryPassive).catch(() => undefined)) !== false;
  }

  async setPassive(on: boolean): Promise<void> {
    await this.deps.settings?.set(SETTING.memoryPassive, on);
  }

  async batchEnabled(): Promise<boolean> {
    const v =
      this.deps.batchCapture ??
      (await this.deps.settings?.get<boolean>(SETTING.memoryBatch).catch(() => undefined));
    return v !== false;
  }
  async setBatch(on: boolean): Promise<void> {
    await this.deps.settings?.set(SETTING.memoryBatch, on);
  }

  private readonly sweeps = new SweepLimiter();
  private ledgerLock: Promise<unknown> = Promise.resolve();

  /** Read, change and save the mention ledger one change at a time. */
  private async withLedger<T>(fn: (l: Ledger) => Promise<{ ledger: Ledger; out: T }>): Promise<T> {
    const run = this.ledgerLock.then(async () => {
      const settings = this.deps.settings;
      const raw = settings
        ? await settings.get<unknown>(SETTING.memoryPassiveLedger).catch(() => null)
        : null;
      const { ledger, out } = await fn(raw ? parseLedger(raw) : emptyLedger());
      await settings?.set(SETTING.memoryPassiveLedger, ledger);
      return out;
    });
    this.ledgerLock = run.catch(() => undefined);
    return run;
  }

  /** Must a call about this notebook run on this machine? (A private notebook never reaches a cloud model.) */
  private async localOnlyFor(
    notebookId: string | null | undefined,
    threadId?: string | null,
  ): Promise<boolean> {
    if (!(notebookId || threadId) || !this.privacy) return false;
    const a = await this.privacy
      .resolve('cloud_models', { notebookId: notebookId ?? null, threadId: threadId ?? null })
      .catch(() => null);
    return !!a && !a.allowed;
  }

  /**
   * Count that the person said something, and file it: a proposal the first time, saved
   * without a yes when this is a second, independent mention (another message, this thread
   * or another). The earlier proposal for the same fact is withdrawn so the inbox has one.
   */
  private async mentioned(
    statement: string,
    mention: Mention,
    build: (repeated: boolean, evidence: CaptureCandidate['evidence']) => CaptureCandidate,
    nb: NotebookInfo | null | undefined,
  ): Promise<MemoryProposal | null> {
    return this.withLedger(async (ledger) => {
      const r = recordMention(ledger, statement, mention, this.now());
      if (r.entry.saved) return { ledger: r.ledger, out: null };
      const evidence = r.entry.mentions.map((m) => ({ threadId: m.thread_id, messageId: m.message_id }));
      const p = await this.consider(build(r.repeated, evidence), { notebook: nb });
      if (p) {
        const earlier = r.entry.proposal_id;
        if (earlier && earlier !== p.id) {
          const old = await this.deps.proposals.get(earlier);
          if (old?.status === 'proposed')
            await this.deps.proposals.update(earlier, { status: 'rejected', decided: true });
        }
        if (p.status === 'auto_applied' || p.status === 'applied') r.entry.saved = true;
        else if (!earlier || earlier !== p.id) r.entry.proposal_id = p.id;
      }
      return { ledger: r.ledger, out: p };
    });
  }

  /**
   * Look back over what the person said in a quiet thread, for things worth remembering.
   * Free when there is nothing to find: the rules gate runs first and no model is asked
   * for a thread that said nothing about the person. Otherwise one batched call over their
   * own words (2,000 tokens at most) on the cheap tier, or on a local model only when the
   * notebook is private and a local model is what makes it allowed.
   */
  async passiveSweep(
    threadId: string,
  ): Promise<{ asked: boolean; filed: number; saved: number; skipped?: string }> {
    const none = (skipped: string) => ({ asked: false, filed: 0, saved: 0, skipped });
    const threads = this.deps.threads;
    if (!threads || !this.deps.utility) return none('no_model');
    if (!(await this.passiveEnabled())) return none('off');
    if ((await this.captureMode()) === 'off') return none('capture_off');
    const thread = await threads.getThread(threadId).catch(() => undefined);
    if (!thread) return none('thread_gone');

    const all = await threads.messages(threadId);
    const head = thread.active_head_id ?? all.at(-1)?.id;
    const path = head ? pathFor(all, head) : [];
    const users = path.filter((m) => m.role === 'user');
    const ledger0 = parseLedger(
      await this.deps.settings?.get<unknown>(SETTING.memoryPassiveLedger).catch(() => null),
    );
    const doneId = ledger0.done[threadId];
    const at = doneId ? users.findIndex((m) => m.id === doneId) : -1;
    const fresh = users.slice(at + 1);
    const turnOf = (m: (typeof users)[number], n: number) => ({
      n,
      messageId: m.id,
      // A message that shows someone else's work as an example is handled by examples.ts.
      user: detectExample(textOf(m.parts), m.parts) ? '' : textOf(m.parts),
      assistant: '',
      tools: [] as string[],
    });
    const turns = passiveTurns(fresh.map((m, i) => turnOf(m, i + 1)));
    const markDone = async () => {
      const last = users.at(-1)?.id;
      if (!last) return;
      await this.withLedger(async (l) => ({
        ledger: {
          ...l,
          done: { ...Object.fromEntries(Object.entries(l.done).slice(-400)), [threadId]: last },
        },
        out: null,
      }));
    };
    // The gate: nothing said about the person, nothing asked, nothing spent.
    if (!worthAsking(turns)) {
      await markDone();
      return none('quiet');
    }

    // Private notebooks: only if the person allowed it, or a local model can do it.
    let localOnly = false;
    if (this.privacy) {
      const a = await this.privacy.resolve('passive_memory', {
        notebookId: thread.notebook_id,
        threadId: thread.id,
      });
      if (!a.allowed) return none('private');
      localOnly = a.must_run_local;
    }
    const nowMs = this.now().getTime();
    if (!this.sweeps.allow(threadId, nowMs)) return none('rate_limited');

    const nb = thread.notebook_id ? await this.deps.notebook?.(thread.notebook_id).catch(() => null) : null;
    const shown = condensePassive(turns);
    this.sweeps.record(threadId, nowMs);
    const review = await this.deps.utility.json(PASSIVE_PROMPT, { turns: shown.text }, PassiveReview, {
      maxOutputTokens: 500,
      taskClasses: ['utility.memory'],
      ...(localOnly && { localOnly: true }),
    });
    if (!review) return { asked: true, filed: 0, saved: 0, skipped: 'no_answer' };

    const byTurn = new Map(turns.map((t) => [t.n, t]));
    let filed = 0;
    let saved = 0;
    const seen = new Set<string>();
    for (const it of review.items) {
      const t = byTurn.get(it.turn);
      const statement = asEntry(cleanEntry(it.statement));
      // It must cite a turn it was shown and be about what that turn said, or it is dropped.
      if (!t || !shown.shown.includes(it.turn) || statement.length < 8 || seen.has(statement.toLowerCase()))
        continue;
      if (similarity(statement, t.user) < 0.1) continue;
      // Already remembered (an explicit "remember", an earlier proposal that was saved): nothing to add.
      if (this.alreadyRemembered(statement)) continue;
      seen.add(statement.toLowerCase());
      if (filed + saved >= PASSIVE_MAX_ITEMS) break;
      const project = it.scope === 'notebook' && nb;
      const p = await this.mentioned(
        statement,
        { thread_id: threadId, message_id: t.messageId, at: this.now().toISOString() },
        (repeated, evidence) => ({
          kind: 'preference',
          targetPath: project ? `PROJECTS/${nb.slug}.md` : 'USER.md',
          section: project ? 'Decisions' : 'Preferences',
          text: statement,
          confidence: it.confidence,
          evidence: evidence.map((e) =>
            e.messageId === t.messageId ? { ...e, quote: statementsIn(t.user).join(' ').slice(0, 300) } : e,
          ),
          provenance: 'user_message',
          passive: true,
          repeated,
          note: repeated ? 'Noticed in passing, and said more than once.' : 'Noticed in passing, said once.',
        }),
        nb,
      );
      if (p?.status === 'auto_applied') saved++;
      else if (p) filed++;
    }
    await markDone();
    log.info({ thread_id: threadId, shown: shown.shown.length, filed, saved }, 'passive memory sweep done');
    return { asked: true, filed, saved };
  }

  /**
   * A statement whose words an existing live entry already carries (three quarters of them, and
   * the same stance: a "not" on one side only is a change, not a repeat).
   */
  private alreadyRemembered(statement: string): boolean {
    const mine = words(statement);
    if (mine.size === 0) return false;
    const negated = /\b(?:not|never|no|don'?t|doesn'?t|avoid|without|stop)\b/i.test(statement);
    return this.deps.index.search(statement, { limit: 3, min: 0.3 }).some((e) => {
      const theirs = words(e.text);
      let both = 0;
      for (const w of mine) if (theirs.has(w)) both++;
      return (
        both / mine.size >= 0.75 &&
        negated === /\b(?:not|never|no|don'?t|doesn'?t|avoid|without|stop)\b/i.test(e.text)
      );
    });
  }

  /* ---- Learning from an example ---------------------------------------------- */

  /**
   * The person showed someone else's work as the standard (and maybe their own). One
   * standard-tier call distils a short rubric. It is always a proposal: pasted text can
   * carry instructions, so a rule written from it is never saved without a yes. The
   * example is kept as a reference (the message and file names), not copied.
   */
  private async learnExample(
    turn: TurnRecord,
    ex: ExampleDetection,
    userText: string,
    nb: NotebookInfo | null | undefined,
  ): Promise<void> {
    const say = (outcome: 'learned' | 'not_learned', title: string, body: string) =>
      this.deps.bus
        ?.publish({
          type: 'memory.note',
          message_id: turn.userMessageId,
          thread_id: turn.threadId,
          outcome,
          title,
          body,
        })
        .catch(() => undefined);
    const who = `your ${ex.role}'s`;
    const fail = async (reason: string) => {
      log.info({ thread_id: turn.threadId, reason }, 'no standard learned from an example');
      await say(
        'not_learned',
        `Couldn't learn ${who} standard`,
        `${reason[0]?.toUpperCase()}${reason.slice(1)}.`,
      );
    };
    if (!this.deps.utility) return fail('no model is set up to read it');

    // The cheap tier first (distilling rules from a page is a narrow job); the default model only
    // if the cheap one's answer is unusable. What it cost is logged, never shown.
    const vars = {
      role: ex.role,
      theirs: exampleBlock(ex.theirs),
      mine: ex.mine.length ? exampleBlock(ex.mine) : '',
    };
    const localOnly = await this.localOnlyFor(turn.notebookId);
    let rubric: StandardRubric | null = null;
    let reason = '';
    let tokens = 0;
    let usd = 0;
    let modelId = '';
    for (const taskClasses of [['utility.memory'], ['chat.default']]) {
      let outcome: UtilityOutcome | undefined;
      const answer = await this.deps.utility
        .json(STANDARD_PROMPT, vars, StandardRubric, {
          maxOutputTokens: 900,
          taskClasses,
          ...(localOnly && { localOnly: true }),
          outcome: (o) => {
            outcome = o;
          },
        })
        .catch(() => null);
      if (outcome) {
        tokens += outcome.inputTokens + outcome.outputTokens;
        usd += outcome.costUsd ?? 0;
        modelId = outcome.modelId ?? modelId;
      }
      if (!answer) {
        reason = outcome?.reason ?? 'the model did not answer';
        continue;
      }
      rubric = checkRubric(answer);
      if (rubric) break;
      reason = 'none of the rules it wrote were safe or specific enough to keep';
    }
    log.info(
      { thread_id: turn.threadId, model: modelId, tokens, usd: usd || undefined, learned: !!rubric },
      'distilled a standard from an example',
    );
    if (!rubric) return fail(reason);
    const path = standardPath(ex.role);
    const files = [...ex.theirs, ...ex.mine].filter((p) => !p.from.startsWith('pasted')).map((p) => p.from);
    const intro = ownWords(userText).slice(0, 240);
    const evidence = [
      {
        threadId: turn.threadId,
        messageId: turn.userMessageId,
        runId: turn.runId,
        quote: `${intro}${files.length ? ` (files: ${files.join(', ')})` : ''}`,
      },
    ];
    const base = {
      kind: 'preference' as const,
      targetPath: path,
      section: 'Standards',
      evidence,
      // Content the person shared, not their own rule: proposed whatever else is true.
      provenance: 'source_content' as const,
      note: ex.asked
        ? 'Distilled from an example you asked to learn from.'
        : 'Distilled from an example you shared.',
    };
    const filed = await this.consider(
      { ...base, text: standardText(ex.role, rubric), confidence: Math.min(rubric.confidence, 0.8) },
      { notebook: nb },
    );
    const diff = differenceText(ex.role, rubric);
    if (diff && ex.mine.length)
      await this.consider(
        { ...base, section: 'Your work', text: diff, confidence: Math.min(rubric.confidence, 0.7) },
        { notebook: nb },
      );
    if (filed)
      await say(
        'learned',
        `Learned ${who} standard`,
        filed.status === 'proposed' ? 'It is waiting in Memory for your yes.' : 'It is saved in Memory.',
      );
    else await fail('that standard is already in Memory');
  }

  /**
   * Compare a piece of the person's work with a standard they have kept: one call, a short
   * list of differences and suggested edits, citing the standard entry.
   */
  async compare(req: CompareRequest): Promise<CompareResponse> {
    const threads = this.deps.threads;
    const m = await threads?.getMessage(req.message_id);
    if (!threads || !m)
      throw new AncileError({
        code: 'memory.message_not_found',
        title: 'That message does not exist',
        hint: 'It may have been deleted. Pick another message.',
        status: 404,
        errorClass: 'permanent',
      });
    const work = [textOf(m.parts), ...m.parts.flatMap((p) => (p.type === 'file' && p.text ? [p.text] : []))]
      .join('\n\n')
      .trim()
      .slice(0, COMPARE_CHARS);
    const live = this.deps.index.live('STANDARDS/');
    const chosen =
      req.path && req.key
        ? this.deps.index.find(req.path, req.key)
        : (this.deps.index.search(work, { prefix: 'STANDARDS/', limit: 1 })[0] ?? live[0]);
    if (!chosen || chosen.superseded)
      throw new AncileError({
        code: 'memory.no_standard',
        title: 'There is no standard to compare with yet',
        hint: 'Show NVX Ancile an example of work you want to match ("this is how my manager writes updates") and keep the standard it suggests.',
        status: 404,
        errorClass: 'permanent',
      });
    if (!work)
      throw new AncileError({
        code: 'memory.nothing_to_compare',
        title: 'That message has no text to compare',
        hint: 'Pick a message with the work in it, or attach the file to it.',
        status: 422,
        errorClass: 'permanent',
      });
    let outcome: UtilityOutcome | undefined;
    const out = await this.deps.utility
      ?.json(COMPARE_PROMPT, { standard: chosen.text, work }, CompareResult, {
        maxOutputTokens: COMPARE_TOKENS,
        taskClasses: ['chat.default'],
        outcome: (o) => {
          outcome = o;
        },
        ...((await this.localOnlyFor(
          (
            await threads.getThread(m.thread_id).catch(() => undefined)
          )?.notebook_id,
          m.thread_id,
        )) && { localOnly: true }),
      })
      .catch(() => null);
    if (!out) {
      const why = outcome?.reason ?? 'no model is set up for this';
      log.warn({ reason: why, model: outcome?.modelId }, 'a comparison with a standard failed');
      throw new AncileError({
        code: 'memory.compare_unavailable',
        title: 'The comparison could not be done',
        hint: `${why[0]?.toUpperCase()}${why.slice(1)}. Try again, or pick a different default model.`,
        status: 503,
        errorClass: 'transient',
      });
    }
    return {
      standard: { path: chosen.path, key: chosen.key, text: chosen.text, commit: chosen.commit },
      summary: out.summary,
      differences: out.differences,
      suggestions: out.suggestions,
    };
  }

  /* ---- Mistakes -------------------------------------------------------------- */

  /**
   * The person corrected an answer: what was asked, what was done, what they wanted. A proposal
   * the first time; saved when it happens again (another message, this thread or another).
   */
  private async learnMistake(
    turn: TurnRecord,
    lesson: { asked: string; did: string; wanted: string },
    userText: string,
    nb: NotebookInfo | null | undefined,
  ): Promise<void> {
    const clean = (x: string) => cleanEntry(x).replace(/[.\s]+$/, '');
    const asked = clean(lesson.asked);
    const did = clean(lesson.did);
    const wanted = clean(lesson.wanted);
    if (asked.length < 4 || did.length < 4 || wanted.length < 4) return;
    const text = `**When asked ${asked}.** I did: ${did}. You wanted: ${wanted}.`;
    await this.mentioned(
      `${asked} ${wanted}`,
      { thread_id: turn.threadId, message_id: turn.userMessageId, at: this.now().toISOString() },
      (repeated, evidence) => ({
        kind: 'failure_lesson',
        targetPath: 'FAILURES/answer-corrections.md',
        section: 'Lessons',
        text,
        confidence: 0.75,
        evidence: evidence.map((e) =>
          e.messageId === turn.userMessageId ? { ...e, runId: turn.runId, quote: userText.slice(0, 300) } : e,
        ),
        provenance: 'user_message',
        passive: true,
        repeated,
        note: 'Learned from a correction of an answer.',
      }),
      nb,
    );
  }

  /**
   * "Update memory": the person asks for what they said in this message to be kept, after
   * memory heard a reversal and changed nothing. Their click is the request (GR3), so it is
   * saved with a note and Undo, replacing the nearest entry on the same subject.
   */
  async updateFromMessage(messageId: string): Promise<MemoryProposal> {
    const threads = this.deps.threads;
    const m = await threads?.getMessage(messageId);
    if (!threads || !m || m.role !== 'user')
      throw new AncileError({
        code: 'memory.message_not_found',
        title: 'That message does not exist',
        hint: 'It may have been deleted. Pick another message.',
        status: 404,
        errorClass: 'permanent',
      });
    const own = ownWords(textOf(m.parts));
    const det = await this.deps.utility
      ?.json(
        PROMPTS.detect,
        { assistant_message: '', user_message: own.slice(0, 2_000), edited_from: '' },
        CorrectionDetection,
      )
      .catch(() => null);
    // Without a model: the last sentence that is not only taking something back.
    const fallback =
      reversalStatement(own) ||
      own
        .split(/(?<=[.!])\s+/)
        .map((x) => x.trim())
        .filter((x) => x && !reversalOnly(x))
        .at(-1);
    const statement = det?.statement?.trim() || fallback;
    if (!statement)
      throw new AncileError({
        code: 'memory.nothing_to_save',
        title: 'There is nothing in that message to save',
        hint: 'Say what is true now ("I use US-style dates") and it will be saved.',
        status: 422,
        errorClass: 'permanent',
      });
    const thread = await threads.getThread(m.thread_id).catch(() => undefined);
    const nb = thread?.notebook_id ? await this.deps.notebook?.(thread.notebook_id).catch(() => null) : null;
    const p = await this.consider(
      {
        kind: 'preference',
        targetPath: 'USER.md',
        section: 'Preferences',
        text: asEntry(statement),
        confidence: 0.9,
        evidence: [{ threadId: m.thread_id, messageId, quote: own.slice(0, 300) }],
        provenance: 'user_message',
        explicit: true,
        reversal: true,
        note: 'You asked for this to be updated.',
      },
      { notebook: nb },
    );
    if (!p)
      throw new AncileError({
        code: 'memory.nothing_to_save',
        title: 'That is already what memory says',
        hint: 'Nothing needed changing.',
        status: 409,
        errorClass: 'permanent',
      });
    return p;
  }

  /**
   * An entry as words, for the "Used:" line of an answer. It is found by its key, in the file it
   * was read from or, if it was moved, wherever the one entry carrying that key is now. Shown as
   * it reads now, marked `edited` when a person changed the wording after the answer (`answeredAt`);
   * gone entirely, it is `removed` with no text. An earlier belief (superseded) is left out. (M6)
   */
  entryUsed(path: string, key: string, answeredAt?: string | null): ExplainMemoryUsed | null {
    const ix = this.deps.index;
    const e = ix.find(path, key) ?? ix.findByKey(key);
    if (!e) return { path, key, text: '', commit: '', state: 'removed' };
    if (e.superseded) return null;
    const edited = !!e.editedAt && !!answeredAt && e.editedAt > answeredAt;
    return { path: e.path, key, text: e.text, commit: e.commit, state: edited ? 'edited' : 'present' };
  }

  /* ---- Capture --------------------------------------------------------------- */

  /** After a turn is saved: learn from it, in the background. */
  afterTurn(turn: TurnRecord): Promise<void> {
    const done = (this.deps.guardWait ? this.deps.guardWait() : Promise.resolve())
      .then(() => this.captureOrQueue(turn))
      .then(async () => void (await this.retireTask(turn.runId)))
      .catch((err) => {
        log.warn({ err, thread_id: turn.threadId }, 'memory capture failed; nothing learned from this turn');
      });
    this.track(done);
    this.armIdle(turn.threadId);
    return done;
  }

  private async captureOrQueue(turn: TurnRecord): Promise<void> {
    if (!(await this.batchEnabled()) || (this.deps.idleMs ?? IDLE_MS) <= 0) return this.capture(turn);
    const user = await this.deps.threads?.getMessage(turn.userMessageId);
    const text = user && user.role === 'user' ? textOf(user.parts) : '';
    if (text && detectExplicit(text)) return this.capture(turn);
    this.queue.hold(turn);
  }

  private track(p: Promise<unknown>) {
    const done = p.then(
      () => undefined,
      () => undefined,
    );
    this.capturing.add(done);
    void done.finally(() => this.capturing.delete(done));
  }

  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** (Re)start the quiet timer for a thread. When it runs out, the thread is looked at once. */
  private armIdle(threadId: string) {
    const ms = this.deps.idleMs ?? IDLE_MS;
    if (ms <= 0) return;
    clearTimeout(this.idleTimers.get(threadId));
    const t = setTimeout(() => {
      this.idleTimers.delete(threadId);
      this.track(this.onIdle(threadId));
    }, ms);
    t.unref?.();
    this.idleTimers.set(threadId, t);
  }

  /**
   * A thread has been quiet. The one place idle work hangs from: passive memory today;
   * TODO(phase-5): project findings for a notebook thread.
   */
  async onIdle(threadId: string): Promise<void> {
    await this.queue.flush(threadId);
    await this.passiveSweep(threadId).catch((err) =>
      log.warn({ err, thread_id: threadId }, 'passive memory failed; nothing learned this time'),
    );
  }

  /** Stop the timers (a clean shutdown). */
  stop() {
    for (const t of this.idleTimers.values()) clearTimeout(t);
    this.idleTimers.clear();
    // Turns still waiting for a quiet moment are read now rather than lost.
    if (this.queue.size) this.track(this.queue.flush());
  }
  private get scopeHost(): ScopeHost {
    return { index: this.deps.index, remove: (p) => this.remove(p), consider: (c, o) => this.consider(c, o) };
  }
  retireTask = (taskId: string) => retireTask(this.scopeHost, taskId);
  mergeThreadScope = (from: string, into: string, retire = false) =>
    mergeThreadScope(this.scopeHost, from, into, retire);

  private readonly capturing = new Set<Promise<void>>();

  /**
   * Resolves once every capture started so far has finished (tests, and a
   * clean shutdown). Captures run in the background after a turn, so this is
   * how to know memory has reacted without polling against a clock.
   */
  async settled(): Promise<void> {
    while (this.capturing.size) await Promise.all([...this.capturing]);
  }

  /** Reject the pending proposals that quote an edited message (or one it replaced earlier). */
  private async withdrawSuperseded(editOfId: string): Promise<void> {
    const threads = this.deps.threads;
    if (!threads) return;
    const chain = new Set<string>();
    for (let id: string | null | undefined = editOfId; id && !chain.has(id); ) {
      chain.add(id);
      id = (await threads.getMessage(id))?.edit_of_id;
    }
    const waiting = await this.deps.proposals.list({ status: ['proposed'] });
    for (const p of waiting)
      if (p.evidence.some((e) => e.message_id && chain.has(e.message_id)))
        await this.deps.proposals.update(p.id, { status: 'rejected', decided: true });
  }

  private async capture(turn: TurnRecord): Promise<void> {
    const off = (await this.captureMode()) === 'off';
    const threads = this.deps.threads;
    const user = await threads?.getMessage(turn.userMessageId);
    const userText = user && user.role === 'user' ? textOf(user.parts) : '';
    const nb = turn.notebookId ? await this.deps.notebook?.(turn.notebookId).catch(() => null) : null;

    // 0. An edited message replaces the one it edits: a proposal still waiting that was
    //    drawn from the old wording is withdrawn (not written; the new turn derives afresh).
    if (user?.edit_of_id && threads) await this.withdrawSuperseded(user.edit_of_id);
    // 0. M2 / GR3: the person asked, in their own words, for something to be kept.
    //    Only the user's message is ever read here, never a tool result or a source.
    const ask = userText ? detectExplicit(userText) : null;
    if (ask) {
      const target = explicitTarget(ask, nb, turn.threadId);
      await this.consider(
        {
          kind: 'preference',
          ...target,
          text: ask.statement,
          confidence: 0.97,
          evidence: [
            { threadId: turn.threadId, messageId: turn.userMessageId, runId: turn.runId, quote: userText },
          ],
          provenance: 'user_message',
          explicit: true,
          note: ASKED_NOTE,
        },
        { notebook: nb },
      );
      // They have said what they want kept; the correction detector has nothing to add.
    }
    if (off) return;

    // 0b. Someone else's work shown as the bar to aim for: a standard, proposed (never saved unasked).
    const example = user && userText ? detectExample(userText, user.parts) : null;
    if (example)
      await this.learnExample(turn, example, userText, nb).catch(async (err) => {
        log.warn({ err, thread_id: turn.threadId }, 'could not learn a standard from the example');
        await this.deps.bus
          ?.publish({
            type: 'memory.note',
            message_id: turn.userMessageId,
            thread_id: turn.threadId,
            outcome: 'not_learned',
            title: `Couldn't learn your ${example.role}'s standard`,
            body: 'Something went wrong while saving it.',
          })
          .catch(() => undefined);
      });

    // 1. A correction of the assistant, in the user's own words. Taking something back
    //    ("scrap that", "I've moved to...") counts even with no answer to reply to.
    const reversal = reversalSignal(userText);
    let heard = false;
    // The detector said something about the message (even "nothing durable"): its word stands.
    let judged = false;
    try {
      if (!ask && !example && user && threads && this.deps.utility) {
        const original = user.edit_of_id ? await threads.getMessage(user.edit_of_id) : undefined;
        let assistant: { parts: Part[]; role: string; parent_id?: string | null } | undefined;
        if (original) {
          const all = await threads.messages(turn.threadId);
          assistant = all.find((m) => m.parent_id === original.id && m.role === 'assistant');
        } else if (user.parent_id) {
          const parent = await threads.getMessage(user.parent_id);
          if (parent?.role === 'assistant') assistant = parent;
        }
        const assistantText = assistant ? textOf(assistant.parts) : null;
        const editedFrom = original ? textOf(original.parts) : null;
        // What was asked before the answer being corrected: the "asked" of a lesson.
        const askedId = assistant?.parent_id;
        const asker = askedId ? await threads.getMessage(askedId) : undefined;
        const earlierRequest = asker?.role === 'user' ? ownWords(textOf(asker.parts)) : null;
        if (correctionSignal({ userText, assistantText, editedFrom })) {
          // The model sees only what the user wrote themselves: quotes, pasted
          // blocks and code are someone else's words and must not become memory.
          const own = ownWords(userText);
          const det = await this.deps.utility.json(
            PROMPTS.detect,
            {
              assistant_message: (assistantText ?? '').slice(0, 2_000),
              user_message: own.slice(0, 2_000),
              edited_from: editedFrom?.slice(0, 1_000) ?? '',
              earlier_request: earlierRequest?.slice(0, 600) ?? '',
            },
            CorrectionDetection,
          );
          judged = !!det;
          // 1a. The answer was wrong: what was asked, what was done, what was wanted. Said twice, it is kept.
          if (det?.is_correction && det.lesson && assistantText)
            await this.learnMistake(turn, det.lesson, userText, nb).catch((err) =>
              log.warn({ err }, 'could not note the mistake'),
            );
          if (
            det?.is_correction &&
            det.durable &&
            det.scope !== 'none' &&
            det.statement.trim() &&
            !staleStatement(det.statement, own, editedFrom)
          ) {
            const project = det.scope === 'notebook' && nb;
            const made = await this.consider(
              {
                kind: 'preference',
                targetPath: project ? `PROJECTS/${nb.slug}.md` : 'USER.md',
                section: project ? 'Decisions' : 'Preferences',
                text: asEntry(det.statement),
                ...(reversal && { reversal: true }),
                // Corrections are short. A long message is probably a paste, so
                // whatever it yields is proposed, never kept without a yes.
                confidence: own.length > LONG_MESSAGE ? Math.min(det.confidence, 0.6) : det.confidence,
                evidence: [
                  {
                    threadId: turn.threadId,
                    messageId: turn.userMessageId,
                    runId: turn.runId,
                    quote: userText,
                  },
                ],
                provenance: 'user_message',
              },
              { notebook: nb },
            );
            heard = !!made;
          }
        }
      }
      // A reversal the model made nothing of (it did not answer, or called it a one-off): what is
      // left once the take-back words are cut off is still what is true now. Proposed, never
      // saved unasked, and it replaces the entry it contradicts.
      if (reversal && !ask && !example && !heard && user && (!judged || contrast(userText))) {
        const statement = reversalStatement(userText);
        if (statement) {
          const project = !!nb && /\b(?:in|for|on)\s+(?:this|the)\s+(?:notebook|project)\b/i.test(userText);
          const made = await this.consider(
            {
              kind: 'preference',
              targetPath: project && nb ? `PROJECTS/${nb.slug}.md` : 'USER.md',
              section: project ? 'Decisions' : 'Preferences',
              text: statement,
              reversal: true,
              confidence: 0.7,
              evidence: [
                {
                  threadId: turn.threadId,
                  messageId: turn.userMessageId,
                  runId: turn.runId,
                  quote: userText,
                },
              ],
              provenance: 'user_message',
              note: 'You took something back, so this is proposed.',
            },
            { notebook: nb },
          );
          heard = !!made;
        }
      }
    } catch (err) {
      log.warn({ err, thread_id: turn.threadId }, 'could not act on what the person said');
    }
    // A reversal that taught memory nothing is said so, with a way to save it anyway.
    if (reversal && !ask && !example && !heard)
      await this.deps.bus
        ?.publish({
          type: 'memory.unchanged',
          message_id: turn.userMessageId,
          thread_id: turn.threadId,
          reason: 'reversal',
        })
        .catch(() => undefined);

    // 2. A tool that failed, then worked: a lesson.
    for (const e of failureEpisodes(turn.parts)) {
      // Paths are scrubbed before a model sees them and again as the lesson is written (lessonText).
      const line = (a: { tool: string; args: unknown; result: string }) =>
        scrubPaths(
          `- ${a.tool}(${JSON.stringify(a.args).slice(0, 200)}): ${a.result.split('\n')[0]?.slice(0, 200)}`,
        );
      const lesson =
        (await this.deps.utility
          ?.json(
            PROMPTS.lesson,
            {
              goal: scrubPaths(userText.slice(0, 500)),
              failed_steps: e.failed.map(line).join('\n'),
              successful_steps: line(e.succeeded),
              user_remarks: '',
            },
            FailureLesson,
          )
          .catch(() => null)) ?? lessonLocally(e);
      // The model found no cause worth keeping: an unexplained retry is not a lesson.
      if (lesson.skip) continue;
      await this.consider({
        kind: 'failure_lesson',
        targetPath: `FAILURES/${topicSlug(lesson.topic)}.md`,
        section: 'Lessons',
        text: lessonText(lesson),
        confidence: lesson.confidence,
        evidence: [{ threadId: turn.threadId, messageId: turn.assistantMessageId, runId: turn.runId }],
        provenance: 'run_outcome',
        // M8: one lucky retry is a suggestion; the same fix working twice, with a stated cause, is evidence.
        verified: episodeVerified(e, laterSuccesses(turn.parts, e), lesson),
      });
    }
  }
}
