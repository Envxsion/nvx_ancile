/**
 * SR4: the words of Meaning search as pure functions of what Core reports, every state in a table;
 * how the stream moves the cached job; which of Cancel and Resume apply; the estimate in words.
 */
import type { EmbeddingEstimate } from '@nvx/contracts';
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { persistable } from '../src/lib/query';
import { diskWords, estimateLines, optionLabel } from '../src/sources/EmbedderRow';
import {
  applyEmbedEvent,
  contextDetail,
  contextLine,
  EMBED_CONFIG_KEY,
  EMBED_STATUS_KEY,
  embedControls,
  keyOfModelId,
  modelLabel,
  onEmbedEvent,
  optionForKey,
  prettyKey,
  type Stopped,
  statusLine,
  suggestedOption,
  useEmbedStopped,
} from '../src/sources/embedder';
import {
  BGE_M3,
  BGE_SMALL,
  configOf,
  M3_KEY,
  NOMIC,
  OPENAI,
  runningStatus,
  SMALL_KEY,
  statusOf,
} from './embedFixtures';

const options = configOf().options;
const label = (key: string | null) => modelLabel(key, options);

describe('the model a stored key stands for', () => {
  it('reads a gateway key, a fastembed key and a key Core no longer lists', () => {
    expect(keyOfModelId('ollama/nomic-embed-text:latest')).toBe('gw/ollama/nomic-embed-text-latest');
    expect(optionForKey(M3_KEY, options)).toBe(BGE_M3);
    expect(optionForKey(SMALL_KEY, options)).toBe(BGE_SMALL);
    expect(optionForKey('gw/ollama/gone', options)).toBeUndefined();
    expect(label(M3_KEY)).toBe('BGE-M3');
    expect(label(SMALL_KEY)).toBe('BGE small');
    // Not listed: the last part of the key, never an empty name.
    expect(label('gw/ollama/gone')).toBe('gone');
    expect(prettyKey('local/BAAI/bge-small-en-v1.5')).toBe('bge-small-en-v1.5');
    expect(label(null)).toBe('');
  });

  it('points the mixed-language hint at the named model, else at a multilingual one that is open', () => {
    expect(suggestedOption('ollama/bge-m3', options)).toBe(BGE_M3);
    // Core names a model that is not on the list: the first open multilingual one stands in.
    expect(suggestedOption('some/other-model', options)).toBe(BGE_M3);
    expect(suggestedOption(null, options)).toBe(BGE_M3);
    // A locked model is never pointed at while another is open.
    const locked = { ...OPENAI, locked: true };
    expect(suggestedOption('openai/text-embedding-3-small', [BGE_SMALL, locked, BGE_M3])).toBe(BGE_M3);
    expect(suggestedOption(null, [BGE_SMALL])).toBeUndefined();
  });
});

