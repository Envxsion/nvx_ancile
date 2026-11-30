/**
 * ------------------------------------------------------------------
 *  Title    |  Story context
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Build the ctx a state's render(ctx) is given, for the
 *           |  normal or the hard data set.
 * ------------------------------------------------------------------
 */

import type { DataSet } from './dims';
import { numbersFor, stringsFor } from './hard';
import type { StoryCtx } from './types';

export function hardOrNormal(data: DataSet, hooks: Pick<StoryCtx, 'api' | 'query' | 'ago'>): StoryCtx {
  const hard = data === 'hard';
  return {
    data,
    hard,
    str: stringsFor(data),
    num: numbersFor(data),
    list: (n, make) => {
      const count = typeof n === 'number' ? n : hard ? n.hard : n.normal;
      return Array.from({ length: count }, (_, i) => make(i));
    },
    ...hooks,
  };
}
