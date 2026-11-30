/**
 * ------------------------------------------------------------------
 *  Title    |  Notes as a source
 *  Ref      |  NK2b · spec NK2b · conductor/
 *           |  retrieval.ts · context-compiler/
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook's notes are passages a turn can read, next
 *           |  to its sources, and an answer can cite one as "Note
 *           |  title, ¶3" and open the note at that paragraph.
 *  How      |  `notesRetriever` wraps the search the conductor
 *           |  already makes. For the notebook searched it looks in
 *           |  the notes (no model, no network: words only, rarer
 *           |  words weigh more), keeps the paragraphs that answer the
 *           |  question, and adds them to the search's hits as chunks
 *           |  with the id `note:<note id>:<paragraph>`. From there
 *           |  the context compiler, the numbering, the citation
 *           |  parts and the receipts treat them like every other passage.
 *           |  Who may read: `own` (the default) reads the notes in
 *           |  turns of that notebook, `linked` also through a
 *           |  context link, `off` never. A private notebook's notes
 *           |  go only to a reader that keeps its data on this
 *           |  computer (`localOnly`), and a lookup that fails counts
 *           |  as private. A search narrowed to sources the person
 *           |  @-mentioned reads no notes. Notes still in the Inbox
 *           |  (an agent made them and you have not kept them) are
 *           |  not read: agent text is not yours until you say so.
 *  Note     |  A note passage's score is placed among the search's:
 *           |  between 55% and 95% of the best passage found, by how
 *           |  well its words match, so a strong match ranks near the
 *           |  top and a note never crowds out a better source.
 *           |  `notesIntegrity` answers the citation check for note
 *           |  paragraphs (still there, changed, or the note gone).
 * ------------------------------------------------------------------
 */

import {
  type NoteParagraph,
  noteChunkId,
  paragraphsOf,
  parseNoteChunk,
  type SearchHit,
  type SearchResponse,
} from '@nvx/contracts';
import type { Retriever } from '../conductor/retrieval';
import {
  type PassageCheck,
  type PassageRef,
  passageHash,
  type SourceIntegrity,
} from '../knowledge/integrity';
import { logFor } from '../obs/logger';
import type { NotesService } from './service';

const log = logFor('notes');

const MAX_NOTES = 1_500;
const MAX_NOTE_CHARS = 200_000;
const PER_NOTE = 2;
const MIN_RELEVANCE = 0.4;

const STOP = new Set(
  (
    'a an the and or but if so of to in on at by for with from as is are was were be been being it its this that these those ' +
    'i you he she we they me my your our their us do does did done not no yes can could should would will shall may might ' +
    'what which who whom whose when where why how about into over under than then there here have has had having just ' +
    'also any some more most other such only own same too very get got give gave tell say said please'
  ).split(' '),
);

/** A light stem, the same for the question and the notes: "pricing", "prices" and "price" meet. */
export function stem(word: string): string {
  const w = word.toLowerCase();
  for (const end of ['ing', 'ed', 'es', 's', 'e']) {
    if (w.length - end.length >= 3 && w.endsWith(end)) return w.slice(0, -end.length);
  }
  return w;
}

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];

/** The stemmed words of a text, each once: what a question's content words are matched against. */
export const stemsOf = (text: string): Set<string> => new Set(wordsOf(text).map(stem));

/** The words of a question that say something: no filler, each once, stemmed. */
export function contentTerms(query: string): string[] {
  const out: string[] = [];
  for (const w of wordsOf(query)) {
    if (STOP.has(w)) continue;
    const s = stem(w);
    if (!out.includes(s)) out.push(s);
    if (out.length >= 16) break;
  }
  return out;
}

export interface NotePassage {
  note_id: string;
  notebook_id: string;
  title: string;
  paragraph: number;
  text: string;
  char_start: number;
  char_end: number;
  headings: string[];
  /** 0 to 1: how much of the question's weight this paragraph's words carry. */
  relevance: number;
  updated_at: string;
}

export interface NoteSourceDeps {
  svc: NotesService;
}

export class NotesSource {
  constructor(private readonly deps: NoteSourceDeps) {}

  private get d() {
    return this.deps.svc.deps;
  }