describe('the status line', () => {
  const stopped: Stopped = { targetKey: M3_KEY, modelId: BGE_M3.model_id, percent: 42 };
  const cases: [string, ReturnType<typeof statusOf>, Stopped | null, string | null][] = [
    [
      'running',
      runningStatus(),
      null,
      'Re-embedding 4,120 of 9,800 passages (42%). Search still uses BGE small.',
    ],
    [
      'running, one passage',
      runningStatus({ total: 1, done: 0, percent: 0 }),
      null,
      'Re-embedding 0 of 1 passage (0%). Search still uses BGE small.',
    ],
    [
      'running, not counted yet',
      runningStatus({ total: 0, done: 0, percent: 0 }),
      null,
      'Getting ready to re-embed. Search still uses BGE small.',
    ],
    [
      'running, nothing adopted yet',
      statusOf({ active_model_key: null, reembed: { status: 'running', total: 10, done: 5, percent: 50 } }),
      null,
      'Re-embedding 5 of 10 passages (50%).',
    ],
    [
      'paused, Ollama is off',
      statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'ollama_down' } }),
      null,
      'Waiting for Ollama. Search still uses BGE small.',
    ],
    [
      'paused, the monthly limit',
      statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'budget' } }),
      null,
      'Paused: the monthly limit is reached.',
    ],
    [
      'paused, Pro is needed',
      statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'pro_needed' } }),
      null,
      'Paused: Pro is needed to use BGE-M3. Search still uses BGE small.',
    ],
    [
      'paused, another retryable reason',
      statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'unavailable' } }),
      null,
      'Waiting for BGE-M3. Search still uses BGE small.',
    ],
    [
      'paused, no reason given',
      statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY } }),
      null,
      'Waiting for BGE-M3. Search still uses BGE small.',
    ],
    [
      "failed, with Core's words",
      statusOf({
        reembed: {
          status: 'failed',
          target_model_key: M3_KEY,
          error: {
            code: 'embed.model_missing',
            title: 'Could not switch to bge-m3',
            hint: 'Ollama has not pulled it. Pull it in Settings → Models, then choose it again.',
          },
        },
      }),
      null,
      'Could not switch to bge-m3. Ollama has not pulled it. Pull it in Settings → Models, then choose it again.',
    ],
    [
      'failed, a title that already ends in a full stop',
      statusOf({
        reembed: {
          status: 'failed',
          error: { code: 'x', title: 'The model did not answer.', hint: 'Try again.' },
        },
      }),
      null,
      'The model did not answer. Try again.',
    ],
    [
      'failed, no error given',
      statusOf({ reembed: { status: 'failed', target_model_key: M3_KEY } }),
      null,
      'Could not switch to BGE-M3. Choose it again to try once more.',
    ],
    [
      'cancelled in this session',
      statusOf(),
      stopped,
      'Stopped at 42%. Search still uses BGE small. Choose BGE-M3 again to carry on.',
    ],
    [
      'cancelled, then carried on elsewhere',
      runningStatus(),
      stopped,
      'Re-embedding 4,120 of 9,800 passages (42%). Search still uses BGE small.',
    ],
    ['idle with passages waiting', statusOf({ waiting: 310 }), null, '310 passages waiting for vectors.'],
    ['idle with one passage waiting', statusOf({ waiting: 1 }), null, '1 passage waiting for vectors.'],
    ['idle with 12,000 waiting', statusOf({ waiting: 12000 }), null, '12,000 passages waiting for vectors.'],
    ['idle, nothing to do', statusOf(), null, null],
    ['idle, nothing in the store yet', statusOf({ active_model_key: null }), null, 'Nothing to embed yet.'],
  ];
  it.each(cases)('%s', (_name, status, gone, text) => {
    expect(statusLine(status, label, gone)?.text ?? null).toBe(text);
  });

  it('is violet (live) only while the job runs, and shows a bar only then', () => {
    expect(statusLine(runningStatus(), label, null)).toMatchObject({ live: true, percent: 42 });
    for (const status of [
      statusOf({ reembed: { status: 'paused', reason: 'ollama_down' } }),
      statusOf({ reembed: { status: 'failed' } }),
      statusOf({ waiting: 4 }),
      statusOf({ active_model_key: null }),
    ])
      expect(statusLine(status, label, null)).toMatchObject({ live: false, percent: null });
    expect(statusLine(statusOf(), label, { targetKey: null, modelId: null, percent: 7 })).toMatchObject({
      text: 'Stopped at 7%. Search still uses BGE small. Choose it again to carry on.',
      live: false,
    });
  });

  it('never uses an em dash', () => {
    for (const [, status, gone] of cases)
      expect(statusLine(status, label, gone)?.text ?? '').not.toContain('\u2014');
  });
});

describe('the passage-context line', () => {
  const ctx = (state: 'off' | 'working' | 'waiting' | 'no_model' | 'limit' | 'done', over = {}) => ({
    enabled: true,
    state,
    done: 1240,
    total: 8000,
    today: 3000,
    per_day: 3000,
    ...over,
  });
  it.each([
    ['working', ctx('working'), 'Passage context: 1,240 of 8,000'],
    ['waiting', ctx('waiting'), 'Passage context: 1,240 of 8,000, waiting for a quiet moment'],
    ['at the daily limit', ctx('limit'), 'Passage context: 3,000 of 3,000 today, carries on tomorrow'],
    ['no model', ctx('no_model'), null],
    ['done', ctx('done'), null],
    ['off', ctx('off'), null],
    ['switched off in Automations', ctx('working', { enabled: false }), null],
    ['not reported', null, null],
  ])('%s', (_name, c, text) => {
    expect(contextLine(c)).toBe(text);
  });

  it('under Details it also says why it is quiet', () => {
    expect(contextDetail(ctx('working'))).toBe('Passage context: 1,240 of 8,000');
    expect(contextDetail(ctx('no_model'))).toMatch(/needs a small model on this computer/);
    expect(contextDetail(ctx('done'))).toBe('Passage context: written for all 8,000 passages.');
    expect(contextDetail(ctx('off', { enabled: false }))).toMatch(/Settings → Extensions and automations/);
    expect(contextDetail(null)).toMatch(/is off/);
  });
});

