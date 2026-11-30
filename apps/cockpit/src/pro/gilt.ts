/**
 * ------------------------------------------------------------------
 *  Title    |  Pro's touch of gold
 *  Ref      |  PR2, PR4, SE3 (spec SB12) ·
 *           |  DESIGN.md §9 · packages/aperture/src/pro.css
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say, once, where the Pro gilt may be drawn: the edges,
 *           |  rings and progress (full), the marks (marks), and the
 *           |  outline that shows what Pro adds in a Pro build where
 *           |  Pro is not on for this person (teaser).
 *  How      |  From the licence the Cockpit already reads (the same
 *           |  query as edition.tsx, so a lapse announced on the bus
 *           |  repaints at once) and the "Pro styling" preference. A
 *           |  Free build, a licence not yet read, or styling Off,
 *           |  gives nothing: components then render no pro-gilt-*
 *           |  class at all, so a Free build looks as it always has.
 *  Note     |  Presentation only: what Pro unlocks is decided by Core.
 * ------------------------------------------------------------------
 */

import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { usePrefs } from '../state/prefs';
import { editionOf } from './edition';

export type ProStyle = 'on' | 'subtle' | 'off';

interface LicenceView {
  build: 'free' | 'pro';
  status: { tier: 'free' | 'pro' | 'max_access' };
  seat?: boolean;
}

export interface ProGilt {
  /** A Pro build (the licence says so). */
  build: boolean;
  /** Pro is on for this person. */
  active: boolean;
  /** The "Pro styling" setting. */
  style: ProStyle;
  /** Edges, rings, the gold fill and the long-run line: Pro on, styling On. */
  full: boolean;
  /** Marks and glyphs: Pro on, styling On or Subtle. */
  marks: boolean;
  /**
   * A Pro build where Pro is not on here (no licence, lapsed, or a team member without a seat): a thin outline and
   * the glyph show what Pro adds, never the gold fill. Subtle keeps only the glyph.
   */
  teaser: boolean;
}

export const NO_GILT: ProGilt = {
  build: false,
  active: false,
  style: 'on',
  full: false,
  marks: false,
  teaser: false,
};

/** Pure, for tests: where the gilt may be drawn for this licence and setting. */
export function proGiltOf(d: LicenceView | undefined, style: ProStyle): ProGilt {
  if (d?.build !== 'pro' || !d) return { ...NO_GILT, style };
  const active = editionOf(d) === 'pro';
  if (style === 'off') return { build: true, active, style, full: false, marks: false, teaser: false };
  return {
    build: true,
    active,
    style,
    full: active && style === 'on',
    marks: active,
    teaser: !active,
  };
}

export function useProGilt(): ProGilt {
  const q = useQuery(
    {
      queryKey: ['license', 'details'],
      queryFn: () => api.get<LicenceView>('/license/details'),
      staleTime: 30_000,
    },
    queryClient,
  ); // the app's own client, so a surface drawn outside a provider still reads the licence
  const style = usePrefs((s) => s.prefs.appearance.proStyle ?? 'on');
  return proGiltOf(q.data, style);
}

/** `cls` when `on`, else nothing: so an Off or Free window carries no gilt class at all. */
export const gilt = (on: boolean, cls: string): string => (on ? ` ${cls}` : '');
