/**
 * ------------------------------------------------------------------
 *  Title    |  Transformations: run a saved prompt on a source
 *  Ref      |  W3 · spec W3 · knowledge/transformations.py
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The first prompt kind that runs on a source. Run one
 *           |  saved transformation on one source on demand, or on
 *           |  every source added from now on when "apply to new
 *           |  sources" is on, and list the summaries a source holds.
 *  How      |  Core owns the library (the words, the model, the flag);
 *           |  Knowledge owns the source and its summaries. Core sends
 *           |  the prompt as data (KnowledgeTransformRequest) and
 *           |  Knowledge puts it into its fixed template, makes the
 *           |  model call through Core's internal endpoint (so the
 *           |  gateway's privacy check keeps a private notebook's text
 *           |  on models on this computer), and saves the answer only
 *           |  if it is worth keeping (contracts' outcomeOf).
 *           |  onSourceReady() hears a source finish on the bus and
 *           |  runs each switched-on transformation once, one after
 *           |  another; a failure is logged and never reaches the
 *           |  source or the person who added it.
 *  Note     |  A source that already has a transformation's summary is
 *           |  skipped by a new-source run (a refetch does not spend
 *           |  tokens again); running it by hand makes it again.
 * ------------------------------------------------------------------
 */

import type { SourceSummary, TransformationRun } from '@nvx/contracts';
import { AncileError } from '@nvx/contracts';
import type { KnowledgeClient } from '../knowledge/client';
import { logFor } from '../obs/logger';
import type { PromptLibrary } from './library';
import type { PromptStore } from './store';

const log = logFor('prompts');

/** A model call can take a while on a long source. */
const RUN_TIMEOUT_MS = 180_000;

export interface TransformDeps {
  library: Pick<PromptLibrary, 'get'>;
  store: Pick<PromptStore, 'applyOnNew'>;
  kn: Pick<KnowledgeClient, 'post' | 'get'>;
  workspaceId: string;
}

export class Transformations {
  /** New-source runs wait their turn, so a folder of fifty sources does not start fifty model calls at once. */
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly d: TransformDeps) {}

  /** Run one saved transformation on one source. */
  async run(
    id: string,
    sourceId: string,
    opts: { onlyIfMissing?: boolean } = {},
  ): Promise<TransformationRun> {
    const t = await this.d.library.get(id);
    if (t.kind !== 'transformation')
      throw new AncileError({
        code: 'prompts.not_a_transformation',
        title: `${t.name} is a prompt, not a transformation`,
        hint: 'Save it as a transformation to run it on a source.',
        status: 409,
        errorClass: 'permanent',
      });
    return this.d.kn.post<TransformationRun>(
      '/transformations/run',
      {
        transformation: {
          id: t.id,
          name: t.name,
          prompt: t.body,
          model: t.model,
          notebook_id: t.notebook_id,
          apply_to_new_sources: t.apply_to_new_sources,
        },
        source_id: sourceId,
        only_if_missing: opts.onlyIfMissing ?? false,
      },
      { timeoutMs: RUN_TIMEOUT_MS },
    );
  }

  /** A source finished: run each switched-on transformation that covers it. Resolves when they have all run. */
  onSourceReady(sourceId: string): Promise<void> {
    const next = this.chain.then(() => this.applyAll(sourceId));
    // The chain never rejects, so one failed source never stops the next.
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async applyAll(sourceId: string): Promise<void> {
    let rows: Awaited<ReturnType<PromptStore['applyOnNew']>> = [];
    try {
      rows = await this.d.store.applyOnNew(this.d.workspaceId);
    } catch (err) {
      log.warn({ err }, 'the transformations for a new source could not be listed');
      return;
    }
    for (const t of rows) {
      try {
        await this.run(t.id, sourceId, { onlyIfMissing: true });
      } catch (err) {
        // A model that is busy, missing or refused never fails the source: it stays readable and searchable.
        log.warn(
          { err, transformation: t.id, source: sourceId },
          'a transformation did not run on a new source',
        );
      }
    }
  }

  /** The summaries a source holds, newest first. */
  async results(sourceId: string): Promise<SourceSummary[]> {
    return this.d.kn.get<SourceSummary[]>(`/sources/${encodeURIComponent(sourceId)}/insights`);
  }
}