  /** A note's row, or undefined when it is gone (the citation check). */
  row(noteId: string) {
    return this.d.rows.getNote(noteId);
  }

  /** May this notebook's notes be read by this kind of turn? */
  async allowed(notebookId: string, o: { linked?: boolean | undefined; localOnly?: boolean | undefined }) {
    const level = await this.d.index.noteContext(notebookId).catch(() => 'off' as const);
    if (level === 'off' || (o.linked && level !== 'linked')) return false;
    // A lookup that fails counts as private: the notes stay where they are.
    const priv = await this.d.isPrivate(notebookId).catch(() => true);
    return !priv || o.localOnly === true;
  }

  /** The paragraphs of the notebook's notes that answer the question, best first. */
  async passages(a: {
    notebookId: string;
    query: string;
    limit: number;
    linked?: boolean;
    localOnly?: boolean;
  }): Promise<NotePassage[]> {
    const terms = contentTerms(a.query);
    if (!terms.length || !(await this.allowed(a.notebookId, a))) return [];
    const inbox = new Set(await this.d.index.inbox(a.notebookId).catch(() => [] as string[]));
    const notes = (await this.d.rows.notes(a.notebookId))
      .filter((n) => !n.deleted_at && !inbox.has(n.id))
      .slice(0, MAX_NOTES);

    interface Cand {
      note: (typeof notes)[number];
      p: NoteParagraph;
      /** The paragraph's own words, and the words of the headings above it. */
      words: Set<string>;
      heads: Set<string>;
    }
    const cands: Cand[] = [];
    const df = new Map<string, number>();
    for (const note of notes) {
      for (const p of paragraphsOf(note.content_md.slice(0, MAX_NOTE_CHARS))) {
        const words = new Set(wordsOf(p.text).map(stem));
        const heads = new Set(wordsOf(p.headings.join(' ')).map(stem));
        cands.push({ note, p, words, heads });
        for (const t of terms) if (words.has(t) || heads.has(t)) df.set(t, (df.get(t) ?? 0) + 1);
      }
    }
    if (!cands.length) return [];
    const n = cands.length;
    // Every word counts once; a word that few paragraphs hold counts up to twice (so "pump" in every
    // paragraph still counts, and "P-300" in one counts more). A word no paragraph holds ("often") only
    // counts once: it says nothing about which paragraph answers.
    const idf = (t: string) => {
      const d = df.get(t) ?? 0;
      return d === 0 ? 1 : 1 + Math.min(1, Math.log(1 + (n - d + 0.5) / (d + 0.5)) / Math.log(1 + n));
    };
    const total = terms.reduce((s, t) => s + idf(t), 0);
    const need = Math.min(2, terms.length);

    const scored: NotePassage[] = [];
    for (const { note, p, words, heads } of cands) {
      const title = new Set(wordsOf(note.title).map(stem));
      let got = 0;
      // The paragraph's own words count fully; a word only in a heading above it, or in the note's title,
      // counts half, so not every paragraph under "Pump decisions" is about the pump.
      let matched = 0;
      for (const t of terms) {
        if (words.has(t)) {
          got += idf(t);
          matched += 1;
        } else if (heads.has(t) || title.has(t)) {
          got += idf(t) * 0.5;
          matched += 0.5;
        }
      }
      const relevance = total > 0 ? got / total : 0;
      if (matched < need || relevance < MIN_RELEVANCE) continue;
      scored.push({
        note_id: note.id,
        notebook_id: note.notebook_id,
        title: note.title || 'Untitled note',
        paragraph: p.n,
        text: p.text,
        char_start: p.start,
        char_end: p.end,
        headings: p.headings,
        relevance: Math.min(1, relevance),
        updated_at: note.updated_at,
      });
    }
    scored.sort(
      (x, y) =>
        y.relevance - x.relevance ||
        y.updated_at.localeCompare(x.updated_at) ||
        x.note_id.localeCompare(y.note_id) ||
        x.paragraph - y.paragraph,
    );
    const perNote = new Map<string, number>();
    const out: NotePassage[] = [];
    for (const s of scored) {
      const have = perNote.get(s.note_id) ?? 0;
      if (have >= PER_NOTE) continue;
      perNote.set(s.note_id, have + 1);
      out.push(s);
      if (out.length >= a.limit) break;
    }
    return out;
  }
}

