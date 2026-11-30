/**
 * ------------------------------------------------------------------
 *  Title    |  Fixtures: plan cards
 *  Ref      |  PV2a · UR3 contract plans.cards · contracts plans.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Plan cards in each state the contract declares, from the
 *           |  built-in verdict list's own words (Kimi, Qwen, Codex,
 *           |  Z.ai, Google AI Pro), checked against the contract
 *           |  schema, for the stories and the tests.
 *  How      |  planCard(kind, over) builds one card; `hard` lengthens
 *           |  names, the maker's words and the line.
 * ------------------------------------------------------------------
 */

import { PlanCard, PlanCardList, type PlanEntry, type QuotaReading } from '@nvx/contracts';

const AT = '2026-11-07T03:00:00.000Z';
const inH = (h: number) => new Date(Date.parse(AT) + h * 3_600_000).toISOString();

const KIMI: PlanEntry = {
  id: 'kimi',
  name: 'Kimi Code plan',
  maker: 'Moonshot AI',
  short: 'Kimi',
  through: ['kimi'],
  tools: null,
  verdict: 'conditions',
  words: 'Kimi Code subscriptions are for personal interactive use only.',
  source_url: 'https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html',
  checked_on: '2026-10-25',
  condition: 'Personal, interactive use only. NVX Ancile never changes how Kimi Code identifies itself.',
  note: null,
  use: 'interactive',
  concurrency: 1,
  reading: 'ancile_count',
  published: [],
  published_url: null,
  peak: null,
};

const CODEX: PlanEntry = {
  ...KIMI,
  id: 'chatgpt',
  name: 'ChatGPT plan',
  maker: 'OpenAI',
  short: 'ChatGPT',
  through: ['codex'],
  verdict: 'unclear',
  words: 'Build Codex into your own internal tools and workflows.',
  source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
  condition: null,
  note: 'OpenAI’s terms page could not be read. NVX Ancile never reads Codex’s sign-in file.',
  use: 'any',
  concurrency: null,
  reading: 'vendor_report',
};

const ZAI: PlanEntry = {
  ...KIMI,
  id: 'zai',
  name: 'GLM Coding Plan',
  maker: 'Z.ai',
  short: 'Z.ai',
  through: [],
  tools:
    'One of Z.ai’s listed tools (ZCode, Claude Code, Codex, OpenCode, Cline and others), set up as Z.ai’s docs say.',
  words: 'GLM Coding Plan may only be used within officially supported tools and products.',
  source_url: 'https://docs.z.ai/devpack/usage-policy.md',
  condition: 'Listed tools only, and only work you start.',
  note: 'NVX Ancile is not a listed tool, so it never calls the plan directly.',
  published: [
    { tier: 'Lite', window: 'session', amount: 2000, unit: 'credits' },
    { tier: 'Pro', window: 'session', amount: 12000, unit: 'credits' },
    { tier: 'Max', window: 'session', amount: 28000, unit: 'credits' },
  ],
  published_url: 'https://docs.z.ai/devpack/overview.md',
  peak: { days: 'weekdays', from: '14:00', to: '18:00', utc_offset_min: 480 },
};

const GOOGLE: PlanEntry = {
  ...KIMI,
  id: 'gemini-google',
  name: 'Google AI Pro, with a Google sign-in',
  maker: 'Google',
  short: 'Google AI Pro',
  through: ['gemini'],
  verdict: 'unclear_off',
  words:
    'Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies.',
  source_url: 'https://www.geminicli.com/docs/resources/tos-privacy',
  condition: 'With a Gemini API key or Vertex AI there is no condition.',
  note: 'Driving the unmodified Gemini CLI is not addressed either way.',
  use: 'any',
  concurrency: null,
};

const reading = (r: Partial<QuotaReading>): QuotaReading => ({
  id: 'codex.primary',
  window: 'session',
  label: null,
  used: 0.34,
  resets_at: inH(3),
  state: 'healthy',
  from: 'vendor_report',
  read_at: AT,
  stale: false,
  may_be_lower: false,
  ...r,
});

const counted = (turns: number): QuotaReading =>
  reading({
    id: 'ancile.session',
    used: null,
    used_amount: turns,
    limit_amount: null,
    unit: 'turns',
    resets_at: null,
    state: 'unknown',
    from: 'ancile_count',
    may_be_lower: true,
  });

export type PlanFixture =
  | 'connecting'
  | 'unclearConfirm'
  | 'needsTool'
  | 'connected'
  | 'counted'
  | 'approaching'
  | 'exhausted'
  | 'waiting'
  | 'signedOut'
  | 'notAllowed'
  | 'unclear'
  | 'queued';

/** One long word for the hard data, inside the contract's 60-character name. */
const STRANGE = 'Kraftfahrzeughaftpflichtversicherungsprämien';

