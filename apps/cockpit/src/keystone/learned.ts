/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: which model is best at this, for me?
 *  Ref      |  IL1a · K2a provider registry · contracts/signals.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Answer "best model for fact checks" (or a model's name)
 *           |  with the signal layer's evidence: the record per model
 *           |  and task kind, how sure it is, and where to see more.
 *  How      |  GET /signals through the query cache (30 s), so typing
 *           |  does not ask again. "best", "which model" or "better"
 *           |  ranks the models for the task the words name (fact
 *           |  checks, small jobs, harder questions; everyday
 *           |  questions otherwise), records with enough evidence
 *           |  first. Any other query matches model names and task
 *           |  words. Each row opens Settings › What NVX Ancile has
 *           |  learned.
 *  Note     |  Nothing here calls a model. Only the shared records are
 *           |  read: a private notebook's own stay with it.
 * ------------------------------------------------------------------
 */

import type { SignalRecord, SignalsView } from '@nvx/contracts';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { settingsAt } from '../lib/settingsAt';
import { match } from './match';
import type { KItem, Provider } from './types';

const ASKS_BEST = /\b(best|better|which model|strongest|most reliable)\b/i;

/** The task kind the words name, for "best model for …". */
export function taskOf(q: string): string {
  const s = q.toLowerCase();
  if (/fact|check|verif/.test(s)) return 'factcheck.verify';
  if (/title|tag|summar|small|utility|quick/.test(s)) return 'utility';
  if (/hard|deep|research|reason/.test(s)) return 'chat.deep';
  return 'chat.default';
}

const line = (r: SignalRecord): string => {
  const n = Math.round(r.sample);
  const pct = r.rate === null ? null : Math.round(r.rate * 100);
  if (r.state === 'enough' && pct !== null) return `${pct}% held up · ${n} outcomes`;
  if (r.state === 'learning') return `Learning · ${n} so far`;
  return 'Nothing counted yet';
};

const rank = (r: SignalRecord) =>
  (r.state === 'enough' ? 2 : r.state === 'learning' ? 1 : 0) * 10 + (r.rate ?? r.prior);

export const learnedProvider: Provider = {
  id: 'learned',
  label: 'What NVX Ancile has learned',
  section: 'models',
  scopes: ['all'],
  deadlineMs: 1500,
  budget: 4,
  minChars: 3,
  core: true,
  search: async (q) => {
    const v = await queryClient.fetchQuery({
      queryKey: ['keystone', 'signals'],
      queryFn: () => api.get<SignalsView>('/signals'),
      staleTime: 30_000,
    });
    const shared = v.records.filter((r) => r.scope === 'global' && r.subject_kind === 'model');
    const go = settingsAt('models', 'learned');
    const item = (r: SignalRecord, best: boolean): KItem => ({
      key: `learned ${r.subject} ${r.task}`,
      section: 'models',
      title: best ? `Best for you at ${r.task_words}: ${r.name}` : `${r.name} on ${r.task_words}`,
      words: `${r.name} ${r.subject} ${r.task_words} best model record learned`,
      meta: line(r),
      icon: 'model',
      go,
    });
    if (ASKS_BEST.test(q)) {
      const task = taskOf(q);
      const ranked = shared
        .filter((r) => r.task === task && r.state !== 'no_evidence')
        .sort((a, b) => rank(b) - rank(a));
      if (ranked.length === 0)
        return [
          {
            key: `learned none ${task}`,
            section: 'models',
            title: 'Not enough evidence yet to say which model is best at this',
            meta: 'Records start with the first answers and checks',
            icon: 'model',
            go,
          },
        ];
      return ranked.slice(0, 3).map((r, i) => item(r, i === 0));
    }
    // Keystone's own matcher, as providers.ts `matching` does (kept here so the two files do not import each other).
    return shared
      .map((r) => item(r, false))
      .map((it) => ({ it, s: match(q, { title: it.title, words: it.words }).score }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.it);
  },
};
