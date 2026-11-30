/**
 * ------------------------------------------------------------------
 *  Title    |  Engine catalogue (Agent Client Protocol)
 *  Ref      |  docs/engines.md · PV2 §2 · EH1a · EH1b
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The engines NVX Ancile knows how to drive over ACP: who
 *           |  makes each, the exact command that starts its protocol
 *           |  server, the version Ancile has pinned, how the maker
 *           |  ships it, what the maker's terms say (quoted, with the
 *           |  page and the day it was read), how it signs in, and
 *           |  what it can do.
 *  How      |  Plain data. A pin is a version read on 7 Nov 2026 from
 *           |  the npm registry (with the integrity hash npm publishes)
 *           |  or from the maker's own releases page; anything else is
 *           |  null, which means "No pinned version yet" and the engine
 *           |  cannot run. Never a guessed version. The command is the
 *           |  one the maker's docs or its ACP registry entry gives.
 *           |  The capability record is the most the engine may do; a
 *           |  session can only narrow it (client.ts narrow), so
 *           |  `resumes_sessions` holds only when the engine says
 *           |  `loadSession` at initialise.
 *  Note     |  Verdicts follow PV2 §2 (the makers' own pages, 25 Oct)
 *           |  and, for engines PV2 does not list, the EH1 row and the
 *           |  makers' pages read 7 Nov. nvx.sh will serve a signed list
 *           |  later (TODO(phase-5): EH1 signed verdict list). Ancile
 *           |  never reads an engine's sign-in: the engine keeps it.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { CredentialId, EngineCapabilityRecord, ModelBilling, TermsVerdict } from '@nvx/contracts';

/** The day the pins below were read from npm and the makers' releases pages. */
export const PINS_READ_ON = '2026-11-07';

/** A sign-in method an engine offers that its maker's terms allow, and the variable that says you set it up. */
export interface AllowedLogin {
  /** The engine's ACP auth method id. */
  method: string;
  /** The environment variable that must be set (not empty) for this method. Ancile reads only whether it is. */
  env: string;
  /** The value it must have, when it is a switch rather than a key. */
  equals?: string;
}

export interface EngineTermsDef {
  verdict: TermsVerdict;
  words: string | null;
  source_url: string | null;
  /** The day the words were read on the maker's page. */
  checked_on: string;
  condition?: string;
  note?: string;
  /** PV2 §3: only work a person starts and can watch. */
  interactive_only?: boolean;
  /**
   * EH1b: a maker that allows some of the engine's own sign-ins and not others (Gemini CLI: a key or Vertex yes,
   * a Google login no). Without one of `allowed` set up, the engine is against its terms until the person chooses
   * Use anyway; with one, a session is started with that method, so the engine cannot fall back to the other.
   */
  login?: { against_methods: string[]; allowed: AllowedLogin[]; against_words: string; against_url: string };
}

/** GH1f: which variable an engine that uses several providers reads for each provider's key. */
export interface StoredKeysDecl {
  /** The variable the program reads for each provider's key, as its maker's docs (or models.dev) name it. */
  env: Partial<Record<CredentialId, string>>;
  /**
   * The variable that tells the program which provider to use, and its value for each provider; set from the first
   * chosen key that is still saved (goose: GOOSE_PROVIDER). Absent: the program finds the keys itself (OpenCode).
   */
  provider?: { env: string; value: Partial<Record<CredentialId, string>> } | null;
}

