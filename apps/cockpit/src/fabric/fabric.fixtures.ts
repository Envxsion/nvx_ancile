/**
 * ------------------------------------------------------------------
 *  Title    |  Fabric fixtures for the gallery
 *  Ref      |  roadmap FB1, PS1 · LI1 (states gallery)
 *  ID       |  cockpit (stories only)
 * ------------------------------------------------------------------
 *  Purpose  |  One believable fabric, and the variations each declared
 *           |  state needs: a limit reached, every source out, a
 *           |  signed-out engine, a stale report, the ladder, hard text.
 *  How      |  Built as plain objects and checked against the contract
 *           |  schema, so a story can never draw a shape Core cannot send.
 *  Note     |  Imported by stories only; never by the app.
 * ------------------------------------------------------------------
 */

import { FabricSnapshot, type FabricSource, type QuotaReading, type SourceMeter } from '@nvx/contracts';

const AT = '2026-11-07T03:00:00.000Z';
const inH = (h: number) => new Date(Date.parse(AT) + h * 3_600_000).toISOString();

const reading = (r: Partial<QuotaReading> & Pick<QuotaReading, 'id' | 'window'>): QuotaReading => ({
  label: null,
  used: null,
  resets_at: null,
  state: 'unknown',
  from: 'vendor_report',
  read_at: AT,
  stale: false,
  may_be_lower: false,
  ...r,
});

const source = (s: Partial<FabricSource> & Pick<FabricSource, 'id' | 'kind' | 'name'>): FabricSource => ({
  families: ['anthropic'],
  billing_class: 'metered',
  overage: 'unknown',
  runs_on: 'cloud',
  concurrency: null,
  use: 'any',
  health: 'ready',
  reason: null,
  quotas: [reading({ id: 'none', window: 'other', state: 'unavailable', from: 'none', read_at: null })],
  models: [],
  ready_models: 2,
  payer: null,
  terms: null,
  ...s,
});

export interface FabricVariant {
  /** The plan's weekly share used, 0 to 100; null: no report yet. */
  week?: number | null;
  stale?: boolean;
  planAtLimit?: boolean;
  allOut?: boolean;
  codexSignedOut?: boolean;
  ladder?: boolean;
  empty?: boolean;
  hard?: boolean;
}