/** One plan card in a state, from the built-in list's own words. */
export function planCard(kind: PlanFixture, hard = false): PlanCard {
  const base = {
    source: 'engine.kimi',
    engine: 'kimi',
    engine_name: 'Kimi Code',
    confirmed: true,
    quotas: [] as QuotaReading[],
    peak_now: false,
    peak_words: null as string | null,
    published_words: [] as string[],
    queue: null as PlanCard['queue'],
  };
  const make = (over: Record<string, unknown>) => {
    const card = { ...base, plan: KIMI, ...over } as PlanCard & { plan: PlanEntry };
    if (hard)
      card.plan = {
        ...card.plan,
        name: `${STRANGE} plan`,
        // The longest maker name the contract takes (40 characters).
        maker: 'Maximiliane Theresia von Hohenzollern-Si',
        words: `${card.plan.words ?? ''} ${STRANGE} ${STRANGE}`.trim(),
      };
    return PlanCard.parse(card);
  };
  switch (kind) {
    case 'connecting':
      return make({
        state: 'connecting',
        confirmed: false,
        line: 'Read Moonshot AI’s terms, then confirm to use the plan through its own tool.',
      });
    case 'unclearConfirm':
      return make({
        plan: CODEX,
        state: 'connecting',
        confirmed: false,
        source: 'engine.codex',
        engine: 'codex',
        engine_name: 'Codex',
        line: 'Read OpenAI’s terms, then confirm to use the plan through its own tool.',
      });
    case 'needsTool':
      return make({
        plan: ZAI,
        state: 'needs_tool',
        source: null,
        engine: null,
        engine_name: null,
        line: `NVX Ancile has no engine for it yet. ${ZAI.tools}`,
        peak_words: 'Peak hours: weekdays, 2:00 pm to 6:00 pm (UTC+8)',
        published_words: [
          'Lite: 2,000 credits per 5 hours',
          'Pro: 12,000 credits per 5 hours',
          'Max: 28,000 credits per 5 hours',
        ],
      });
    case 'connected':
      return make({
        plan: CODEX,
        state: 'connected',
        source: 'engine.codex',
        engine: 'codex',
        engine_name: 'Codex',
        quotas: [reading({})],
        line: '34% of the 5-hour limit used, resets 6:00 am',
      });
    case 'counted':
      return make({
        state: 'connected',
        quotas: [counted(hard ? 99_120 : 12)],
        line: `Used through NVX Ancile: ${hard ? '99,120 turns' : '12 turns'} in 5 hours`,
      });
    case 'approaching':
      return make({
        plan: CODEX,
        state: 'approaching',
        source: 'engine.codex',
        engine: 'codex',
        engine_name: 'Codex',
        quotas: [reading({ used: 0.86, state: 'approaching' })],
        line: '86% of the 5-hour limit used, resets 6:00 am',
      });
    case 'exhausted':
      return make({
        plan: CODEX,
        state: 'exhausted',
        source: 'engine.codex',
        engine: 'codex',
        engine_name: 'Codex',
        quotas: [reading({ used: 1, state: 'exhausted' })],
        line: 'Out until 6:00 am. New turns use the next source in your order.',
      });
    case 'waiting':
      return make({
        plan: CODEX,
        state: 'waiting',
        source: 'engine.codex',
        engine: 'codex',
        engine_name: 'Codex',
        quotas: [reading({ used: 0.92, resets_at: inH(-1), stale: true, state: 'unknown' })],
        line: "Waiting for ChatGPT's next report",
      });
    case 'signedOut':
      return make({ state: 'signed_out', line: 'Signed out of Kimi Code' });
    case 'notAllowed':
      return make({
        plan: { ...KIMI, verdict: 'against' },
        state: 'not_allowed',
        confirmed: false,
        line: 'Moonshot AI’s terms do not allow other apps to use it. It stays off.',
      });
    case 'unclear':
      return make({
        plan: GOOGLE,
        state: 'unclear',
        confirmed: false,
        source: 'engine.gemini',
        engine: 'gemini',
        engine_name: 'Gemini CLI',
        line: 'Driving the unmodified Gemini CLI is not addressed either way.',
      });
    case 'queued':
      return make({
        state: 'connected',
        quotas: [counted(3)],
        line: 'Used through NVX Ancile: 3 turns in 5 hours',
        queue: { source: 'engine.kimi', running: 1, waiting: 2, limit: 1 },
      });
  }
}

/** A whole list, as GET /plans answers it. */
export function planList(
  kinds: PlanFixture[] = ['connected', 'counted', 'connecting', 'needsTool'],
): PlanCardList {
  const items = kinds.map((k) => planCard(k));
  // Every card in a list is a different plan.
  const seen = new Set<string>();
  return PlanCardList.parse({
    items: items.map((c, i) => {
      const id = seen.has(c.plan.id) ? `${c.plan.id}-${i}` : c.plan.id;
      seen.add(id);
      return { ...c, plan: { ...c.plan, id } };
    }),
    verdicts: {
      from: 'built_in',
      seq: 1,
      issued_at: '2026-11-08T00:00:00.000Z',
      last_check: null,
      last_outcome: 'no_key',
    },
  });
}
