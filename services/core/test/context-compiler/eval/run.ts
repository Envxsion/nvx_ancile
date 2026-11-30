/**
 * ------------------------------------------------------------------
 *  Title    |  Context compiler eval: running one case
 *  Ref      |  M11 · spec M11
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Run a case (the notes and passages a turn could carry,
 *           |  the model's window, the job) through the compiler's
 *           |  real entry points, the same hooks the memory service
 *           |  and the conductor call, and hand back what was kept.
 *  How      |  A real ContextCompiler over a memory receipt store.
 *           |  Memory goes through the pack hook and then the real
 *           |  packer (buildMemoryPack), passages through `ground`,
 *           |  so "the receipt says it was kept" is checked against
 *           |  what the packers actually took. Every weight comes from
 *           |  context-compiler/table.ts; nothing here sets one.
 * ------------------------------------------------------------------
 */

import type { ContextItem, ContextLeftOut, ContextMode, ModelConfig, SearchHit } from '@nvx/contracts';
import { ContextCompiler } from '../../../src/context-compiler/service';
import { MemoryReceiptStore, type ReceiptRow } from '../../../src/context-compiler/store';
import { buildMemoryPack, type InjectFile, memoryBudget } from '../../../src/memory/inject';
import { DEFAULT_MEMORY_CONFIG } from '../../../src/memory/service';
import { fakeModel } from '../../gateway/fake-provider';

export interface NoteSpec {
  path: string;
  key: string;
  /** About this many tokens once packed. */
  tokens: number;
  byYou?: boolean;
  /** `unconfirmed` or `disputed: ...` (what the memory service writes). */
  note?: string;
  confidence?: number;
  /** Set for retrieved files (lessons and standards). */
  relevance?: number;
  /** The words, when a case needs two notes to say the same thing. */
  text?: string;
}

export interface PassageSpec {
  n: number;
  score: number;
  /** About this many tokens once packed (a passage is cut at 1,800 characters). */
  tokens?: number;
  /** A passage read through a link to another notebook. */
  linked?: boolean;
}

export interface EvalCase {
  id: string;
  /** What the case proves, in a sentence. */
  proves: string;
  window: number;
  taskClass?: string;
  handoff?: boolean;
  /** The mode the compiler must choose. */
  mode: ContextMode;
  notes?: NoteSpec[];
  passages?: PassageSpec[];
  /** The memory budget the person set in config/memory.yaml (absent: the file's default). */
  configBudget?: { share_of_context: number; max_tokens: number };
  /** Notes the memory service never offered because of what they are (stale, refuted, replaced). */
  skipped?: { path: string; key: string; state: 'stale' | 'refuted' | 'superseded' }[];
  /** Ids that must be in, within the budget. */
  must: string[];
  /** Ids that must be left out, with the reason. */
  out?: Record<string, ContextLeftOut>;
  /** Anything else the case promises. */
  check?: (o: Outcome) => void;
}

export interface Outcome {
  row: ReceiptRow;
  /** Every line the receipt has, by id. */
  items: Map<string, ContextItem>;
  /** What the memory packer actually took, as `path#key`. */
  packed: string[];
  /** The passages the model was given, by chunk id, in the order it reads them. */
  grounded: string[];
  /** Each part's own header: the mode, the room and its sections' budgets. */
  parts: ReceiptRow['parts'];
}

