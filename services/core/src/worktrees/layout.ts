/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: split, stack or serial
 *  Ref      |  RP2a item 6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two runs that need one folder are not always
 *           |  independent. Before a run gets its own worktree, its
 *           |  files (the ones it names) are set beside what the
 *           |  live runs in that folder are changing:
 *           |    split   different files: its own worktree from the
 *           |            same head, as before;
 *           |    stacked it names a file only the other run has made
 *           |            so far: its worktree starts from that run's
 *           |            work, taken in by a merge, never a rebase;
 *           |    serial  mostly the same files: it waits for the
 *           |            other run (the person can say otherwise).
 *  How      |  `decideLayout` is a pure function over the names and
 *           |  the peers. `collectPeers` reads the live runs' real
 *           |  files with git (a snapshot commit each, nothing in
 *           |  their folders touched). `namesIn` finds the file
 *           |  names in the words a person wrote.
 *  Note     |  No names, no guess: a run that says nothing about its
 *           |  files is split, as it always was. The decision and its
 *           |  reason are on the run's card; Move it onto the other
 *           |  run's branch (stack) and the explicit choice at start
 *           |  (`layout`) change it.
 * ------------------------------------------------------------------
 */

import type { WorktreeLayout } from '@nvx/contracts';

export interface Peer {
  run_id: string;
  /** Files it has changed so far (uncommitted work and its commits), from the repository root. */
  edited: string[];
  /** Files it has made that the head does not have. */
  added: string[];
  /** Files it named when it started. */
  names: string[];
}

const fold = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

/** Does the name a person gave point at this file ("login.ts" at "src/login.ts", or the whole path)? */
export function hits(name: string, file: string): boolean {
  const n = fold(name);
  const f = fold(file);
  return f === n || f.endsWith(`/${n}`) || n.endsWith(`/${f}`);
}

/** The file names in a person's words: things like src/login.ts, ./a.py, Makefile.toml. Never more than 40. */
export function namesIn(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(
    /(?:^|[\s"'`(])((?:\.{0,2}\/)?(?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z][A-Za-z0-9]{0,7})(?=$|[\s"'`),:;?!])/g,
  )) {
    const name = m[1] as string;
    if (/^\d+(\.\d+)+$/.test(name) || /^https?:/i.test(name)) continue;
    found.add(name.replace(/^\.\//, ''));
    if (found.size >= 40) break;
  }
  return [...found];
}

export interface Choice {
  /** The person's own say: `split` always splits; `serial` waits; `stacked` needs `after`. */
  layout?: 'split' | 'stacked' | 'serial';
  after?: string;
}

/** The layout for a run that names `mine`, next to the live `peers`. */
export function decideLayout(mine: string[], peers: Peer[], choice: Choice = {}): WorktreeLayout {
  if (choice.layout === 'split')
    return { kind: 'split', on: null, why: 'You asked for it to have its own folder.' };
  if (choice.layout === 'serial' && peers[0])
    return {
      kind: 'serial',
      on: choice.after ?? peers[0].run_id,
      why: 'You asked it to wait for the other run.',
    };
  if (choice.layout === 'stacked' && (choice.after || peers[0]))
    return {
      kind: 'stacked',
      on: choice.after ?? (peers[0] as Peer).run_id,
      why: "You asked it to start from the other run's work.",
    };
  if (!mine.length)
    return {
      kind: 'split',
      on: null,
      why: 'Nothing says which files it will use, so it has its own folder.',
    };
  for (const p of peers) {
    const need = mine.find((m) => p.added.some((f) => hits(m, f)));
    if (need)
      return {
        kind: 'stacked',
        on: p.run_id,
        why: `It names ${need}, which only the other run has made so far, so it starts from that run's work.`,
      };
  }
  for (const p of peers) {
    const theirs = [...p.edited, ...p.names];
    const shared = mine.filter((m) => theirs.some((f) => hits(m, f)));
    if (shared.length && shared.length >= Math.ceil(mine.length / 2))
      return {
        kind: 'serial',
        on: p.run_id,
        why: `It names ${shared.length} of the ${mine.length} files the other run is changing, so it waits for that run to finish.`,
      };
  }
  return {
    kind: 'split',
    on: null,
    why: 'It works on different files from the other run, so it has its own folder.',
  };
}
