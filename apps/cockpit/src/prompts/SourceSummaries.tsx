/**
 * ------------------------------------------------------------------
 *  Title    |  A source's summaries from transformations
 *  Ref      |  W3 · contracts/prompts.ts (SourceSummary)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show, in a source's details, what each saved
 *           |  transformation made of it, and run one on it now.
 *  How      |  GET /transformations/results for this source, the
 *           |  transformations from the library, and a row each: the
 *           |  name and the model that answered, the summary behind a
 *           |  fold. Nothing shows until there is a transformation or
 *           |  a summary, so a source for someone with neither reads
 *           |  as before. Running one is POST /transformations/:id/run
 *           |  and says what it kept, or why it kept nothing.
 *  Note     |  A summary whose transformation was removed stays, named
 *           |  as such: removing a transformation does not take its
 *           |  summaries off the sources, and search still finds them.
 * ------------------------------------------------------------------
 */

import { Button, Select } from '@nvx/aperture';
import type { SourceSummary } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { runTransformation, runWords, usePrompts } from './api';

const resultsKey = (sourceId: string) => ['prompts', 'results', sourceId] as const;

export function SourceSummaries({ sourceId }: { sourceId: string }) {
  const id = useId();
  const library = usePrompts(null, { all: true });
  const results = useQuery({
    queryKey: resultsKey(sourceId),
    queryFn: async () =>
      (
        await api.get<{ summaries: SourceSummary[] }>(
          `/transformations/results?source=${encodeURIComponent(sourceId)}`,
        )
      ).summaries,
    staleTime: 15_000,
    retry: false,
  });
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const transformations = (library.data ?? []).filter((p) => p.kind === 'transformation');
  const summaries = results.data ?? [];
  if (!transformations.length && !summaries.length) return null;
  const nameOf = (tid: string) =>
    transformations.find((t) => t.id === tid)?.name ?? 'A removed transformation';

  const run = async () => {
    const t = transformations.find((x) => x.id === pick);
    if (!t) return;
    setBusy(true);
    try {
      const r = await runTransformation(t.id, sourceId);
      const w = runWords(r, t.name);
      notify({ level: r.status === 'saved' ? 'success' : 'warn', title: w.title, body: w.body });
      await queryClient.invalidateQueries({ queryKey: resultsKey(sourceId) });
    } catch (error) {
      notify({
        level: 'error',
        title: `${t.name} did not run`,
        body:
          error instanceof ApiCallError
            ? `${error.body.error.title}. ${error.body.error.hint}`
            : "That didn't reach Core. Check that NVX Ancile is running, then try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pmt-sum" aria-label="Summaries from transformations">
      {summaries.map((s) => (
        <details key={s.id} className="pmt-sum__item">
          <summary>
            {nameOf(s.transformation_id)} <span className="mute">· {s.model_id}</span>
          </summary>
          <p className="pmt-sum__text">{s.content_md}</p>
        </details>
      ))}
      {transformations.length ? (
        <div className="pmt-sum__run">
          <Select
            aria-label="Transformation to run on this source"
            id={id}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="">Run a transformation</option>
            {transformations.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Button type="button" size="sm" variant="quiet" disabled={!pick || busy} onClick={() => void run()}>
            {busy ? 'Running' : 'Run'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
