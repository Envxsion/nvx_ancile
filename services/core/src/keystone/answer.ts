/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: answers in place
 *  Ref      |  K4a · item 1 · DESIGN §13.11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A short answer to a question typed in the bar, from the
 *           |  cheapest tier that can hold it, citing the workspace's
 *           |  own search, streamed as it is written. Also: keep a
 *           |  finished answer as a thread to follow up.
 *  How      |  prepare() decides everything before a word is sent and
 *           |  throws an AncileError when it cannot (so the route
 *           |  answers with a plain error, not a half stream):
 *           |    - private: the notebook in view, the open thread's
 *           |      notebook or the thread's own scope is private, so
 *           |      only models on this computer are considered; none
 *           |      is `keystone.needs_local_model`, and nothing was
 *           |      searched, read or sent.
 *           |    - the model: registry.chain('utility.keystone'), the
 *           |      cheapest ready tier whose window holds the prompt.
 *           |    - reading: a notebook or thread is read only when its
 *           |      chip was confirmed (`read`); a chip with nothing
 *           |      behind it is refused.
 *           |    - search: passages and messages, words only. A hosted
 *           |      model sees only hits from notebooks that are not
 *           |      private, and passages only from the notebook in view.
 *           |  run() streams the events; a model that fails ends the
 *           |  stream with an `error` event, never a hang.
 *           |  DI3c, a ladder of answers: before any model is chosen,
 *           |  words that name one of Ancile's own views (rung 1; a
 *           |  decision model's pick is rung 2, off) are drawn by Core
 *           |  from its own data (`surface_open` first, no model, no
 *           |  tokens, a private notebook needs no model either); a
 *           |  question that asked to read something is never taken
 *           |  for a view. Otherwise the cheap model may add one
 *           |  surface to its words in the same request (rung 3,
 *           |  surfaceAnswer.ts): gate, checker, store, or dropped
 *           |  with the words standing. Open as a thread carries it.
 *  Note     |  Model calls go through the Gateway (fallbacks, breakers,
 *           |  cost). TODO(phase-5): K4 part 5 follow-ups: a tier that
 *           |  steps up when the cheap answer says it cannot tell.
 * ------------------------------------------------------------------
 */