export function fabricSnapshot(v: FabricVariant = {}): FabricSnapshot {
  const week = v.week === undefined ? (v.planAtLimit || v.allOut ? 86 : 62) : v.week;
  const plan = source({
    id: 'claude.plan',
    kind: 'plan',
    name: v.hard ? 'Claude Max plan (20x, shared with the design studio’s second seat)' : 'Claude Max plan',
    billing_class: 'subscription',
    payer: 'max',
    quotas: [
      reading({ id: 'five_hour', window: 'session', used: 0.34, resets_at: inH(3), state: 'healthy' }),
      reading({
        id: 'seven_day',
        window: 'week',
        used: week === null ? null : week / 100,
        resets_at: v.stale ? inH(-2) : inH(70),
        state: v.ladder
          ? 'exhausted'
          : week === null || v.stale
            ? 'unknown'
            : week >= 80
              ? 'approaching'
              : 'healthy',
        stale: !!v.stale,
      }),
    ],
    models: ['claude-code/opus', 'claude-code/sonnet', 'claude-code/haiku'],
  });
  const credit = source({
    id: 'claude.credit',
    kind: 'credit',
    name: 'Included credit',
    overage: 'meters_to_paid',
    quotas: [
      reading({
        id: 'cycle',
        window: 'cycle',
        used: v.allOut ? 1.05 : 0.41,
        used_amount: v.allOut ? 210 : 82,
        limit_amount: 200,
        unit: 'usd',
        resets_at: inH(24 * 23),
        state: v.allOut ? 'approaching' : 'healthy',
        from: 'ancile_count',
        may_be_lower: true,
      }),
    ],
    models: ['claude-code/sonnet@credit', 'anthropic/claude-sonnet-5-5'],
  });
  const openrouter = source({
    id: 'openrouter',
    kind: 'openrouter',
    name: 'OpenRouter credit',
    overage: 'hard_stop',
  });
  const openai = source({
    id: 'key.openai',
    kind: 'key',
    name: 'OpenAI key',
    families: ['openai'],
    payer: 'openai',
  });
  const codex = source({
    id: 'engine.codex',
    kind: 'engine',
    name: 'Codex',
    families: ['openai'],
    billing_class: 'subscription',
    payer: 'ChatGPT',
    terms: 'unclear',
    health: v.codexSignedOut ? 'signed_out' : 'ready',
    reason: v.codexSignedOut ? 'Signed out of Codex' : null,
    ready_models: v.codexSignedOut ? 0 : 1,
    models: ['acp/codex'],
  });
  const local = source({
    id: 'local',
    kind: 'local',
    name: 'Your own machines',
    families: ['llama'],
    billing_class: 'keyless',
    runs_on: 'this_computer',
    quotas: [],
    models: ['ollama/llama3.3:70b'],
  });
  const meters: SourceMeter[] = [
    week === null || v.stale
      ? {
          family: 'anthropic',
          source: 'claude.plan',
          limit: { kind: 'percent', window: 'week', percent: 80 },
          used: null,
          state: 'no_reading',
          words: v.stale
            ? 'Waiting for the next report'
            : 'No reading yet: Claude Code reports after its next answer',
          from: 'vendor_report',
          stale: !!v.stale,
          may_be_lower: false,
        }
      : {
          family: 'anthropic',
          source: 'claude.plan',
          limit: { kind: 'percent', window: 'week', percent: 80 },
          used: week / 80,
          state: week >= 80 ? 'at_limit' : week >= 72 ? 'near' : 'under',
          words: `${week}% used, stops at 80%`,
          from: 'vendor_report',
          stale: false,
          may_be_lower: false,
        },
    {
      family: 'anthropic',
      source: 'claude.credit',
      limit: { kind: 'usd', per: 'cycle', usd: 200 },
      used: v.allOut ? 1.05 : 0.41,
      state: v.allOut ? 'at_limit' : 'under',
      words: v.allOut ? '$210.00 of $200.00 this cycle' : '$82.00 of $200.00 this cycle',
      from: 'ancile_count',
      stale: false,
      may_be_lower: true,
    },
    {
      family: 'anthropic',
      source: 'openrouter',
      limit: { kind: 'usd', per: 'month', usd: 20 },
      used: v.allOut ? 1 : 0.155,
      state: v.allOut ? 'at_limit' : 'under',
      words: v.allOut ? '$20.00 of $20.00 this month' : '$3.10 of $20.00 this month',
      from: 'ancile_count',
      stale: false,
      may_be_lower: true,
    },
  ];
  const tightUsed = Math.min(1, Math.max(...meters.map((m) => m.used ?? 0)));
  const snap = {
    sources: v.empty ? [plan, local] : [plan, credit, codex, openai, openrouter, local],
    orders: v.empty
      ? []
      : [
          {
            family: 'anthropic',
            entries: [
              { source: 'claude.plan', limit: { kind: 'percent', window: 'week', percent: 80 }, on: true },
              { source: 'claude.credit', limit: { kind: 'usd', per: 'cycle', usd: 200 }, on: true },
              { source: 'openrouter', limit: { kind: 'usd', per: 'month', usd: 20 }, on: true },
            ],
            when_all_out: 'ask',
            saved: true,
          },
          {
            family: 'openai',
            entries: [
              { source: 'engine.codex', limit: { kind: 'none' }, on: true },
              { source: 'key.openai', limit: { kind: 'none' }, on: true },
            ],
            when_all_out: 'cheaper',
            saved: false,
          },
        ],
    meters: v.empty ? [] : meters,
    ladder: v.ladder
      ? [
          {
            family: 'anthropic',
            source: 'claude.plan',
            to_source: 'claude.credit',
            stepped_at: AT,
            returns_at: inH(5),
          },
        ]
      : [],
    queues: [],
    health: {
      tightest: {
        source: tightUsed >= 1 ? 'claude.credit' : 'claude.plan',
        name: tightUsed >= 1 ? 'Included credit' : 'Claude Max plan',
        used: tightUsed,
        state: tightUsed >= 1 ? 'exhausted' : tightUsed >= 0.8 ? 'approaching' : 'healthy',
        words:
          tightUsed >= 1
            ? 'Included credit: $210.00 of $200.00 this cycle'
            : `Claude Max plan: ${week ?? 0}% used, stops at 80%`,
      },
      lines: [
        { kind: 'plans', state: 'ok', words: `Claude Max plan ${week ?? 0}%` },
        {
          kind: 'credits',
          state: v.allOut ? 'out' : 'ok',
          words: 'Included credit 41%, OpenRouter credit: no reading yet',
        },
        {
          kind: 'engines',
          state: v.codexSignedOut ? 'warn' : 'ok',
          words: v.codexSignedOut ? '0 of 1 engine ready' : '1 of 1 engine ready',
        },
        { kind: 'local', state: 'ok', words: '1 local model ready' },
      ],
      attention: !!(v.planAtLimit || v.allOut),
    },
    at: AT,
  };
  return FabricSnapshot.parse(snap);
}
