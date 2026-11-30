/**
 * ------------------------------------------------------------------
 *  Title    |  Test search
 *  Ref      |  SR3 · M11 · docs/api.md (Test search)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ask a notebook a question without starting a thread
 *           |  and see how its passages ranked: in what order, with
 *           |  which score parts (the final score, the reranker's,
 *           |  the rank by meaning and by words), and whether a turn
 *           |  in the chosen mode would give each to the model, and
 *           |  if not why.
 *  How      |  GET /notebooks/:id/search-test. It opens from a quiet
 *           |  icon in the Sources panel's bar and takes the panel
 *           |  over until Done. Nothing is saved and no answer is
 *           |  made. The mode names are the compiler's (Balanced is
 *           |  the everyday turn).
 * ------------------------------------------------------------------
 */

import { Button, Input } from '@nvx/aperture';
import { type ContextLeftOut, type ContextMode, SearchTestResponse } from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { LEFT_OUT_WORDS } from '../receipt/ContextReceipt';

const n = (v: number) => v.toLocaleString('en-GB');

export const TEST_MODES: { mode: ContextMode; label: string; hint: string }[] = [
  { mode: 'balanced', label: 'Balanced', hint: 'An everyday question' },
  { mode: 'deep', label: 'Deep', hint: 'A harder question: more room, more passages' },
  { mode: 'minimal', label: 'Minimal', hint: 'A small window: the best passages only' },
  { mode: 'handoff', label: 'Handover', hint: 'Carrying on from another model' },
];

/** The first clause of why a passage did not go in. */
const WHY: Partial<Record<ContextLeftOut, string>> = {
  budget: 'Did not fit the room for passages',
  low_score: LEFT_OUT_WORDS.low_score,
};

export interface TestSearchViewProps {
  query: string;
  mode: ContextMode;
  state: 'idle' | 'searching' | 'error' | 'done';
  result: SearchTestResponse | null;
  /** Why the search failed, in words (title and what to do). */
  failure?: { title: string; hint: string } | null;
  onQuery: (q: string) => void;
  onMode: (m: ContextMode) => void;
  onRun: () => void;
  onDone: () => void;
}

const scoreWords = (h: SearchTestResponse['hits'][number]) =>
  [
    `score ${h.score.toFixed(3)}`,
    h.rerank_score != null ? `reranked ${h.rerank_score.toFixed(3)}` : 'not reranked',
    `meaning ${h.ranks.vector ?? 'none'}`,
    `words ${h.ranks.text ?? 'none'}`,
  ].join(' · ');

export function TestSearchView(p: TestSearchViewProps) {
  const r = p.result;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (p.query.trim() && p.state !== 'searching') p.onRun();
  };
  return (
    <div className="panel tsearch">
      <div className="panel__bar">
        <span className="mute">Test search</span>
        <Button type="button" size="sm" onClick={p.onDone}>
          Done
        </Button>
      </div>
      <form className="tsearch__form" onSubmit={submit}>
        <Input
          size="sm"
          value={p.query}
          placeholder="Ask what you would ask in a thread"
          aria-label="What to search for"
          onChange={(e) => p.onQuery(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={!p.query.trim() || p.state === 'searching'}>
          Search
        </Button>
      </form>
      <div className="tsearch__modes" role="group" aria-label="Which kind of turn to try it as">
        {TEST_MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            className="chip"
            title={m.hint}
            aria-pressed={p.mode === m.mode}
            onClick={() => p.onMode(m.mode)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {p.state === 'searching' ? <p className="mute">Searching…</p> : null}
      {p.state === 'error' ? (
        <p className="tsearch__fail" role="alert">
          {p.failure?.title ?? 'The search did not finish'}. {p.failure?.hint ?? 'Try again.'}
        </p>
      ) : null}
      {r && p.state === 'done' ? (
        <>
          <p className="mute tsearch__sum">
            <span data-num>{n(r.evidence_budget)}</span> tokens of this model’s{' '}
            <span data-num>{n(r.window)}</span> are set aside for passages in this mode. Searched by{' '}
            {r.search_mode}
            {r.embedder ? ` (${r.embedder.replace(/^local\//, '')})` : ''} in{' '}
            <span data-num>{Math.round(r.ms)}</span> ms.
          </p>
          {r.hits.length === 0 ? <p className="mute">Nothing in this notebook matched.</p> : null}
          <ol className="tsearch__hits">
            {r.hits.map((h) => (
              <li key={h.chunk_id} data-in={h.would_include || undefined}>
                <span className="tsearch__rank" data-num>
                  {h.rank}
                </span>
                <span className="tsearch__what" dir="auto">
                  {h.source_title}
                  {h.page != null ? `, p. ${h.page}` : ''}
                  {h.kind === 'insight' ? <span className="mute"> · summary</span> : null}
                </span>
                <span className="tsearch__verdict">
                  {h.would_include ? 'Goes in' : (WHY[h.left_out as ContextLeftOut] ?? 'Left out')}
                </span>
                <span className="mute tsearch__parts" data-num data-text="meta">
                  {scoreWords(h)}
                </span>
                <span className="tsearch__excerpt" dir="auto" title={h.excerpt}>
                  {h.excerpt}
                </span>
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}

/** Test search for one notebook. */
export function TestSearch({ notebookId, onDone }: { notebookId: string; onDone: () => void }) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<ContextMode>('balanced');
  const run = useMutation({
    mutationFn: (a: { q: string; mode: ContextMode }) =>
      api.get<SearchTestResponse>(
        `/notebooks/${encodeURIComponent(notebookId)}/search-test?q=${encodeURIComponent(a.q)}&mode=${a.mode}`,
        SearchTestResponse,
      ),
  });
  const said = run.error instanceof ApiCallError ? run.error.body.error : null;
  return (
    <TestSearchView
      query={query}
      mode={mode}
      state={run.isPending ? 'searching' : run.isError ? 'error' : run.data ? 'done' : 'idle'}
      result={run.data ?? null}
      failure={said ? { title: said.title, hint: said.hint } : null}
      onQuery={setQuery}
      onMode={(m) => {
        setMode(m);
        // The same query tried as another kind of turn: search again at once.
        if (query.trim() && run.data) run.mutate({ q: query.trim(), mode: m });
      }}
      onRun={() => run.mutate({ q: query.trim(), mode })}
      onDone={onDone}
    />
  );
}
