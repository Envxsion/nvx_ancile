/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything: data and wording
 *  Ref      |  ROADMAP.md RL1 section 3.5 and 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a press would stop (GET /runs/stop-all), the press
 *           |  (POST /runs/stop-all), Resume for held automations, and
 *           |  the sentences that describe them.
 *  How      |  `useStopAllUi` holds whether the popover is open, so the
 *           |  status bar and Ctrl+K open the same one. Wording is pure
 *           |  and tested; counts only, never a title.
 * ------------------------------------------------------------------
 */

import type { StopAllKind, StopAllPreview, StopAllResult, StopCount } from '@nvx/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { api } from '../lib/api';

export const STOP_ALL_KEY = ['stop-all'] as const;

interface StopAllUi {
  open: boolean;
  setOpen: (open: boolean) => void;
}
export const useStopAllUi = create<StopAllUi>((set) => ({ open: false, setOpen: (open) => set({ open }) }));
export const openStopAll = () => useStopAllUi.getState().setOpen(true);

const NOUNS: Record<StopAllKind, [string, string]> = {
  chat_turn: ['answer', 'answers'],
  agent: ['agent run', 'agent runs'],
  research: ['research run', 'research runs'],
  factcheck: ['fact check', 'fact checks'],
  automation: ['automation', 'automations'],
  diagnostic: ['check', 'checks'],
  flow_try: ['flow try', 'flow tries'],
  claude_code: ['Claude Code turn', 'Claude Code turns'],
  compute: ['node action', 'node actions'],
  extension: ['extension run', 'extension runs'],
  engine: ['engine turn', 'engine turns'],
  import: ['import', 'imports'],
  embedding: ['meaning-search update', 'meaning-search updates'],
  terminal: ['agent terminal', 'agent terminals'],
};

const noun = (c: StopCount) => `${c.count} ${NOUNS[c.kind][c.count === 1 ? 0 : 1]}`;

/** "3 answers and 1 import", "an answer, 2 agent runs and 1 import". Empty when there are none. */
export function countsInWords(items: readonly StopCount[]): string {
  const parts = items.filter((i) => i.count > 0).map(noun);
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export const total = (items: readonly StopCount[]) => items.reduce((n, i) => n + i.count, 0);

/** The button's label: it says what happens. */
export function stopLabel(p: Pick<StopAllPreview, 'items'>): string {
  const words = countsInWords(p.items);
  return words ? `Stop ${words}` : 'Stop everything';
}

export function useStopAllPreview(enabled = true) {
  return useQuery({
    queryKey: STOP_ALL_KEY,
    queryFn: () => api.get<StopAllPreview>('/runs/stop-all'),
    enabled,
    staleTime: 5_000,
    refetchOnWindowFocus: false,
  });
}

export function useStopAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<StopAllResult>('/runs/stop-all'),
    onSettled: () => void qc.invalidateQueries({ queryKey: STOP_ALL_KEY }),
  });
}

export function useResumeAutomations() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ automations_held: false }>('/automations/resume'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: STOP_ALL_KEY });
      void qc.invalidateQueries({ queryKey: ['automations'] });
    },
  });
}
