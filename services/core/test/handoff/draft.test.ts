/**
 * ------------------------------------------------------------------
 *  Title    |  CC5 item 1: the cheapest model fills a thin pack
 *  Ref      |  CC5 · services/core/src/handoff/draft.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  When a thread's task state is thin, the cheapest
 *           |  capable model reads a summary of the thread and fills
 *           |  the pack's lists. A private thread's summary is read
 *           |  only by a model on this computer, with none the pack
 *           |  is not drafted; thinking text and prose around the
 *           |  answer are ignored; an answer that is not the lists
 *           |  is no answer.
 *  How      |  The real draft function over a fake registry and a
 *           |  fake gateway that records the request; no network.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { modelDraft } from '../../src/handoff/draft';

const model = (id: string, local: boolean): ModelConfig =>
  ({
    id,
    display_name: id,
    provider: local ? 'ollama' : 'openai',
    context_window: 32_000,
    ...(local && { endpoint: 'http://localhost:11434' }),
  }) as unknown as ModelConfig;

interface Seen {
  system?: string;
  user?: string;
  localAsked: boolean | undefined;
  models: string[];
}

function rig(reply: string, chain: ModelConfig[]) {
  const seen: Seen = { localAsked: undefined, models: [] };
  const registry = {
    chain: (_task: string, _m: unknown, o?: { local?: boolean }) => {
      seen.localAsked = o?.local;
      return chain;
    },
  };
  const gateway = {
    async *stream(models: ModelConfig[], req: { system?: string; messages: { content: string }[] }) {
      seen.models = models.map((m) => m.id);
      seen.system = req.system;
      seen.user = req.messages[0]?.content;
      yield { type: 'model' as const, modelId: models[0]?.id ?? '' };
      yield { type: 'chunk' as const, chunk: { type: 'text' as const, delta: reply } };
      yield {
        type: 'chunk' as const,
        chunk: { type: 'finish' as const, usage: { inputTokens: 10, outputTokens: 10 } },
      };
    },
  };
  return {
    seen,
    draft: modelDraft({
      registry: registry as never,
      gateway: gateway as never,
      isLocal: (m) => m.provider === 'ollama',
    }),
  };
}

const REPLY = JSON.stringify({
  goal: 'Migrate the invoices table',
  decisions: [{ what: 'Use a shadow table', why: 'No downtime' }],
  open_questions: ['Who runs the backfill?'],
  next_step: 'Write the shadow table migration',
});

describe('drafting a pack with a model', () => {
  it('sends the summary as data and returns the lists and the model that wrote them', async () => {
    const { seen, draft } = rig(REPLY, [model('openai/mini', false)]);
    const out = await draft({
      threadId: 't',
      title: 'Invoices',
      summary: 'Person: plan the migration',
      localOnly: false,
    });
    expect(out?.model_id).toBe('openai/mini');
    expect(out?.fields.goal).toBe('Migrate the invoices table');
    expect(out?.fields.decisions?.[0]).toEqual({ what: 'Use a shadow table', why: 'No downtime' });
    expect(out?.fields.next_step).toBe('Write the shadow table migration');
    expect(seen.user).toContain('Person: plan the migration');
    expect(seen.system).toMatch(/data/i);
    expect(seen.system).toMatch(/never .*(secret|key|password)/i);
  });

  it('asks for a model on this computer for a private thread, and has none to ask when only hosted ones are ready', async () => {
    const hostedOnly = rig(REPLY, [model('openai/mini', false)]);
    expect(
      await hostedOnly.draft({ threadId: 't', title: 'x', summary: 'secret plans', localOnly: true }),
    ).toBeNull();
    // The hosted model was never given the summary.
    expect(hostedOnly.seen.user).toBeUndefined();
    expect(hostedOnly.seen.localAsked).toBe(true);
    const withLocal = rig(REPLY, [model('openai/mini', false), model('ollama/small', true)]);
    const out = await withLocal.draft({
      threadId: 't',
      title: 'x',
      summary: 'secret plans',
      localOnly: true,
    });
    expect(out?.model_id).toBe('ollama/small');
    expect(withLocal.seen.models).toEqual(['ollama/small']);
  });

  it('ignores thinking text and prose around the JSON', async () => {
    const { draft } = rig(
      `<think>let me see {not json}</think>\nHere you go:\n\`\`\`json\n${REPLY}\n\`\`\`\nDone.`,
      [model('openai/mini', false)],
    );
    const out = await draft({ threadId: 't', title: 'x', summary: 's', localOnly: false });
    expect(out?.fields.goal).toBe('Migrate the invoices table');
  });

  it('gives nothing back for an answer that is not the lists, or for no model at all', async () => {
    expect(
      await rig('I cannot help with that.', [model('openai/mini', false)]).draft({
        threadId: 't',
        title: 'x',
        summary: 's',
        localOnly: false,
      }),
    ).toBeNull();
    expect(
      await rig(JSON.stringify({ goal: 5 }), [model('openai/mini', false)]).draft({
        threadId: 't',
        title: 'x',
        summary: 's',
        localOnly: false,
      }),
    ).toBeNull();
    expect(
      await rig(REPLY, []).draft({ threadId: 't', title: 'x', summary: 's', localOnly: false }),
    ).toBeNull();
  });

  it('keeps only the lists that are well formed and cuts them to the pack limits', async () => {
    const many = Array.from({ length: 40 }, (_, i) => `Question ${i}`);
    const { draft } = rig(
      JSON.stringify({ goal: 'G', open_questions: many, decisions: 'nope', next_step: 7 }),
      [model('openai/mini', false)],
    );
    const out = await draft({ threadId: 't', title: 'x', summary: 's', localOnly: false });
    expect(out?.fields.open_questions).toHaveLength(20);
    expect(out?.fields.decisions).toBeUndefined();
    expect(out?.fields.next_step).toBeUndefined();
  });
});
