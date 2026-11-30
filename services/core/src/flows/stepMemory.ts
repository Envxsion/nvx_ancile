/**
 * ------------------------------------------------------------------
 *  Title    |  Flow step memory
 *  Ref      |  DESIGN.md §16.2 · QF15f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A flow step that starts as the plain chat does reads the
 *           |  epoch's frozen system prompt, which already carries the
 *           |  pinned memory. Two rules keep that honest:
 *           |  1. a note written for one model (MODELS/<model>.md) is
 *           |     not shown to a step run by another model;
 *           |  2. memory the frozen prompt already carries is not sent
 *           |     a second time in the step's own memory block.
 *  How      |  Pure text functions over the pack's sections, which read
 *           |  `## <title> (<path>)` followed by `- ` bullets.
 * ------------------------------------------------------------------
 */

/** The `{model}` part of a MODELS path: the model id with "/" replaced by "__". */
export const modelSlug = (id: string): string => id.replace(/\//g, '__');

const SECTION = /\n(?=## )/;
const MODEL_NOTE = /^## .*\(MODELS\/(.+)\.md\)/;

/**
 * The frozen system prompt without another model's notes. A step with no model of its own sees none. The text is
 * returned as it was when nothing needed to go, so a plain chat's cached start is unchanged.
 */
export function forStepModel(system: string, modelId: string | null | undefined): string {
  if (!system.includes('(MODELS/')) return system;
  const mine = modelId ? modelSlug(modelId) : null;
  const parts = system.split(SECTION);
  const kept = parts.filter((p) => {
    const m = MODEL_NOTE.exec(p);
    return !m || m[1] === mine;
  });
  return kept.length === parts.length
    ? system
    : kept
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trimEnd();
}

/**
 * A step's memory block without what the frozen system prompt already says: a bullet that is in the prompt is
 * dropped; a section left with no bullets goes; with nothing left, the block is empty.
 */
export function withoutCarried(memory: string, system: string): string {
  if (!memory || !system) return memory;
  const carried = new Set(
    system
      .split('\n')
      .filter((l) => l.startsWith('- '))
      .map((l) => l.trim()),
  );
  if (!carried.size) return memory;
  const [head, ...sections] = memory.split(SECTION);
  const left: string[] = [];
  for (const s of sections) {
    const lines = s.split('\n');
    const kept = lines.filter((l, i) => i === 0 || !l.startsWith('- ') || !carried.has(l.trim()));
    if (kept.some((l, i) => i > 0 && l.startsWith('- '))) left.push(kept.join('\n'));
  }
  if (!sections.length) return memory;
  if (!left.length) return '';
  return [head, ...left].filter(Boolean).join('\n').trimEnd();
}
