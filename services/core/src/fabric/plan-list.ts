/**
 * ------------------------------------------------------------------
 *  Title    |  The built-in verdict list
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2 §2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every plan NVX Ancile knows, as this release ships it:
 *           |  the maker's own words, quoted, with the page and the
 *           |  day they were read, the verdict, the condition, whether
 *           |  the plan is for interactive use only, how many requests
 *           |  at once, where its allowance is read, its published
 *           |  limits and its peak hours.
 *  How      |  Plain data, checked against the contract at load. It is
 *           |  trusted as part of the release; nvx.sh may serve a newer
 *           |  list between releases, signed (verdicts.ts).
 *  Note     |  A plan whose terms are for personal, interactive use is
 *           |  also kept to one request at a time: the terms name no
 *           |  number, and one at a time is what a person working by
 *           |  hand sends. Kimi Code reports a concurrency error on
 *           |  overuse (plans-terms.md).
 * ------------------------------------------------------------------
 */

import { type PlanEntry, VerdictList } from '@nvx/contracts';

const CHECKED = '2026-10-25';

const GEMINI_GOOGLE_WORDS =
  'Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies.';

export const BUILT_IN_PLANS: PlanEntry[] = [
  {
    id: 'claude',
    name: 'Claude Pro or Max plan',
    maker: 'Anthropic',
    short: 'Claude',
    through: ['claude-code'],
    tools: null,
    verdict: 'conditions',
    words:
      'Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription.',
    source_url: 'https://code.claude.com/docs/en/legal-and-compliance',
    checked_on: CHECKED,
    condition:
      'Your own unmodified Claude Code, signed in through Anthropic’s own sign-in. NVX Ancile never sees or stores the token. One person per plan.',
    note: 'Limits assume ordinary, individual usage.',
    use: 'any',
    concurrency: null,
    reading: 'vendor_report',
    published: [],
    published_url: null,
    peak: null,
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT plan',
    maker: 'OpenAI',
    short: 'ChatGPT',
    through: ['codex'],
    tools: null,
    verdict: 'unclear',
    words: 'Build Codex into your own internal tools and workflows.',
    source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
    checked_on: CHECKED,
    condition: null,
    note: 'OpenAI’s terms page could not be read. NVX Ancile never reads Codex’s sign-in file.',
    use: 'any',
    concurrency: null,
    reading: 'vendor_report',
    published: [],
    published_url: null,
    peak: null,
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot plan',
    maker: 'GitHub',
    short: 'Copilot',
    through: ['copilot'],
    tools: null,
    verdict: 'allowed',
    words: 'The GitHub Copilot SDK is available to all existing GitHub Copilot subscribers.',
    source_url: 'https://github.blog/changelog/2026-06-02-copilot-sdk-is-now-generally-available/',
    checked_on: CHECKED,
    condition: null,
    note: 'ACP support in Copilot CLI is in public preview and may change.',
    use: 'any',
    concurrency: null,
    reading: 'ancile_count',
    published: [],
    published_url: null,
    peak: null,
  },
  {
    id: 'cursor',
    name: 'Cursor plan',
    maker: 'Cursor',
    short: 'Cursor',
    through: ['cursor'],
    tools: null,
    verdict: 'conditions',
    words:
      'The official way to use our agent outside the IDE is Cursor CLI `cursor-agent` and the Agent SDK.',
    source_url:
      'https://forum.cursor.com/t/using-cursor-frontier-models-like-composer-2-5-in-external-harnesses-e-g-codex/164676',
    checked_on: CHECKED,
    condition: 'Through Cursor’s own CLI or SDK only.',
    note: 'This is a Cursor staff reply on its forum, not its terms.',
    use: 'any',
    concurrency: null,
    reading: 'ancile_count',
    published: [],
    published_url: null,
    peak: null,
  },
  {
    id: 'gemini-google',
    name: 'Google AI Pro, with a Google sign-in',
    maker: 'Google',
    short: 'Google AI Pro',
    through: ['gemini'],
    tools: null,
    verdict: 'unclear_off',
    words: GEMINI_GOOGLE_WORDS,
    source_url: 'https://www.geminicli.com/docs/resources/tos-privacy',
    checked_on: CHECKED,
    condition: 'With a Gemini API key or Vertex AI there is no condition.',
    note: 'Driving the unmodified Gemini CLI is not addressed either way.',
    use: 'any',
    concurrency: null,
    reading: 'ancile_count',
    published: [
      { tier: 'AI Pro', window: 'day', amount: 1500, unit: 'requests' },
      { tier: 'Ultra', window: 'day', amount: 2000, unit: 'requests' },
    ],
    published_url: 'https://www.geminicli.com/docs/resources/quota-and-pricing',
    peak: null,
  },
  {
    id: 'zai',
    name: 'GLM Coding Plan',
    maker: 'Z.ai',
    short: 'Z.ai',
    through: [],
    tools:
      'One of Z.ai’s listed tools (ZCode, Claude Code, Codex, OpenCode, Cline and others), set up as Z.ai’s docs say.',
    verdict: 'conditions',
    words: 'GLM Coding Plan may only be used within officially supported tools and products.',
    source_url: 'https://docs.z.ai/devpack/usage-policy.md',
    checked_on: CHECKED,
    condition: 'Listed tools only, and only work you start.',
    note: 'NVX Ancile is not a listed tool, so it never calls the plan directly.',
    use: 'interactive',
    concurrency: 1,
    reading: 'ancile_count',
    published: [
      { tier: 'Lite', window: 'session', amount: 2000, unit: 'credits' },
      { tier: 'Pro', window: 'session', amount: 12000, unit: 'credits' },
      { tier: 'Max', window: 'session', amount: 28000, unit: 'credits' },
      { tier: 'Lite', window: 'week', amount: 10000, unit: 'credits' },
      { tier: 'Pro', window: 'week', amount: 60000, unit: 'credits' },
      { tier: 'Max', window: 'week', amount: 140000, unit: 'credits' },
    ],
    published_url: 'https://docs.z.ai/devpack/overview.md',
    peak: { days: 'weekdays', from: '14:00', to: '18:00', utc_offset_min: 480 },
  },
  {
    id: 'kimi',
    name: 'Kimi Code plan',
    maker: 'Moonshot AI',
    short: 'Kimi',
    through: ['kimi'],
    tools: null,
    verdict: 'conditions',
    words: 'Kimi Code subscriptions are for personal interactive use only.',
    source_url: 'https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html',
    checked_on: CHECKED,
    condition: 'Personal, interactive use only. NVX Ancile never changes how Kimi Code identifies itself.',
    note: null,
    use: 'interactive',
    concurrency: 1,
    reading: 'ancile_count',
    published: [],
    published_url: null,
    peak: null,
  },
  {
    id: 'minimax',
    name: 'MiniMax M Plan',
    maker: 'MiniMax',
    short: 'MiniMax',
    through: [],
    tools: 'mcode, or a compatible tool MiniMax names.',
    verdict: 'conditions',
    words: 'M Plan is designed for individual, interactive developer use.',
    source_url: 'https://platform.minimax.io/docs/token-plan/faq',
    checked_on: CHECKED,
    condition: 'Individual, interactive use. Automation should use pay-as-you-go.',
    note: null,
    use: 'interactive',
    concurrency: 1,
    reading: 'vendor_report',
    published: [],
    published_url: null,
    peak: null,
  },
  {
    id: 'qwen',
    name: 'Alibaba Coding Plan',
    maker: 'Alibaba',
    short: 'Qwen',
    through: ['qwen'],
    tools: null,
    verdict: 'conditions',
    words:
      'Do not use the plan’s API key for automated scripts, application backends, or other non-interactive scenarios.',
    source_url: 'https://www.alibabacloud.com/help/model-studio/coding-plan',
    checked_on: CHECKED,
    condition: 'Interactive use only: never for schedules or scripts.',
    note: null,
    use: 'interactive',
    concurrency: 1,
    reading: 'ancile_count',
    published: [
      { tier: null, window: 'session', amount: 6000, unit: 'requests' },
      { tier: null, window: 'week', amount: 45000, unit: 'requests' },
      { tier: null, window: 'month', amount: 90000, unit: 'requests' },
    ],
    published_url: 'https://www.alibabacloud.com/help/model-studio/coding-plan',
    peak: null,
  },
];

/** The list this release ships: seq 1, the floor any served list must rise above. */
export const BUILT_IN_LIST: VerdictList = VerdictList.parse({
  seq: 1,
  issued_at: '2026-11-08T00:00:00.000Z',
  plans: BUILT_IN_PLANS,
});