const rank = (h: SearchHit) => h.rerank_score ?? h.score;

/** A paragraph as the search's own kind of hit, scored among `top`. */
export function noteHit(p: NotePassage, top: number): SearchHit {
  return {
    kind: 'chunk',
    chunk_id: noteChunkId(p.note_id, p.paragraph),
    source_id: p.note_id,
    source_title: p.title,
    text: p.text,
    heading_path: [...p.headings, `¶${p.paragraph}`],
    page: null,
    char_start: p.char_start,
    char_end: p.char_end,
    score: Math.round(top * (0.55 + 0.4 * p.relevance) * 1e6) / 1e6,
    rerank_score: null,
    ranks: { vector: null, text: null },
    version: null,
  };
}

/** The search the conductor makes, plus the notebook's notes. A search that fails still gives the notes. */
export function notesRetriever(inner: Retriever, source: NotesSource): Retriever {
  return {
    async search(input) {
      const narrowed = !!input.sourceIds?.length;
      const found = narrowed
        ? []
        : await source
            .passages({
              notebookId: input.notebookId,
              query: input.query,
              limit: Math.max(1, Math.min(input.k, 8)),
              linked: input.linked === true,
              localOnly: input.localOnly === true,
            })
            .catch((err: unknown) => {
              log.warn({ err }, 'notes could not be read as a source; answering without them');
              return [] as NotePassage[];
            });
      let res: SearchResponse | null = null;
      try {
        res = await inner.search(input);
      } catch (err) {
        if (!found.length) throw err;
        log.warn({ err }, 'the sources could not be searched; answering from the notes');
      }
      if (!found.length && res) return res;
      const top = Math.max(0, ...(res?.hits ?? []).map(rank)) || 1;
      const hits = [...(res?.hits ?? []), ...found.map((p) => noteHit(p, top))]
        .map((h, i) => ({ h, i }))
        .sort((a, b) => rank(b.h) - rank(a.h) || a.i - b.i)
        .map((x) => x.h);
      return {
        hits,
        mode: res?.mode ?? 'text',
        embedder: res?.embedder ?? null,
        ms: res?.ms ?? 0,
        ...(res?.note && { note: res.note }),
      };
    },
  };
}

/**
 * The citation check, for note paragraphs as well as sources. A note paragraph is `current` while a paragraph
 * says the same words (it may have moved), `changed` when none does, `removed` when the note is gone.
 */
export function notesIntegrity(inner: SourceIntegrity | undefined, source: NotesSource): SourceIntegrity {
  return {
    async check(refs: PassageRef[]): Promise<PassageCheck[]> {
      const out: (PassageCheck | undefined)[] = refs.map(() => undefined);
      const rest: { at: number; ref: PassageRef }[] = [];
      for (const [at, ref] of refs.entries()) {
        const n = parseNoteChunk(ref.ref);
        if (!n) {
          rest.push({ at, ref });
          continue;
        }
        const row = await source.row(n.note_id);
        const base = {
          ...ref,
          source_title: row?.title ?? null,
          removed_at: null,
          merged_into: null,
          cited_version: null,
          current_version: null,
          version_kept: false,
        };
        if (!row) {
          out[at] = { ...base, state: 'removed' };
          continue;
        }
        const paras = paragraphsOf(row.content_md.slice(0, MAX_NOTE_CHARS));
        const same = ref.text_sha256 === null || paras.some((p) => passageHash(p.text) === ref.text_sha256);
        out[at] = { ...base, state: same ? 'current' : 'changed' };
      }
      if (rest.length) {
        const checked = inner ? await inner.check(rest.map((r) => r.ref)) : [];
        for (const [i, r] of rest.entries())
          out[r.at] =
            checked[i] ??
            ({
              ...r.ref,
              state: 'unknown',
              source_title: null,
              removed_at: null,
              merged_into: null,
              cited_version: null,
              current_version: null,
              version_kept: false,
            } satisfies PassageCheck);
      }
      return out as PassageCheck[];
    },
  };
}