const META: [RegExp, { priority: number; share: number; title: string }][] = [
  [/^AGENTS\.md$/, { priority: 100, share: 0.25, title: 'House rules' }],
  [/^USER\.md$/, { priority: 90, share: 0.25, title: 'About me' }],
  [/^TASKS\//, { priority: 88, share: 0.1, title: 'This task' }],
  [/^THREADS\//, { priority: 85, share: 0.1, title: 'This thread' }],
  [/^PROJECTS\//, { priority: 80, share: 0.3, title: 'Project' }],
  [/^FAILURES\//, { priority: 60, share: 0.12, title: 'Lessons' }],
  [/^MODELS\//, { priority: 50, share: 0.08, title: 'The model' }],
];

const retrieved = (path: string) => /^(FAILURES|STANDARDS)\//.test(path);

/** Text that packs to about `tokens` tokens. */
const wordsOf = (key: string, tokens: number) => {
  const n = Math.max(1, tokens * 4 - key.length - 6);
  return `${key} ${'w'.repeat(Math.max(0, n))}`;
};

export function filesOf(notes: NoteSpec[]): InjectFile[] {
  const byPath = new Map<string, NoteSpec[]>();
  for (const n of notes) byPath.set(n.path, [...(byPath.get(n.path) ?? []), n]);
  return [...byPath].map(([path, ns]) => {
    const meta = META.find(([re]) => re.test(path))?.[1] ?? { priority: 50, share: 0.1, title: path };
    return {
      path,
      commit: 'abc1234',
      title: meta.title,
      priority: meta.priority,
      budgetShare: meta.share,
      entries: ns.map((n) => ({
        key: n.key,
        text: n.text ?? wordsOf(n.key, n.tokens),
        ...(n.byYou && { byYou: true }),
        ...(n.note && { note: n.note }),
        ...(n.confidence !== undefined && { confidence: n.confidence }),
        ...(n.relevance !== undefined && { relevance: n.relevance }),
      })),
    };
  });
}

export const hitOf = (p: PassageSpec): SearchHit => ({
  kind: 'chunk',
  chunk_id: `chk_${p.n}`,
  source_id: `src_${p.n}`,
  source_title: `Source ${p.n}`,
  text: 'w'.repeat(Math.min(1_800, Math.max(40, (p.tokens ?? 400) * 4))),
  heading_path: [],
  page: p.n,
  char_start: 0,
  char_end: 100,
  score: p.score,
  rerank_score: null,
  ranks: { vector: p.n, text: p.n },
});

export async function runCase(c: EvalCase): Promise<Outcome> {
  const store = new MemoryReceiptStore();
  const compiler = new ContextCompiler({
    store,
    types: DEFAULT_MEMORY_CONFIG.types,
    handoff: async () => c.handoff === true,
    skipped: (paths) => (c.skipped ?? []).filter((s) => paths.includes(s.path)),
  });
  const turn = compiler.turn(
    {
      threadId: 'thr_eval',
      userMessageId: 'msg_user',
      assistantMessageId: 'msg_answer',
      taskClass: c.taskClass ?? 'chat.default',
    },
    { id: 'run_eval', traceId: 'trace_eval' },
  );
  const model: ModelConfig = { ...fakeModel('eval', 'script'), context_window: c.window };

  const packed: string[] = [];
  const files = filesOf(c.notes ?? []);
  for (const [part, fs] of [
    ['pinned', files.filter((f) => !retrieved(f.path))],
    ['ranked', files.filter((f) => retrieved(f.path))],
  ] as const) {
    if (!fs.length) continue;
    // What the memory service hands the hook: the budget memory.yaml asks for at this window.
    const asked = memoryBudget(c.window, c.configBudget ?? DEFAULT_MEMORY_CONFIG.budget);
    const sel = await (turn.memory(model, part) as NonNullable<ReturnType<typeof turn.memory>>)(fs, asked);
    // What the packer takes of what the compiler handed it: the receipt must say the same.
    for (const f of buildMemoryPack(sel.files, sel.budget).files)
      for (const k of f.entries) packed.push(`${f.path}#${k}`);
  }

  let grounded: string[] = [];
  if (c.passages?.length) {
    const limits = await turn.limits(undefined, model);
    const via = new Map(
      c.passages
        .filter((p) => p.linked)
        .map((p) => [`chk_${p.n}`, { link_id: 'lnk_1', notebook_id: 'nbk_2', notebook_title: 'Other' }]),
    );
    const g = await turn.ground(
      { hits: c.passages.map(hitOf), mode: 'hybrid', embedder: null, ms: 1 },
      limits,
      { query: 'q', notebookId: 'nbk_1', notebookTitle: 'Pumps', via },
    );
    grounded = g.trace.hits.map((h) => h.chunk_id);
  }

  // A turn with nothing to pack writes nothing: an empty receipt.
  const row: ReceiptRow = (await store.get('msg_answer')) ?? {
    message_id: 'msg_answer',
    thread_id: 'thr_eval',
    trace_id: 'trace_eval',
    parts: {},
    created_at: '',
    updated_at: '',
  };
  const items = new Map<string, ContextItem>();
  for (const p of Object.values(row.parts)) for (const i of p?.items ?? []) items.set(i.id, i);
  return { row, items, packed, grounded, parts: row.parts };
}
