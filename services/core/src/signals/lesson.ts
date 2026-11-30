/**
 * ------------------------------------------------------------------
 *  Title    |  A pattern of corrections, as a proposed lesson (MM1)
 *  Ref      |  IL1a · memory/capture.ts (model quirks) · DESIGN.md
 *           |  §6 and §11.7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the person keeps correcting one model on one kind
 *           |  of task, propose a model quirk so the next answer of
 *           |  that kind is written with more care: the "model quirks
 *           |  from thresholds" capture.ts was waiting for.
 *  How      |  A CaptureCandidate for MODELS/<model>.md › Quirks, with
 *           |  provenance run_outcome: memory's applyPolicy never
 *           |  writes that without a yes, so this is only ever a
 *           |  proposal, through the memory module. The words are
 *           |  NVX Ancile's own and carry only a count and a task
 *           |  kind, never anything that was said.
 * ------------------------------------------------------------------
 */

import { taskWords } from '@nvx/contracts';
import type { CaptureCandidate } from '../memory/capture';

export function patternLesson(
  p: { subject: string; task: string; corrected: number },
  modelName: string,
): CaptureCandidate {
  const words = taskWords(p.task);
  return {
    kind: 'model_quirk',
    targetPath: `MODELS/${p.subject.replace(/\//g, '__')}.md`,
    section: 'Quirks',
    text: `On ${words}, answers from ${modelName} were corrected ${p.corrected} times recently: follow the question closely and check facts before answering.`,
    confidence: 0.6,
    evidence: [],
    provenance: 'run_outcome',
    note: 'Noticed from a pattern of corrections (What NVX Ancile has learned).',
  };
}