export interface EngineDefinition {
  id: string;
  name: string;
  maker: string;
  /** The program and arguments that start its ACP server. The first item is the program's name on PATH. */
  command: string[];
  install: {
    /** npm: Ancile installs it at the pin. binary and manual: the person installs it from the maker's page. */
    method: 'npm' | 'binary' | 'brew' | 'manual';
    /** The npm package, or the maker's download name. */
    package: string | null;
    /** The name of the executable the package installs. */
    bin: string;
    docs_url: string;
  };
  /** The version the protocol was recorded and tested against; null: none yet. */
  pin: string | null;
  /** The integrity hash npm published for the pin, read with the pin. Install refuses any other. */
  integrity?: string | null;
  /** Where the pin was read. */
  pinSource?: string | null;
  /** How to ask the program its version (exact arguments). */
  versionArgs: string[];
  terms: EngineTermsDef;
  capabilities: EngineCapabilityRecord;
  /** The Node the package needs, used until the installed package says (its `engines.node`). */
  nodeRange?: string;
  /** How its answers are paid for, for the receipt: a plan, a metered key, or nothing known. */
  billing: ModelBilling;
  /** The engine's own model names Ancile offers in the picker (`acp/<id>:<model>`); empty: its default only. */
  models: string[];
  /** Variables the engine is started with (its ACP registry entry's, such as turning its self-update off). */
  env?: Record<string, string>;
  /**
   * GH1d: the one key this engine can be handed from the keys saved in Settings (off until the person chooses one on
   * its card): the variable its program reads, as its maker's public docs name it, and which of Settings' keys fit
   * it. The engine no longer sees a `*_API_KEY` from Core's own shell (permissions/childEnv.ts), so this is the only
   * way a key reaches it. Absent: the engine takes no key from NVX Ancile (it signs in itself).
   * TODO(phase-5): Qwen Code, Amp, Factory Droid, Cursor and Cline, once a maker's docs name the one variable and
   * Settings stores a key of that kind (Amp, Droid and Cursor have no saved key of their own yet; a Qwen Code key is
   * tied to a base address; Cline's CLI documents no variable).
   */
  stored_key?: { env: string; from: readonly CredentialId[] } | null;
  /**
   * GH1f: an engine that uses several providers (goose, OpenCode) takes any saved key whose provider it has a variable
   * for, and the person may choose more than one. Each chosen key reaches this engine's own process only, under the
   * variable its maker's public docs name for that provider; off until chosen. Never together with `stored_key`.
   * A saved key with no entry in `env` is refused in plain words, never guessed at.
   */
  stored_keys?: StoredKeysDecl | null;
  /**
   * The maker's own sign-in, to run in a terminal tab when the engine does not offer a terminal method of its own:
   * the command, what to do in it, and the page that says so. Null: none is documented.
   */
  signIn?: { command: string[]; after: string | null; docs_url: string } | null;
  /**
   * EH1c: the engine is driven in its maker's own protocol by a native adapter (`native/`), not over ACP. The
   * command then starts that protocol's server (Codex: `codex app-server`). EH1d: Copilot is driven through
   * GitHub's own SDK, and its command stays the ACP server it falls back to.
   */
  native?: 'codex' | 'copilot' | null;
  /**
   * EH1d: what runs this engine when its native adapter will not start (Codex: the codex-acp bridge over ACP), with
   * a plain note on the card while it does. Used only if it is installed; never its own card.
   */
  fallback?: EngineDefinition | null;
}

/** What every engine over ACP may do at most. Narrowed at initialise; never widened. */
const ACP_CAPS: EngineCapabilityRecord = {
  permissions: 'ancile_gate_and_engine',
  files_via_ancile: true,
  terminal_via_ancile: true,
  images: false,
  resumes_sessions: true,
  reports_usage: false,
  data_leaves_machine: true,
};

/** DeepSeek Harness: its ACP profile, from its public docs/cli-help.md (`dsh --profile acp`). */
export const DEEPSEEK: EngineDefinition = {
  id: 'deepseek',
  name: 'DeepSeek Harness',
  maker: 'DeepSeek',
  command: ['dsh', '--profile', 'acp'],
  install: {
    method: 'npm',
    package: '@deepseek-ai/dsh',
    bin: 'dsh',
    docs_url: 'https://github.com/deepseek-ai/deepseek-harness',
  },
  // The version its repository declares (a release candidate). Its README promises breaking changes,
  // so the pin is the point: a different version pauses the engine instead of misbehaving.
  pin: '0.2.2-rc.1',
  integrity:
    'sha512-ijR9UEVYkG15Q/Q79JzvzLBzQOQfc63VLr9n6flpwHPhr5IKn2UxthnSoto/P9l7qGd7pPvI1Ra6TW7LH3oKpg==',
  pinSource: 'https://registry.npmjs.org/@deepseek-ai/dsh',
  nodeRange: '>=24.9.0',
  versionArgs: ['--version'],
  terms: {
    verdict: 'allowed',
    words: 'Open source (MIT). Its sign-in to DeepSeek is its own.',
    source_url: 'https://github.com/deepseek-ai/deepseek-harness',
    checked_on: '2026-11-05',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'key', payer: 'deepseek' },
  models: [],
  stored_key: { env: 'DEEPSEEK_API_KEY', from: ['deepseek'] },
};