import {
  ALL_ACTIONS,
  AncileError,
  boxOfKind,
  KEYSTONE_CITATIONS_MAX,
  type KeystoneAnswerEvent,
  type KeystoneAnswerRequest,
  type KeystoneCitation,
  type KeystoneModel,
  type KeystoneRead,
  type KeystoneToThreadRequest,
  type KeystoneViewDecl,
  type KeystoneViewMatch,
  type ModelConfig,
  type Part,
  paragraphLabel,
  paragraphsOf,
  SURFACE_FENCE,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import { currentContext } from '../context';
import { isLocalModel } from '../engines/local';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { contentTerms, stemsOf } from '../notes/source';
import { log } from '../obs/logger';
import type { ThreadRepo } from '../threads/repo';
import { agentRun, type KeptAnswers, MAX_OUTPUT_WITH_CARD, TIMEOUT_MS } from './agentRun';
import { needsLocal, noAnswer, readTargetGone, readTargetMissing } from './errors';
import type { GuidePassage } from './guide';
import {
  citedIn,
  GUIDE_SYSTEM,
  KNOWN_SYSTEM,
  type Material,
  SYSTEM,
  sizeOf,
  titleOf,
  userMessage,
} from './prompt';
import {
  BAR_SURFACE_ADDENDUM,
  BAR_TOOL_NAME,
  type KeystoneSurfaces,
  KNOWLEDGE_ADDENDUM,
  kindOfPartial,
} from './surfaceAnswer';
import type { KeystoneToolbox } from './toolbox';
import { type ViewOpened, viewLine } from './views';

export const TASK_CLASS = 'utility.keystone';
const PASSAGES = 5;
const MESSAGES = 3;
const MAX_OUTPUT = 500;

export interface PassageHit {
  source_id: string;
  chunk_id: string;
  title: string;
  text: string;
  char_start: number;
  char_end: number;
  version: number | null;
  notebook_id: string | null;
}

export interface MessageHit {
  thread_id: string;
  message_id: string;
  title: string;
  text: string;
  notebook_id: string | null;
}

export interface SearchOpts {
  /** The notebook in view, or null. */
  notebookId: string | null;
  /** The model that will see the hits is on this computer: nothing leaves it, so the search may be wide. */
  localOnly: boolean;
  signal: AbortSignal;
}

export interface KeystoneDeps {
  workspaceId: string;
  registry: Pick<ModelRegistry, 'chain' | 'tierOf'>;
  gateway: Pick<Gateway, 'stream'>;
  threads: Pick<ThreadRepo, 'createThread' | 'insertMessages' | 'patchThread'> &
    Partial<Pick<ThreadRepo, 'getThread'>>;
  /** Whether this scope keeps its data on this computer. Wiring answers yes for any doubt. */
  isPrivate(scope: { notebookId: string | null; threadId: string | null }): Promise<boolean>;
  search: {
    passages(q: string, o: SearchOpts): Promise<PassageHit[]>;
    messages(q: string, o: SearchOpts): Promise<MessageHit[]>;
  };
  /** The plain text of a notebook's notes, or null when it is gone. Called only for a confirmed chip. */
  readNotebook(id: string): Promise<string | null>;
  /** A thread's visible text, or null when it is gone. Called only for a confirmed chip. */
  readThread(id: string): Promise<{ title: string; notebookId: string | null; text: string } | null>;
  /** NK2b: the one note an "Ask about this note" answer reads, or null when it is gone. Called only when the request confirmed it. */
  note?: { get(id: string): Promise<{ title: string; notebookId: string; text: string } | null> };
  /** DI3c: the views the bar draws with no model, and the surface a model may add to its words. Unbound: neither. */
  surfaces?: KeystoneSurfaces;
  /** The tools the model decides with (lookups, guide, workspace, web). Unbound: the bar answers as it did before them. */
  toolbox?: KeystoneToolbox;
}

/**
 * The paragraphs of one note that go to the answer, as numbered material: the ones that share the most words
 * with the question (the first ones when none do), at most KEYSTONE_CITATIONS_MAX, the best first.
 */
export function noteCitations(
  question: string,
  note: { title: string; notebookId: string; text: string },
  noteId: string,
): KeystoneCitation[] {
  const terms = contentTerms(question);
  const picked = paragraphsOf(note.text)
    .map((p, i) => {
      const words = stemsOf(`${p.headings.join(' ')} ${p.text}`);
      return { p, i, s: terms.filter((t) => words.has(t)).length };
    })
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, KEYSTONE_CITATIONS_MAX);
  return picked.map(({ p }, k) => ({
    n: k + 1,
    kind: 'note' as const,
    title: paragraphLabel(note.title, p.n),
    snippet: snippet(p.text, 400),
    notebook_id: note.notebookId,
    note_id: noteId,
    paragraph: p.n,
  }));
}

/** K5: the registry actions a question about NVX Ancile names ("float a window" is float-pane), best first, at most four. */
export function actionsFor(question: string): { id: string; label: string }[] {
  const terms = [...new Set(question.toLowerCase().match(/[a-z]{4,}/g) ?? [])]
    .filter(
      (w) =>
        !['what', 'does', 'work', 'with', 'this', 'that', 'have', 'from', 'about', 'there', 'where'].includes(
          w,
        ),
    )
    .map((w) => w.slice(0, 5));
  if (!terms.length) return [];
  return ALL_ACTIONS.map((a) => {
    const words = `${a.id.replace(/-/g, ' ')} ${a.label}`.toLowerCase().match(/[a-z]+/g) ?? [];
    return { a, n: terms.filter((t) => words.some((w) => w.startsWith(t))).length };
  })
    .filter((x) => x.n > 0)
    .sort((x, y) => y.n - x.n || x.a.id.length - y.a.id.length)
    .slice(0, 4)
    .map((x) => ({ id: x.a.id, label: x.a.label }));
}