describe('Cancel and Resume', () => {
  const stopped: Stopped = { targetKey: M3_KEY, modelId: BGE_M3.model_id, percent: 42 };
  it.each([
    ['nothing loaded', undefined, null, { cancel: false, resume: false }],
    ['idle', statusOf(), null, { cancel: false, resume: false }],
    ['running', runningStatus(), null, { cancel: true, resume: false }],
    ['paused', statusOf({ reembed: { status: 'paused' } }), null, { cancel: true, resume: true }],
    ['failed', statusOf({ reembed: { status: 'failed' } }), null, { cancel: false, resume: false }],
    ['cancelled in this session', statusOf(), stopped, { cancel: false, resume: true }],
    [
      'cancelled, but Core has a target again',
      statusOf({ reembed: { target_model_key: M3_KEY } }),
      stopped,
      { cancel: false, resume: false },
    ],
  ])('%s', (_name, status, gone, want) => {
    expect(embedControls(status, gone)).toEqual(want);
  });
});

describe('the stream moves the cached job', () => {
  let qc: QueryClient;
  beforeEach(() => {
    qc = new QueryClient();
    useEmbedStopped.getState().set(null);
  });
  const progress = (over: Record<string, unknown> = {}) =>
    ({
      type: 'embed.progress',
      seq: 1,
      at: '2026-10-22T10:00:00.000Z',
      status: 'running',
      target_model_key: M3_KEY,
      done: 5000,
      total: 9800,
      percent: 51,
      ...over,
    }) as never;

  it('a running progress event changes the figures and reads nothing again', () => {
    qc.setQueryData(EMBED_STATUS_KEY, runningStatus());
    const spy = vi.spyOn(qc, 'invalidateQueries');
    onEmbedEvent(progress(), qc);
    const r = qc.getQueryData<ReturnType<typeof statusOf>>(EMBED_STATUS_KEY)?.reembed;
    expect(r).toMatchObject({ status: 'running', done: 5000, total: 9800, percent: 51 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('a pause, a failure or the end is read again, for what the event does not carry', () => {
    for (const status of ['paused', 'failed', 'idle']) {
      qc.setQueryData(EMBED_STATUS_KEY, runningStatus());
      const spy = vi.spyOn(qc, 'invalidateQueries');
      onEmbedEvent(progress({ status, reason: status === 'paused' ? 'ollama_down' : null }), qc);
      expect(qc.getQueryData<ReturnType<typeof statusOf>>(EMBED_STATUS_KEY)?.reembed.status, status).toBe(
        status,
      );
      expect(spy, status).toHaveBeenCalledWith({ queryKey: EMBED_STATUS_KEY });
      spy.mockRestore();
    }
  });

  it('a finished switch also reads the choice and the languages hint again', () => {
    qc.setQueryData(EMBED_STATUS_KEY, runningStatus());
    const spy = vi.spyOn(qc, 'invalidateQueries');
    onEmbedEvent(progress({ status: 'idle', target_model_key: null, done: 9800, percent: 100 }), qc);
    expect(spy).toHaveBeenCalledWith({ queryKey: EMBED_CONFIG_KEY });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['notebook-languages'] });
  });

  it('a switch that starts shows as running at 0% at once, then is read', () => {
    qc.setQueryData(EMBED_STATUS_KEY, statusOf());
    const spy = vi.spyOn(qc, 'invalidateQueries');
    onEmbedEvent(
      {
        type: 'embed.reindex.started',
        seq: 2,
        at: '2026-10-22T10:00:00.000Z',
        target_model_key: M3_KEY,
        total: 9800,
      } as never,
      qc,
    );
    expect(qc.getQueryData<ReturnType<typeof statusOf>>(EMBED_STATUS_KEY)?.reembed).toMatchObject({
      status: 'running',
      target_model_key: M3_KEY,
      total: 9800,
      done: 0,
      percent: 0,
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: EMBED_STATUS_KEY });
  });

  it('with nothing cached it caches nothing', () => {
    onEmbedEvent(progress(), qc);
    expect(qc.getQueryData(EMBED_STATUS_KEY)).toBeUndefined();
  });

  it('running again forgets that the switch was cancelled', () => {
    useEmbedStopped.getState().set({ targetKey: M3_KEY, modelId: BGE_M3.model_id, percent: 42 });
    onEmbedEvent(progress(), qc);
    expect(useEmbedStopped.getState().stopped).toBeNull();
  });

  it('a paused job drops a stale error, and a running one drops the pause', () => {
    const paused = statusOf({
      reembed: {
        status: 'paused',
        target_model_key: M3_KEY,
        reason: 'ollama_down',
        retry_at: '2026-10-22T10:01:00Z',
      },
    });
    const running = applyEmbedEvent(paused, progress());
    expect(running.reembed).toMatchObject({ status: 'running', reason: null, retry_at: null, error: null });
    const again = applyEmbedEvent(running, progress({ status: 'paused', reason: 'ollama_down' }));
    expect(again.reembed).toMatchObject({ status: 'paused', reason: 'ollama_down' });
  });
});

describe('what is remembered between visits', () => {
  it('never writes the job or the choices to the stored cache, so a finished job is not shown running', () => {
    expect(persistable(EMBED_STATUS_KEY, 'success')).toBe(false);
    expect(persistable(EMBED_CONFIG_KEY, 'success')).toBe(false);
    expect(persistable(['threads'], 'success')).toBe(true);
  });
});

describe('the choices and the estimate in words', () => {
  it('tags a model quietly: where it runs, languages, Pro', () => {
    expect(optionLabel(BGE_SMALL)).toBe('BGE small · On this computer');
    expect(optionLabel(BGE_M3)).toBe('BGE-M3 · Multilingual · On this computer');
    expect(optionLabel(NOMIC)).toBe('Nomic embed text · Not installed');
    expect(optionLabel({ ...OPENAI, multilingual: false })).toBe('Text embedding 3 small · Provider or node');
    expect(optionLabel({ ...OPENAI, locked: true })).toBe(
      'Text embedding 3 small · Pro · Multilingual · Provider or node',
    );
    expect(optionLabel(BGE_M3, true)).toBe('BGE-M3 · Multilingual · On this computer · Suggested');
  });

  it('reads disk as a person does', () => {
    expect(diskWords(0.4)).toBe('less than 1 MB');
    expect(diskWords(38.6)).toBe('about 39 MB');
    expect(diskWords(2048)).toBe('about 2.0 GB');
  });

  const estimate = (over: Partial<EmbeddingEstimate> = {}): EmbeddingEstimate => ({
    estimate_id: 'est_1',
    model_id: OPENAI.model_id,
    passages: 9800,
    tokens: 2_450_000,
    extra_disk_mb: 61,
    free: false,
    cost_usd: 0.049,
    node: null,
    new_sources_note: 'New sources add about 1 cent while it runs.',
    expires_at: '2026-10-22T10:10:00Z',
    ...over,
  });

  it('lists passages, tokens, disk, the cost and the note for a provider', () => {
    expect(estimateLines(estimate())).toEqual([
      '9,800 passages to re-embed, about 2,450,000 tokens.',
      'Needs about 61 MB of extra disk until the old vectors are removed.',
      'Estimated cost $0.049.',
      'New sources add about 1 cent while it runs.',
      'Search keeps the old model until the new one is complete.',
    ]);
  });

  it('gives a node its hourly price and minutes, or says the time is not known', () => {
    const node = (minutes: number | null) =>
      estimate({ cost_usd: null, node: { hourly_usd: 0.69, minutes } });
    expect(estimateLines(node(12.2))).toContain('GPU node at $0.69 an hour, about 12 minutes.');
    expect(estimateLines(node(null))).toContain('GPU node at $0.69 an hour, time not known yet.');
    expect(estimateLines(node(0.2))).toContain('GPU node at $0.69 an hour, about 1 minute.');
  });

  it('a free model says it costs nothing, and an empty note is left out', () => {
    const lines = estimateLines(estimate({ free: true, cost_usd: null, new_sources_note: ' ' }));
    expect(lines).toContain('No charge: it runs on this computer or your own network.');
    expect(lines.some((l) => l.startsWith('New sources'))).toBe(false);
  });
});