/** GitHub Copilot CLI: allowed by its maker; its ACP server is in public preview. */
export const COPILOT: EngineDefinition = {
  id: 'copilot',
  name: 'GitHub Copilot CLI',
  maker: 'GitHub',
  command: ['copilot', '--acp'],
  install: {
    method: 'npm',
    package: '@github/copilot',
    bin: 'copilot',
    docs_url: 'https://docs.github.com/en/copilot/reference/acp-server',
  },
  pin: '1.0.107',
  integrity:
    'sha512-/ZNZTjIblK+8UznLp+wCu27DwhFgIveF5QvPNi0YmRIVaIx1UMzXmApZNuVcOsbdthCAHCVRnPz+J1Hq3wYotw==',
  pinSource: 'https://registry.npmjs.org/@github/copilot',
  nodeRange: '>=22',
  versionArgs: ['--version'],
  terms: {
    verdict: 'allowed',
    words: 'The GitHub Copilot SDK is available to all existing GitHub Copilot subscribers.',
    source_url: 'https://github.blog/changelog/2026-06-02-copilot-sdk-is-now-generally-available/',
    checked_on: '2026-10-25',
    note: 'ACP support in Copilot CLI is in public preview and may change (GitHub’s ACP page, 7 Nov 2026).',
  },
  // EH1d: through GitHub's own SDK, Copilot reports its tokens and each call's premium-request multiplier.
  capabilities: { ...ACP_CAPS, reports_usage: true },
  billing: { kind: 'plan', payer: 'github' },
  models: [],
  stored_key: { env: 'COPILOT_GITHUB_TOKEN', from: ['github'] },
  native: 'copilot',
  signIn: {
    command: ['copilot'],
    after: 'Type /login and follow the steps.',
    docs_url: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli',
  },
};