export interface Prepared {
  question: string;
  /** K5: the guide sections the answer was given, for the source line (the model does not write it). */
  guide?: { title: string; section?: string | undefined }[];
  chain: ModelConfig[];
  /** Null on rung 1: a view drew the answer and no model was asked. */
  model: KeystoneModel | null;
  private: boolean;
  read: KeystoneRead;
  citations: KeystoneCitation[];
  material: Material;
  scope: { notebookId: string | null; threadId: string | null };
  /** The model decides with tools (a tool-taking model, no chip reading, a bound toolbox); else the answer is as before. */
  agent?: boolean;
  /** The guide passages the Cockpit sent: candidates `guide_search` may serve, never a decision. */
  guideCandidates?: readonly GuidePassage[];
  /** K5: a lookup the words named could not draw (not found, service down, off, private): this plain line is the answer. */
  said?: string;
  /** Rung 1: the words named a view, and the registry has already made its surface. */
  view?: {
    match: KeystoneViewMatch;
    decl: KeystoneViewDecl | undefined;
    opened: ViewOpened;
    /** 1: the words named it. 2: a decision model picked it (y says which route). */
    rung: 1 | 2;
    by?: string;
  };
}

const snippet = (s: string, n = 300) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

export function keystoneAnswers(deps: KeystoneDeps) {
  const modelOf = (m: ModelConfig): KeystoneModel => ({
    id: m.id,
    name: m.display_name,
    tier: deps.registry.tierOf(m),
    local: isLocalModel(m),
  });

  /** The ready models to try, cheapest capable first; only models on this computer when private. */
  function chainFor(isPrivate: boolean, tokens: number): ModelConfig[] {
    const asked = deps.registry.chain(TASK_CLASS, null, {
      ctxTokens: tokens,
      ...(isPrivate && { local: true }),
    });
    return isPrivate ? asked.filter((m) => isLocalModel(m)) : asked;
  }

  async function prepare(req: KeystoneAnswerRequest, signal: AbortSignal): Promise<Prepared> {
    const notebookId = req.notebook_id ?? null;
    const threadId = req.thread_id ?? null;
    // A note as the scope leaves the notebook and thread switches unread (they are not checked either).
    if (req.read.notebook && !notebookId && !req.read.note) throw readTargetMissing('notebook');
    if (req.read.thread && !threadId && !req.read.note) throw readTargetMissing('thread');
    // NK2b: "Ask about this note": the note is the answer's only scope, and it is read only when the request says
    // so (the row you chose said "Ask about this note"), never because a switch was left on.
    const noteId = req.note_id ?? null;
    if (req.read.note && !noteId) throw readTargetMissing('note');
    const aboutNote = noteId && req.read.note ? ((await deps.note?.get(noteId)) ?? null) : null;
    if (noteId && req.read.note && !aboutNote) throw readTargetGone('note');

    // Private if the notebook in view, the open thread's notebook or the thread's own scope says so.
    const threadNotebook = threadId
      ? ((await deps.threads.getThread?.(threadId))?.notebook_id ?? null)
      : null;
    const scopes = [
      { notebookId, threadId },
      ...(threadNotebook && threadNotebook !== notebookId ? [{ notebookId: threadNotebook, threadId }] : []),
      // The note's own notebook counts, wherever the bar was opened.
      ...(aboutNote && aboutNote.notebookId !== notebookId
        ? [{ notebookId: aboutNote.notebookId, threadId: null }]
        : []),
    ];
    const isPrivate = (await Promise.all(scopes.map((s) => deps.isPrivate(s)))).some(Boolean);
    const where = { notebookId, threadId };

    // Rung 1 (DI3c): the words name one of Ancile's own views and nothing else. Core draws it from its own data:
    // no model is asked, so a private notebook needs none and nothing about it leaves this computer. A question
    // that asked to read a notebook, a thread or a note is a question about those, not a request for a view.
    // With the toolbox bound, the words never choose this route: only the person's choice of the free preview row
    // does (`preview`). Otherwise Enter on Answer asks the model, which has the same lookups as tools.
    const previewOk = req.preview === true || !deps.toolbox?.bound;
    const views = previewOk ? deps.surfaces?.views : undefined;
    const asked =
      views && !noteId && !req.read.notebook && !req.read.thread ? views.match(req.question) : null;
    if (views && asked) {
      const opened = await views.open(asked, where, isPrivate);
      if (opened && 'say' in opened)
        return {
          question: req.question,
          chain: [],
          model: null,
          private: isPrivate,
          read: { notebook: false, thread: false },
          citations: [],
          material: { citations: [] },
          scope: where,
          said: opened.say,
        };
      if (opened && 'surface' in opened)
        return {
          question: req.question,
          chain: [],
          model: null,
          private: isPrivate,
          read: { notebook: false, thread: false },
          citations: [],
          material: { citations: [] },
          scope: where,
          view: { match: asked, decl: views.declOf(asked.id), opened, rung: 1 },
        };
    }
    // Rung 2 (off until measured): the words missed, but a decision model may pick one of the views.
    if (views && !asked && !noteId && !req.read.notebook && !req.read.thread) {
      const picked = await deps.surfaces?.decide(req.question, isPrivate, signal);
      const got = picked ? await views.open(picked.match, where, isPrivate) : null;
      const opened = got && 'surface' in got ? got : null;
      if (picked && opened)
        return {
          question: req.question,
          chain: [],
          model: null,
          private: isPrivate,
          read: { notebook: false, thread: false },
          citations: [],
          material: { citations: [] },
          scope: where,
          view: { match: picked.match, decl: views.declOf(picked.match.id), opened, rung: 2, by: picked.by },
        };
    }

    // The cheapest capable model first: the answer is chosen before anything is searched or read, so a
    // private notebook with no model of its own costs nothing and leaks nothing.
    let chain: ModelConfig[];
    try {
      chain = chainFor(isPrivate, 2000);
    } catch (err) {
      if (isPrivate && err instanceof AncileError && err.code === 'routing.no_route') throw needsLocal();
      throw err;
    }
    if (!chain.length) {
      if (isPrivate) throw needsLocal();
      throw noAnswer();
    }
    const head = chain[0] as ModelConfig;
    const model = modelOf(head);
    // A hosted model never sees a private notebook, even when the person is not looking at it.
    const hostedOk = async (hitNotebook: string | null, hitThread: string | null) =>
      model.local || !(await deps.isPrivate({ notebookId: hitNotebook, threadId: hitThread }));

    // The model decides with tools when it can: a tool-taking model, a bound toolbox, and nothing the person asked
    // to have read (a notebook or thread in the prompt must never be a model's to send out in a search).
    const agent =
      !!deps.toolbox?.bound &&
      !!deps.surfaces &&
      head.capabilities.includes('tools') &&
      !aboutNote &&
      !req.read.notebook &&
      !req.read.thread &&
      !req.read.note;

    if (req.guide?.length && !aboutNote && !agent) {
      // K5: a question about NVX Ancile itself. The guide passages the app found are the whole material (no workspace
      // search), capped, and the model is given only the actions the question names.
      const material: Material = {
        citations: [],
        guide: req.guide,
        actions: actionsFor(`${req.question} ${req.guide.map((g) => g.title).join(' ')}`),
      };
      const fitted = chainFor(isPrivate, sizeOf(req.question, material));
      return {
        question: req.question,
        guide: req.guide.map((g) => ({ title: g.title, section: g.section })),
        chain: fitted.length ? fitted : chain,
        model: fitted[0] ? modelOf(fitted[0]) : model,
        private: isPrivate,
        read: { notebook: false, thread: false },
        citations: [],
        material,
        scope: where,
      };
    }
    if (aboutNote && noteId) {
      // Nothing else is searched or read: the paragraphs of this note are all the answer has.
      const material: Material = { citations: noteCitations(req.question, aboutNote, noteId) };
      const fitted = chainFor(isPrivate, sizeOf(req.question, material));
      return {
        question: req.question,
        chain: fitted.length ? fitted : chain,
        model: fitted[0] ? modelOf(fitted[0]) : model,
        private: isPrivate,
        read: { notebook: false, thread: false, note: true },
        citations: material.citations as KeystoneCitation[],
        material,
        scope: where,
      };
    }

    const opts: SearchOpts = { notebookId, localOnly: model.local, signal };
    // Words only. A hosted model gets passages from the notebook in view and nowhere else.
    const [passages, messages] = await Promise.all([
      model.local || notebookId
        ? deps.search.passages(req.question, opts).catch(() => [] as PassageHit[])
        : Promise.resolve([] as PassageHit[]),
      deps.search.messages(req.question, opts).catch(() => [] as MessageHit[]),
    ]);

    const citations: KeystoneCitation[] = [];
    for (const p of passages) {
      if (citations.filter((c) => c.kind === 'passage').length >= PASSAGES) break;
      if (!(await hostedOk(p.notebook_id ?? notebookId, null))) continue;
      citations.push({
        n: citations.length + 1,
        kind: 'passage',
        title: p.title,
        snippet: snippet(p.text),
        notebook_id: p.notebook_id ?? notebookId,
        source_id: p.source_id,
        chunk_id: p.chunk_id,
        char_start: p.char_start,
        char_end: p.char_end,
        version: p.version,
      });
    }
    let nMessages = 0;
    for (const m of messages) {
      if (nMessages >= MESSAGES) break;
      if (!(await hostedOk(m.notebook_id, m.thread_id))) continue;
      nMessages += 1;
      citations.push({
        n: citations.length + 1,
        kind: 'message',
        title: m.title,
        snippet: snippet(m.text),
        notebook_id: m.notebook_id,
        thread_id: m.thread_id,
        message_id: m.message_id,
      });
    }

    // Reading asks first: only a chip the person confirmed is read.
    const material: Material = { citations };
    if (req.read.notebook && notebookId) {
      const text = await deps.readNotebook(notebookId);
      if (text === null) throw readTargetGone('notebook');
      material.notebook = { text };
    }
    if (req.read.thread && threadId) {
      const t = await deps.readThread(threadId);
      if (!t) throw readTargetGone('thread');
      if (!model.local && t.notebookId && (await deps.isPrivate({ notebookId: t.notebookId, threadId })))
        throw needsLocal();
      material.thread = { title: t.title, text: t.text };
    }

    // The window must hold what is now in the prompt: ask again with its real size.
    const fitted = chainFor(isPrivate, sizeOf(req.question, material));
    return {
      question: req.question,
      chain: fitted.length ? fitted : chain,
      model: fitted[0] ? modelOf(fitted[0]) : model,
      private: isPrivate,
      read: { notebook: !!material.notebook, thread: !!material.thread },
      citations,
      material,
      scope: where,
      ...(agent && {
        agent,
        ...(req.guide?.length && { guideCandidates: req.guide }),
      }),
    };
  }

  /** Rung 1: the surface first, before any model has been asked anything; nothing was spent. */
  async function* viewRun(
    p: Prepared & { view: NonNullable<Prepared['view']> },
  ): AsyncGenerator<KeystoneAnswerEvent> {
    const { surface, data, more, line } = p.view.opened;
    yield {
      type: 'surface_open',
      surface,
      size: boxOfKind(surface.kind),
      rung: p.view.rung,
      view: p.view.match.id,
      line: line ?? viewLine(p.view.decl, p.view.rung, p.view.by),
    };
    for (const m of more ?? [])
      yield { type: 'surface_open', surface: m, size: boxOfKind(m.kind), rung: p.view.rung, also: true };
    for (const d of data ?? [])
      yield { type: 'surface_data', surface_id: surface.id, path: d.path, value: d.value };
    yield { type: 'surface_done', surface_id: surface.id };
    for (const m of more ?? []) yield { type: 'surface_done', surface_id: m.id };
    yield { type: 'done', model_id: '', cited: [], input_tokens: 0, output_tokens: 0, cost_usd: 0 };
  }

  /** The last answers' tool results and cards, for "Open as a thread" to carry (in memory, newest last). */
  const kept: KeptAnswers = new Map();

  async function* run(p: Prepared, signal: AbortSignal): AsyncGenerator<KeystoneAnswerEvent> {
    if (p.agent && !p.said && !p.view) {
      yield* agentRun(deps, kept, p, signal);
      return;
    }
    if (p.said) {
      // K5: a lookup that could not draw says why in one line. No model was asked and nothing was spent.
      yield { type: 'delta', text: p.said };
      yield { type: 'done', model_id: '', cited: [], input_tokens: 0, output_tokens: 0, cost_usd: 0 };
      return;
    }
    if (p.view) {
      yield* viewRun({ ...p, view: p.view });
      return;
    }
    const model = p.model as KeystoneModel;
    yield { type: 'start', model, private: p.private, read: p.read, citations: p.citations };
    let text = '';
    let by = model.id;
    let input = 0;
    let output = 0;
    let cost: number | null = null;
    let tried = false;
    let drew = false;
    let building: string | undefined;
    const stop = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
    // Rung 3: the same cheap model may add one surface to its words, in the same request. Offered when the model
    // that answers first takes tools; the fallbacks are then only those that take them too, so a fallback never
    // receives a tool it cannot use (25 Nov: one tool-less free model among the fallbacks took the cards from every
    // answer in the bar).
    const toolChain = p.chain.filter((m) => m.capabilities.includes('tools'));
    const offered =
      toolChain.length && toolChain[0] === p.chain[0]
        ? (deps.surfaces?.tools(await deps.surfaces.cards()) ?? [])
        : [];
    const chain = offered.length ? toolChain : p.chain;
    // Nothing from the workspace, the guide or a note: the question is about the world, answered from what the
    // model knows (any question in natural language, a 555 timer's pins, how far the planets are).
    const known =
      !p.guide?.length &&
      !p.material.citations.length &&
      !p.material.notebook &&
      !p.material.thread &&
      !p.read.note;
    // K5: a surface the model draws says where it came from: the guide, or its own knowledge (never live data).
    const sourced = p.guide
      ? `From the guide: ${[...new Set(p.guide.map((g) => (g.section ? `${g.title} › ${g.section}` : g.title)))].join('; ')}.`
      : null;
    const surfaceLine =
      sourced ??
      (p.citations.length || p.read.notebook || p.read.thread || p.read.note
        ? undefined
        : `From the model’s own knowledge (${model.name}). Not live data.`);
    try {
      for await (const ev of deps.gateway.stream(
        chain,
        {
          system: `${p.guide ? GUIDE_SYSTEM : known ? KNOWN_SYSTEM : SYSTEM}${offered.length ? `${BAR_SURFACE_ADDENDUM}${p.guide ? ' Prefer an action card that does the thing when one of the listed ids fits; otherwise a compose card with the steps or the shortcut.' : KNOWLEDGE_ADDENDUM}` : ''}`,
          messages: [{ role: 'user', content: userMessage(p.question, p.material) }],
          temperature: 0.2,
          maxOutputTokens: offered.length ? MAX_OUTPUT_WITH_CARD : MAX_OUTPUT,
          ...(offered.length && { tools: offered }),
        },
        stop,
        { purpose: 'keystone' },
      )) {
        if (ev.type === 'model') by = ev.modelId;
        if (ev.type !== 'chunk') continue;
        // GEN2: the model has begun writing its surface; the bar shows the wireframe until the surface opens.
        if ((ev.chunk.type === 'tool_start' || ev.chunk.type === 'tool_args') && offered.length && !tried) {
          if (ev.chunk.tool !== BAR_TOOL_NAME) continue;
          const kind = ev.chunk.type === 'tool_args' ? kindOfPartial(ev.chunk.partial) : undefined;
          if (ev.chunk.type === 'tool_start' || (kind && kind !== building)) {
            building = kind ?? building;
            yield { type: 'surface_building', ...(kind && { kind }) };
          }
        } else if (ev.chunk.type === 'tool_call' && offered.length && !tried) {
          tried = true; // one call an answer: a second is ignored whether the first passed or not
          const made = await deps.surfaces?.fromModel(ev.chunk, {
            workspaceId: deps.workspaceId,
            notebookId: p.scope.notebookId,
            threadId: p.scope.threadId,
            traceId: currentContext()?.traceId ?? '0'.repeat(32),
            private: p.private,
            // Passages and notes the answer drew on may hold text that came from outside.
            tainted: p.citations.length > 0 || p.read.notebook || p.read.thread || !!p.read.note,
          });
          if (made?.ok) {
            drew = true;
            yield {
              type: 'surface_open',
              surface: made.surface,
              size: boxOfKind(made.surface.kind),
              rung: 3,
              ...(surfaceLine ? { line: surfaceLine } : {}),
            };
            yield { type: 'surface_done', surface_id: made.surface.id };
          } else {
            log.info({ reason: made?.reason ?? 'unbound', detail: made?.detail }, 'keystone.surface_dropped');
          }
        } else if (ev.chunk.type === 'text') {
          text += ev.chunk.delta;
          yield { type: 'delta', text: ev.chunk.delta };
        } else if (ev.chunk.type === 'finish') {
          input += ev.chunk.usage.inputTokens;
          output += ev.chunk.usage.outputTokens;
          if (ev.chunk.costUsd !== undefined) cost = (cost ?? 0) + ev.chunk.costUsd;
        }
      }
    } catch (err) {
      if (signal.aborted) return;
      log.warn({ err, model: by }, 'a Keystone answer could not be written');
      const e = err instanceof AncileError ? err : noAnswer(err);
      yield { type: 'error', error: { code: e.code, title: e.title, hint: e.hint } };
      return;
    }
    if (!text.trim() && !drew) {
      const e = noAnswer();
      yield { type: 'error', error: { code: e.code, title: e.title, hint: e.hint } };
      return;
    }
    if (sourced && text.trim()) {
      // K5: the source is Core's own line, from the sections it was given: the model cannot invent one.
      yield { type: 'delta', text: `\n\n${sourced}` };
      text += `\n\n${sourced}`;
    }
    yield {
      type: 'done',
      model_id: by,
      cited: citedIn(text, p.citations.length),
      input_tokens: input,
      output_tokens: output,
      cost_usd: cost,
    };
  }

  /** "Open as a thread": the question and its answer, carried into a new thread to follow up in. */
  async function toThread(req: KeystoneToThreadRequest): Promise<{ thread_id: string }> {
    const traceId = currentContext()?.traceId ?? '0'.repeat(32);
    const thread = await deps.threads.createThread({
      id: `thr_${ulid()}`,
      workspace_id: deps.workspaceId,
      title: titleOf(req.question),
      ...(req.notebook_id ? { notebook_id: req.notebook_id } : {}),
    });
    const userId = `msg_${ulid()}`;
    const answerId = `msg_${ulid()}`;
    // The surface goes with the answer: a copy that belongs to the new thread, and the block that shows it.
    // An answer that used tools carries what they found (the thread's model can follow up on it) and every card.
    const had = req.answer_id ? kept.get(req.answer_id) : undefined;
    const ids = [...new Set([...(had?.surfaceIds ?? []), ...(req.surface_id ? [req.surface_id] : [])])];
    const copies = (
      await Promise.all(
        ids.map((id) =>
          deps.surfaces?.carry(id, { id: thread.id, notebookId: req.notebook_id ?? null }).catch(() => null),
        ),
      )
    ).filter((c): c is NonNullable<typeof c> => !!c);
    const answerText = copies.length
      ? `${req.answer}${copies.map((c) => `\n\n\`\`\`${SURFACE_FENCE}\n${c.id}\n\`\`\``).join('')}`
      : req.answer;
    const toolParts: Part[] = (had?.steps ?? []).flatMap((s): Part[] => [
      { type: 'tool_call', call_id: s.callId, tool: s.tool, args: s.args },
      { type: 'tool_result', call_id: s.callId, ok: s.ok, result: s.result },
    ]);
    await deps.threads.insertMessages([
      {
        id: userId,
        thread_id: thread.id,
        parent_id: null,
        role: 'user',
        parts: [{ type: 'text', text: req.question }],
        status: 'complete',
        trace_id: traceId,
        provenance: { typed_by_person: true, from: 'keystone' },
      },
      {
        id: answerId,
        thread_id: thread.id,
        parent_id: userId,
        role: 'assistant',
        parts: [...toolParts, { type: 'text', text: answerText }],
        status: 'complete',
        model_id: req.model_id ?? null,
        trace_id: traceId,
        provenance: { from: 'keystone', citations: req.citations },
      },
    ]);
    await deps.threads.patchThread(thread.id, { root_message_id: userId, active_head_id: answerId });
    return { thread_id: thread.id };
  }

  return { prepare, run, toThread };
}

export type KeystoneAnswers = ReturnType<typeof keystoneAnswers>;
