/**
 * ------------------------------------------------------------------
 *  Title    |  Strongest at the ends
 *  Ref      |  M11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Models read the start and the end of a long block best
 *           |  and the middle worst. Passages arrive best first; this
 *           |  puts the best at the start and the second best at the
 *           |  end, the weakest in the middle.
 *  How      |  Even places first, then odd places backwards: a, c, e,
 *           |  ... f, d, b. Pure; every item stays, once.
 * ------------------------------------------------------------------
 */

export function strongestAtEnds<T>(bestFirst: readonly T[]): T[] {
  const front: T[] = [];
  const back: T[] = [];
  bestFirst.forEach((x, i) => {
    if (i % 2 === 0) front.push(x);
    else back.push(x);
  });
  return [...front, ...back.reverse()];
}
