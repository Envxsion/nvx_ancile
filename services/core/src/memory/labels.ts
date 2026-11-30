/**
 * ------------------------------------------------------------------
 *  Title    |  Memory: small labels and matchers kept out of service.ts
 *  Ref      |  DESIGN.md §6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the pure helpers the memory service uses to name a
 *           |  change in a commit subject and to match a path or a
 *           |  sentence, so service.ts stays under its line limit.
 *  How      |  Plain functions and constants; no state, no I/O.
 *  Note     |  Moved out of service.ts unchanged.
 * ------------------------------------------------------------------
 */

import type { MemoryProposal } from '@nvx/contracts';

export function summarise(text: string): string {
  const t = text.replace(/\*\*/g, '').replace(/\.$/, '').trim();
  const s = t.charAt(0).toLowerCase() + t.slice(1);
  return s.length > 64 ? `${s.slice(0, 61).trimEnd()}…` : s;
}

/** A file the way a person names it, for commit subjects and hints. */
export function fileLabel(path: string): string {
  if (path === 'USER.md') return 'About you';
  if (path === 'AGENTS.md') return 'House rules';
  return path.replace(/\.md$/, '');
}

const KIND_LABEL: Record<MemoryProposal['kind'], string> = {
  preference: 'correction',
  failure_lesson: 'failure then fix',
  project_finding: 'project finding',
  model_quirk: 'model quirk',
  manual: 'added by hand',
  imported: 'imported',
};

/** The start of the rationale of something the person asked to be remembered. */
export const ASKED_NOTE = 'You asked me to remember this.';

/** What the commit says detected the change. */
export function kindLabel(p: MemoryProposal, repeated: boolean): string {
  if (p.rationale.startsWith(ASKED_NOTE)) return 'asked';
  if (p.target_path.startsWith('STANDARDS/')) return 'standard from an example';
  if (p.rationale.startsWith('Noticed in passing'))
    return repeated ? 'said more than once' : 'noticed in passing';
  if (p.rationale.startsWith('Learned from a correction')) return repeated ? 'mistake said twice' : 'mistake';
  return KIND_LABEL[p.kind];
}

export function globToRegExp(pattern: string): RegExp {
  const esc = pattern
    .replace(/[.+^$()|[\]\\]/g, '\\$&')
    .replace(/\{(notebook|model|thread|task)\}|<(notebook|model|thread|task)>/g, '[^/]+')
    .replace(/\*/g, '[^/]+');
  return new RegExp(`^${esc}$`);
}

/** A sentence that only takes something back: "Actually no, scrap that." */
export const reversalOnly = (x: string) =>
  /^(?:actually,?\s+)?(?:no,?\s+)?(?:scrap|scratch|ignore|forget|disregard|never mind)\b[^,;]{0,40}$/i.test(
    x.replace(/[.!]+$/, ''),
  );