/** Cursor's CLI (`agent acp`). Installed by Cursor's own script, so no version could be read to pin. */
export const CURSOR: EngineDefinition = {
  id: 'cursor',
  name: 'Cursor CLI',
  maker: 'Cursor',
  command: ['agent', 'acp'],
  install: { method: 'manual', package: null, bin: 'agent', docs_url: 'https://cursor.com/docs/cli/acp' },
  // Cursor ships through an install script and its changelog page names no CLI version that could be read today.
  pin: null,
  pinSource: null,
  versionArgs: ['--version'],
  terms: {
    verdict: 'conditions',
    words:
      'The official way to use our agent outside the IDE is Cursor CLI `cursor-agent` and the Agent SDK.',
    source_url:
      'https://forum.cursor.com/t/using-cursor-frontier-models-like-composer-2-5-in-external-harnesses-e-g-codex/164676',
    checked_on: '2026-10-25',
    condition: 'Through Cursor’s own CLI or SDK only.',
    note: 'This is a Cursor staff reply on its forum, not its terms.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'plan', payer: 'cursor' },
  models: [],
  signIn: { command: ['agent', 'login'], after: null, docs_url: 'https://cursor.com/docs/cli/acp' },
};

/**
 * EH1d: EH1b's Codex ACP adapter (Apache-2.0, by OpenAI, JetBrains and Zed), kept only as Codex's
 * automatic fallback when its app-server will not start. Pinned as EH1b read it (25 Oct, with npm's integrity hash).
 */
export const CODEX_ACP_BRIDGE: EngineDefinition = {
  id: 'codex-acp',
  name: 'Codex (codex-acp bridge)',
  maker: 'OpenAI',
  command: ['codex-acp'],
  install: {
    method: 'npm',
    package: '@agentclientprotocol/codex-acp',
    bin: 'codex-acp',
    docs_url: 'https://github.com/agentclientprotocol/codex-acp',
  },
  pin: '2.5.0',
  integrity:
    'sha512-7e/4OhJwpvSTqsjiokoVYRV7O1XGem1CAsQgO1opmGYbRD5LvmydwDlJrldzQYO5TcPWueGzQ2Jdvyvp6l3qDw==',
  pinSource: 'https://registry.npmjs.org/@agentclientprotocol/codex-acp',
  versionArgs: ['--version'],
  terms: {
    verdict: 'unclear',
    words: 'Build Codex into your own internal tools and workflows.',
    source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
    checked_on: '2026-10-25',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'plan', payer: 'openai' },
  models: [],
  stored_key: { env: 'OPENAI_API_KEY', from: ['openai'] },
  signIn: null,
};

/** EH1c: the day Codex's pin was read from the npm registry. */
export const CODEX_PIN_READ_ON = '2026-11-09';

/**
 * Codex, natively (EH1c): OpenAI's own `codex app-server`, from its npm package (Apache-2.0), driven by
 * `native/codex.ts`. It replaces EH1b's ACP adapter (codex-acp): the app-server reports the ChatGPT plan's
 * allowance and whether it is signed in, which no ACP adapter carries. OpenAI's terms are unclear.
 */
export const CODEX: EngineDefinition = {
  id: 'codex',
  name: 'Codex',
  maker: 'OpenAI',
  command: ['codex', 'app-server'],
  install: {
    method: 'npm',
    package: '@openai/codex',
    bin: 'codex',
    docs_url: 'https://learn.chatgpt.com/docs/app-server',
  },
  // Read on 9 Nov 2026 from registry.npmjs.org/@openai/codex/latest, with the integrity hash npm published.
  pin: '0.167.0',
  integrity:
    'sha512-1FSQgbTIKAdTub5Ln6z36NT4eXDmBRkinfigzycbgn9yLZdJ3UdkQZqr0N7jnl8/D1xxT/Pz3Fl2l7S2dmRaFA==',
  pinSource: 'https://registry.npmjs.org/@openai/codex',
  versionArgs: ['--version'],
  terms: {
    verdict: 'unclear',
    words: 'Build Codex into your own internal tools and workflows.',
    source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
    checked_on: '2026-10-25',
    note: 'OpenAI’s terms page could not be read. NVX Ancile runs Codex’s own app-server and never reads Codex’s sign-in file.',
  },
  capabilities: {
    // Codex asks before it acts (its strictest policy); NVX Ancile's gate answers every ask.
    permissions: 'ancile_gate_and_engine',
    // Codex reads, writes and runs commands itself, after the gate says yes to each ask.
    files_via_ancile: false,
    terminal_via_ancile: false,
    images: false,
    resumes_sessions: true,
    // Its token counts per turn (thread/tokenUsage/updated).
    reports_usage: true,
    data_leaves_machine: true,
  },
  billing: { kind: 'plan', payer: 'openai' },
  models: [],
  stored_key: { env: 'OPENAI_API_KEY', from: ['openai'] },
  // OpenAI's documented sign-in: `codex login` (a ChatGPT login in the browser, or an API key).
  signIn: {
    command: ['codex', 'login'],
    after: 'Choose how to sign in there; Codex keeps the sign-in.',
    docs_url: 'https://github.com/openai/codex',
  },
  native: 'codex',
  fallback: CODEX_ACP_BRIDGE,
};

const GEMINI_GOOGLE_WORDS =
  'Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies.';

/** Gemini CLI: allowed with a Gemini API key or Vertex AI; a Google login is against Google's terms. */
export const GEMINI: EngineDefinition = {
  id: 'gemini',
  name: 'Gemini CLI',
  maker: 'Google',
  command: ['gemini', '--acp'],
  install: {
    method: 'npm',
    package: '@google/gemini-cli',
    bin: 'gemini',
    docs_url: 'https://www.geminicli.com/docs/',
  },
  pin: '0.67.0',
  integrity:
    'sha512-lDJfCcYem6/6QZdwZFiGfOu1ZxJJ+j4wsr4HlmcYBfqUHTDXLKDv1MPUXYL2Ok1ygdfMve0F5KrW/ORNZRSHIg==',
  pinSource: 'https://registry.npmjs.org/@google/gemini-cli',
  nodeRange: '>=20',
  versionArgs: ['--version'],
  terms: {
    verdict: 'conditions',
    words: GEMINI_GOOGLE_WORDS,
    source_url: 'https://www.geminicli.com/docs/resources/tos-privacy',
    checked_on: '2026-10-25',
    condition: 'With a Gemini API key or Vertex AI. A Google login is against Google’s terms.',
    login: {
      // AuthType.LOGIN_WITH_GOOGLE in gemini-cli's own source (packages/core/src/core/contentGenerator.ts).
      against_methods: ['oauth-personal'],
      allowed: [
        { method: 'gemini-api-key', env: 'GEMINI_API_KEY' },
        { method: 'vertex-ai', env: 'GOOGLE_GENAI_USE_VERTEXAI', equals: 'true' },
      ],
      against_words: GEMINI_GOOGLE_WORDS,
      against_url: 'https://www.geminicli.com/docs/resources/tos-privacy',
    },
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'key', payer: 'google' },
  models: [],
  stored_key: { env: 'GEMINI_API_KEY', from: ['google'] },
  signIn: null,
};

/** OpenCode: open source (MIT), with sign-ins of its own. */
export const OPENCODE: EngineDefinition = {
  id: 'opencode',
  name: 'OpenCode',
  maker: 'Anomaly',
  command: ['opencode', 'acp'],
  install: { method: 'npm', package: 'opencode-ai', bin: 'opencode', docs_url: 'https://opencode.ai/docs' },
  // npm and its releases page both said 1.19.5 on 7 Nov.
  pin: '1.19.5',
  integrity:
    'sha512-tEqMvQahfhdDj8vceYpXtoIrvjPXm5XRfetWnPN5YISueU7adNx9JcUA3zZ+2GKuDVgDpGdQe1ZLtCZDjqodvA==',
  pinSource: 'https://registry.npmjs.org/opencode-ai',
  versionArgs: ['--version'],
  terms: {
    verdict: 'allowed',
    words: 'MIT License',
    source_url: 'https://github.com/anomalyco/opencode/blob/dev/LICENSE',
    checked_on: PINS_READ_ON,
    note: 'Open source. A plan you sign in to inside OpenCode keeps that plan’s own terms.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'key', payer: null },
  models: [],
  // GH1f: the variables models.dev lists for each provider (read 18 Nov 2026); OpenCode finds a key by its variable.
  stored_keys: {
    env: {
      anthropic: 'ANTHROPIC_API_KEY',
      openai: 'OPENAI_API_KEY',
      google: 'GOOGLE_GENERATIVE_AI_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      deepseek: 'DEEPSEEK_API_KEY',
      moonshot: 'MOONSHOT_API_KEY',
      minimax: 'MINIMAX_API_KEY',
      zai: 'ZHIPU_API_KEY',
      qwen: 'DASHSCOPE_API_KEY',
      xai: 'XAI_API_KEY',
      mistral: 'MISTRAL_API_KEY',
      huggingface: 'HF_TOKEN',
    },
  },
  signIn: null,
};

/** goose, by Block: open source (Apache-2.0). A release binary the person installs. */
export const GOOSE: EngineDefinition = {
  id: 'goose',
  name: 'goose',
  maker: 'Block',
  command: ['goose', 'acp'],
  install: {
    method: 'binary',
    package: null,
    bin: 'goose',
    docs_url: 'https://github.com/block/goose/releases',
  },
  pin: '1.57.0',
  integrity: null,
  pinSource: 'https://github.com/block/goose/releases/tag/v1.57.0',
  versionArgs: ['--version'],
  terms: {
    verdict: 'allowed',
    words: 'Apache License, Version 2.0',
    source_url: 'https://github.com/block/goose/blob/main/LICENSE',
    checked_on: PINS_READ_ON,
    note: 'Open source. A plan you use inside goose keeps that plan’s own terms.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'key', payer: null },
  models: [],
  // GH1f: from goose's providers page and its provider definitions (read 18 Nov 2026). Moonshot and Z.ai need a base
  // address setting as well as a key, so goose has no entry for them here: they are refused, not guessed at.
  stored_keys: {
    env: {
      anthropic: 'ANTHROPIC_API_KEY',
      openai: 'OPENAI_API_KEY',
      google: 'GOOGLE_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      xai: 'XAI_API_KEY',
      mistral: 'MISTRAL_API_KEY',
      deepseek: 'DEEPSEEK_API_KEY',
      minimax: 'MINIMAX_API_KEY',
      qwen: 'DASHSCOPE_API_KEY',
    },
    // goose's docs: GOOSE_PROVIDER names the provider to use. DeepSeek and Qwen are goose's `custom_deepseek` and
    // `alibaba` definitions.
    provider: {
      env: 'GOOSE_PROVIDER',
      value: {
        anthropic: 'anthropic',
        openai: 'openai',
        google: 'google',
        openrouter: 'openrouter',
        xai: 'xai',
        mistral: 'mistral',
        deepseek: 'custom_deepseek',
        minimax: 'minimax',
        qwen: 'alibaba',
      },
    },
  },
  signIn: null,
};

/** Qwen Code: allowed for interactive use; its Coding Plan forbids scripts and back ends. */
export const QWEN: EngineDefinition = {
  id: 'qwen',
  name: 'Qwen Code',
  maker: 'Alibaba',
  command: ['qwen', '--acp'],
  install: {
    method: 'npm',
    package: '@qwen-code/qwen-code',
    bin: 'qwen',
    docs_url: 'https://qwenlm.github.io/qwen-code-docs/en/users/overview',
  },
  pin: '0.26.9',
  integrity:
    'sha512-2orVsP3Dr01gk38STbYTWcFZeXftc0QXDHhglK7YPsIwgmumvnJeTAu1N00esRUwuLcevZ8k4godLwypDKb1LA==',
  pinSource: 'https://registry.npmjs.org/@qwen-code/qwen-code',
  nodeRange: '>=22.0.0',
  versionArgs: ['--version'],
  terms: {
    verdict: 'conditions',
    words:
      'Do not use the plan’s API key for automated scripts, application backends, or other non-interactive scenarios.',
    source_url: 'https://www.alibabacloud.com/help/model-studio/coding-plan',
    checked_on: '2026-10-25',
    condition: 'Interactive use only: never for schedules or scripts.',
    interactive_only: true,
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'plan', payer: 'alibaba' },
  models: [],
  signIn: {
    command: ['qwen'],
    after: 'Type /auth and choose how to sign in.',
    docs_url: 'https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/',
  },
};

/** Kimi Code, by Moonshot AI: personal, interactive use. */
export const KIMI: EngineDefinition = {
  id: 'kimi',
  name: 'Kimi Code',
  maker: 'Moonshot AI',
  command: ['kimi', 'acp'],
  install: {
    method: 'npm',
    package: '@moonshot-ai/kimi-code',
    bin: 'kimi',
    docs_url: 'https://moonshotai.github.io/kimi-code/',
  },
  pin: '2.5.2',
  integrity:
    'sha512-a7UuugqQuPBHB2ZMiu8ezAFIwJ0dn6xanuRnTqa2pXXu12ng7kvigAlXy47TxNKpnyj8vgaNStedTv4kbqSCuA==',
  pinSource: 'https://registry.npmjs.org/@moonshot-ai/kimi-code',
  nodeRange: '>=22.19.0',
  versionArgs: ['--version'],
  terms: {
    verdict: 'conditions',
    words: 'Kimi Code subscriptions are for personal interactive use only.',
    source_url: 'https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html',
    checked_on: '2026-10-25',
    condition: 'Personal, interactive use only. NVX Ancile never changes how Kimi Code identifies itself.',
    interactive_only: true,
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'plan', payer: 'moonshot' },
  models: [],
  stored_key: { env: 'KIMI_API_KEY', from: ['moonshot'] },
  signIn: {
    command: ['kimi'],
    after: 'Type /login and choose Kimi Code or an API key.',
    docs_url: 'https://moonshotai.github.io/kimi-code/',
  },
};

/** Amp, through a community ACP adapter (not by Amp). Amp's terms say nothing found about other apps. */
export const AMP: EngineDefinition = {
  id: 'amp',
  name: 'Amp',
  maker: 'Amp',
  command: ['amp-acp'],
  install: {
    method: 'binary',
    package: null,
    bin: 'amp-acp',
    docs_url: 'https://github.com/tao12345666333/amp-acp',
  },
  pin: '0.12.0',
  integrity: null,
  pinSource: 'https://github.com/tao12345666333/amp-acp/releases/tag/v0.12.0',
  versionArgs: ['--version'],
  terms: {
    verdict: 'unclear',
    words: null,
    source_url: 'https://ampcode.com/terms',
    checked_on: PINS_READ_ON,
    note: 'Amp’s terms say nothing we found about other apps driving its CLI. The adapter is by a third party, not by Amp, and needs Amp’s own CLI.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'plan', payer: 'amp' },
  models: [],
  signIn: { command: ['amp', 'login'], after: null, docs_url: 'https://github.com/tao12345666333/amp-acp' },
};

/** Factory Droid: its terms bar serving others; driving it for yourself is not addressed. */
export const DROID: EngineDefinition = {
  id: 'droid',
  name: 'Factory Droid',
  maker: 'Factory',
  command: ['droid', 'exec', '--output-format', 'acp-daemon'],
  install: {
    method: 'npm',
    package: 'droid',
    bin: 'droid',
    docs_url: 'https://docs.factory.ai/cli/getting-started/quickstart',
  },
  pin: '1.5.0',
  integrity:
    'sha512-IzDBw6cJsyYcjVAggy0ELCuWe7EUv2tqSBgNia3YS8RkJT76ToRyTKu7kM6Et8N+mrkC0v33uHS/yywIDSwh4w==',
  pinSource: 'https://registry.npmjs.org/droid',
  nodeRange: '>=20.0.0',
  versionArgs: ['--version'],
  // As its ACP registry entry starts it: a pinned version must not update itself.
  env: { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' },
  terms: {
    verdict: 'unclear',
    words: 'use the Factory Technology on behalf of, or to provide any product or service to, third parties',
    source_url: 'https://factory.ai/legal/terms',
    checked_on: PINS_READ_ON,
    note: 'Factory lists this among what you may not do. Using Droid for yourself through NVX Ancile is not addressed.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'plan', payer: 'factory' },
  models: [],
  signIn: {
    command: ['droid'],
    after: 'Sign in through your browser when it asks.',
    docs_url: 'https://docs.factory.ai/cli/getting-started/quickstart',
  },
};

/** Cline's CLI: open source (Apache-2.0). */
export const CLINE: EngineDefinition = {
  id: 'cline',
  name: 'Cline',
  maker: 'Cline',
  command: ['cline', '--acp'],
  install: { method: 'npm', package: 'cline', bin: 'cline', docs_url: 'https://cline.bot/cli' },
  pin: '3.0.74',
  integrity:
    'sha512-pCaRaJ6Jx50Urej+BYjpGkpZnFbPDCPsibKEbIjEuVxETXbZ/A1SMij8Thy8FobercevXX6hV7joAzU7OG5lzA==',
  pinSource: 'https://registry.npmjs.org/cline',
  versionArgs: ['--version'],
  terms: {
    verdict: 'allowed',
    words: 'Apache License, Version 2.0',
    source_url: 'https://github.com/cline/cline/blob/main/LICENSE',
    checked_on: PINS_READ_ON,
    note: 'Open source. A plan you use inside Cline keeps that plan’s own terms.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'key', payer: null },
  models: [],
  signIn: null,
};

/** Mistral Vibe: its commercial terms bar building it into products for others; personal use is not addressed. */
export const VIBE: EngineDefinition = {
  id: 'vibe',
  name: 'Mistral Vibe',
  maker: 'Mistral AI',
  command: ['vibe-acp'],
  install: {
    method: 'binary',
    package: null,
    bin: 'vibe-acp',
    docs_url: 'https://github.com/mistralai/mistral-vibe/releases',
  },
  pin: '3.1.0',
  integrity: null,
  pinSource: 'https://github.com/mistralai/mistral-vibe/releases/tag/v3.1.0',
  versionArgs: ['--version'],
  terms: {
    verdict: 'unclear',
    words:
      'integrate or combine Vibe with your own products you offer to third-parties including any other software, hardware, or other technology',
    source_url: 'https://legal.mistral.ai/terms/commercial-terms-of-service',
    checked_on: PINS_READ_ON,
    note: 'Mistral lists this among what you may not do. Using Vibe for yourself through NVX Ancile is not addressed.',
  },
  capabilities: { ...ACP_CAPS },
  billing: { kind: 'key', payer: 'mistral' },
  models: [],
  stored_key: { env: 'MISTRAL_API_KEY', from: ['mistral'] },
  signIn: {
    command: ['vibe', '--setup'],
    after: 'Enter your Mistral API key.',
    docs_url: 'https://github.com/mistralai/mistral-vibe',
  },
};

export const CATALOGUE: readonly EngineDefinition[] = [
  DEEPSEEK,
  COPILOT,
  CURSOR,
  CODEX,
  GEMINI,
  OPENCODE,
  GOOSE,
  QWEN,
  KIMI,
  AMP,
  DROID,
  CLINE,
  VIBE,
];

export function definitionOf(id: string, catalogue: readonly EngineDefinition[] = CATALOGUE) {
  return catalogue.find((d) => d.id === id);
}

/** Is one of the logins the maker allows set up in this environment? Only whether a variable is set is read. */
export function allowedLoginOf(
  def: Pick<EngineDefinition, 'terms'>,
  env: Record<string, string | undefined>,
): AllowedLogin | null {
  for (const a of def.terms.login?.allowed ?? []) {
    const v = env[a.env];
    if (typeof v === 'string' && v.trim() !== '' && (a.equals === undefined || v.trim() === a.equals))
      return a;
  }
  return null;
}
