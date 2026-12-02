/**
 * ------------------------------------------------------------------
 *  Title    |  The abstain gate for what a store offers wholesale
 *  Ref      |  RX1 · memory/gates.ts (RELEVANCE_BAR, M8)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Memory notes and skills are not found by a word, so
 *           |  every one of them could be offered. Say which are close
 *           |  enough to the question to be worth a place, and offer
 *           |  none when none is.
 *  How      |  An item passes when its words are close enough (the
 *           |  memory module's own bar, `RELEVANCE_BAR`, as before) or
 *           |  when its meaning is (local embeddings, held to
 *           |  MEANING_BAR, which is higher because that scale does
 *           |  not start at zero). Either one is enough, so an item
 *           |  whose words clear the old bar is never lost because a
 *           |  model scored it a hair higher. Nothing here reads what
 *           |  the question is about.
 * ------------------------------------------------------------------
 */

import { similarity } from '../memory';
import { clearsBar } from '../memory/gates';
import type { Neighbour } from '../memory/neighbours';
import { MEANING_BAR } from './table';

export const clearsAbstainBar = (
  n: Pick<Neighbour<unknown>, 'score' | 'by'>,
  query: string,
  text: string,
): boolean => (n.by === 'meaning' && n.score >= MEANING_BAR) || clearsBar(similarity(query, text));
