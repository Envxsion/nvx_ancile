/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone's tool answers, as a hook
 *  Ref      |  K2a §3 · split out of Palette.tsx (25 Nov)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Answer what is typed in place when it is a small tool's
 *           |  job (a sum, a time zone, a colour, a hash, a timer, what
 *           |  a model costs), and list the running timers for "stop
 *           |  the timers".
 *  How      |  The tools are their own chunk, loaded only when the
 *           |  words could be a tool's (toolHint.ts). The answer is
 *           |  kept with the words it was made for, so one that lands
 *           |  after the next key is never shown for it. A model fit
 *           |  asks Core for this computer's memory once (kept 60 s).
 *  Note     |  Nothing here runs a tool's action: that is the row's
 *           |  Enter, in Palette.tsx.
 * ------------------------------------------------------------------
 */

import type { LocalModelsView } from '@nvx/contracts';
import { useEffect, useRef, useState } from 'react';
import { mightBeTool } from '../keystone/toolHint';
import type { ToolAnswer, ToolModel } from '../keystone/tools/types';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';

const LOCAL_MODELS_KEY = ['local-models'] as const;

/** What `query` and `toolQuery` (the words a tool may read) give: the tools' answers and the timers to stop. */
export function useToolAnswers(
  open: boolean,
  toolQuery: string,
  query: string,
  models: readonly ToolModel[],
): { toolAnswers: ToolAnswer[]; stopTimers: ReturnType<typeof import('../keystone/tools').timerRows> } {
  const [tools, setTools] = useState<{ q: string; answers: ToolAnswer[] }>({ q: '', answers: [] });
  const toolsMod = useRef<typeof import('../keystone/tools') | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the models and hardware are read when it runs
  useEffect(() => {
    const q = toolQuery.trim();
    if (!open || !q || !mightBeTool(q)) {
      setTools({ q: '', answers: [] });
      return;
    }
    let live = true;
    void import('../keystone/tools')
      .then(async (m) => {
        toolsMod.current = m;
        let hardware = queryClient.getQueryData<LocalModelsView>(LOCAL_MODELS_KEY)?.hardware ?? null;
        if (!hardware && /\b(fit|fits|run)\b/i.test(q))
          hardware =
            (
              await queryClient
                .fetchQuery({
                  queryKey: LOCAL_MODELS_KEY,
                  queryFn: () => api.get<LocalModelsView>('/local-models'),
                  staleTime: 60_000,
                })
                .catch(() => null)
            )?.hardware ?? null;
        const answers = await m.runTools(q, {
          now: new Date(),
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          models: models.map((x) => ({ id: x.id, name: x.name, price: x.price })),
          hardware,
        });
        if (live) setTools({ q, answers });
      })
      .catch(() => {
        if (live) setTools({ q, answers: [] });
      });
    return () => {
      live = false;
    };
  }, [open, toolQuery]);
  const toolAnswers = tools.q === toolQuery.trim() ? tools.answers : [];
  const stopTimers = /^(stop|cancel|clear)( the| my| all)? timers?$|^timers$/i.test(query.trim())
    ? (toolsMod.current?.timerRows() ?? [])
    : [];
  return { toolAnswers, stopTimers };
}
