/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: engine cards
 *  Ref      |  EH1a (spec EH1a) · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each place an engine can be: ready, not installed,
 *           |  installing, signed out, against its maker's terms (and
 *           |  the second step before Use anyway), terms unclear, a
 *           |  version other than the tested one, not tested yet,
 *           |  paused, and a sign-in that wants a terminal.
 *  How      |  The pure card view, fed from contract-checked fixtures,
 *           |  and the whole group over the fake Core for loading, a
 *           |  failed load and the full list. The hard data lengthens
 *           |  names, reasons and the vendor's quoted words.
 * ------------------------------------------------------------------
 */

import { EngineCard } from '@nvx/contracts';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { engineCard as engineCardContract } from '../contracts/engineCard';
import { useUi } from '../state/ui';
import { EngineCardView, EnginesGroup } from './EngineCards';

const NOOP = {
  onInstall: () => undefined,
  onSignIn: () => undefined,
  onCheck: () => undefined,
  onAccept: () => undefined,
  onFetchRuntime: () => undefined,
  onRemoveRuntime: () => undefined,
};

const DEEPSEEK = {
  id: 'deepseek',
  name: 'DeepSeek Harness',
  maker: 'DeepSeek',
  transport: 'acp',
  version_pin: '0.2.2-rc.1',
  installed: true,
  installed_version: '0.2.2-rc.1',
  requires_node: '>=24.9.0',
  install: {
    method: 'npm',
    package: '@deepseek-ai/dsh',
    command: ['dsh', '--profile', 'acp'],
    docs_url: 'https://github.com/deepseek-ai/deepseek-harness',
    integrity_checked: true,
  },
  sign_in: 'signed_in',
  terms: {
    verdict: 'allowed',
    words: 'Open source (MIT). Its sign-in to DeepSeek is its own.',
    source_url: 'https://github.com/deepseek-ai/deepseek-harness',
    accepted: false,
  },
  capabilities: {
    permissions: 'ancile_gate_and_engine',
    files_via_ancile: true,
    terminal_via_ancile: true,
    images: false,
    resumes_sessions: false,
    reports_usage: false,
    data_leaves_machine: true,
  },
  state: 'ready',
  reason: null,
  model_id: 'acp/deepseek',
} as const;

const GEMINI = {
  ...DEEPSEEK,
  id: 'gemini',
  name: 'Gemini CLI',
  maker: 'Google',
  version_pin: '0.9.0',
  installed: true,
  installed_version: '0.9.0',
  install: { ...DEEPSEEK.install, package: '@google/gemini-cli', command: ['gemini', '--acp'] },
  sign_in: 'unknown',
  terms: {
    verdict: 'against',
    words:
      'Directly accessing the services powering Gemini CLI using third-party software, tools, or services is a violation of applicable terms and policies.',
    source_url: 'https://www.geminicli.com/docs/resources/tos-privacy',
    accepted: false,
  },
  state: 'against_terms',
  reason:
    'Without a key set up that Google allows, Gemini CLI signs in with a Google login, which Google’s terms do not allow other apps to use. It is off. Choose a stored key on this card to use it with a key.',
  model_id: 'acp/gemini',
  // GH1d: the way out of that warning is a Google key saved in Settings, handed to Gemini CLI only if chosen.
  stored_key: {
    env: 'GEMINI_API_KEY',
    chosen: null,
    missing: false,
    choices: [{ id: 'google', name: 'Google' }],
  },
} as const;

/** EH1b fixtures: words and pins as the catalogue holds them (read 25 Oct and 7 Nov 2026). */
const COPILOT = {
  ...DEEPSEEK,
  id: 'copilot',
  name: 'GitHub Copilot CLI',
  maker: 'GitHub',
  version_pin: '1.0.107',
  installed_version: '1.0.107',
  requires_node: '>=22',
  install: { ...DEEPSEEK.install, package: '@github/copilot', command: ['copilot', '--acp'] },
  terms: {
    verdict: 'allowed',
    words: 'The GitHub Copilot SDK is available to all existing GitHub Copilot subscribers.',
    source_url: 'https://github.blog/changelog/2026-06-02-copilot-sdk-is-now-generally-available/',
    accepted: false,
    checked_on: '2026-10-25',
    condition: null,
    note: 'ACP support in Copilot CLI is in public preview and may change (GitHub’s ACP page, 7 Nov 2026).',
  },
  model_id: 'acp/copilot',
} as const;

const KIMI = {
  ...DEEPSEEK,
  id: 'kimi',
  name: 'Kimi Code',
  maker: 'Moonshot AI',
  version_pin: '2.5.2',
  installed_version: '2.5.2',
  requires_node: '>=22.19.0',
  install: { ...DEEPSEEK.install, package: '@moonshot-ai/kimi-code', command: ['kimi', 'acp'] },
  terms: {
    verdict: 'conditions',
    words: 'Kimi Code subscriptions are for personal interactive use only.',
    source_url: 'https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html',
    accepted: false,
    checked_on: '2026-10-25',
    condition: 'Personal, interactive use only. NVX Ancile never changes how Kimi Code identifies itself.',
    note: null,
    interactive_only: true,
  },
  model_id: 'acp/kimi',
} as const;

const CURSOR = {
  ...DEEPSEEK,
  id: 'cursor',
  name: 'Cursor CLI',
  maker: 'Cursor',
  version_pin: null,
  installed: false,
  installed_version: null,
  requires_node: null,
  install: {
    method: 'manual',
    package: null,
    command: ['agent', 'acp'],
    docs_url: 'https://cursor.com/docs/cli/acp',
    integrity_checked: false,
  },
  sign_in: 'unknown',
  terms: {
    verdict: 'conditions',
    words:
      'The official way to use our agent outside the IDE is Cursor CLI `cursor-agent` and the Agent SDK.',
    source_url:
      'https://forum.cursor.com/t/using-cursor-frontier-models-like-composer-2-5-in-external-harnesses-e-g-codex/164676',
    accepted: false,
    checked_on: '2026-10-25',
    condition: 'Through Cursor’s own CLI or SDK only.',
    note: 'This is a Cursor staff reply on its forum, not its terms.',
  },
  state: 'not_pinned',
  model_id: 'acp/cursor',
} as const;

const GOOSE = {
  ...DEEPSEEK,
  id: 'goose',
  name: 'goose',
  maker: 'Block',
  version_pin: '1.57.0',
  requires_node: null,
  install: {
    method: 'binary',
    package: null,
    command: ['goose', 'acp'],
    docs_url: 'https://github.com/block/goose/releases',
    integrity_checked: false,
  },
  terms: {
    verdict: 'allowed',
    words: 'Apache License, Version 2.0',
    source_url: 'https://github.com/block/goose/blob/main/LICENSE',
    accepted: false,
    checked_on: '2026-11-07',
    condition: null,
    note: 'Open source. A plan you use inside goose keeps that plan’s own terms.',
  },
  model_id: 'acp/goose',
} as const;

/** EH1d: Codex, native, signed in, at its pin. */
const CODEX_CARD = {
  id: 'codex',
  name: 'Codex',
  maker: 'OpenAI',
  transport: 'native',
  version_pin: '0.167.0',
  installed_version: '0.167.0',
  install: { ...DEEPSEEK.install, package: '@openai/codex', command: ['codex', 'app-server'] },
  terms: {
    verdict: 'unclear',
    words: 'Build Codex into your own internal tools and workflows.',
    source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
    accepted: true,
  },
  sign_in: 'signed_in',
  model_id: 'acp/codex',
};

/** EH1f: Copilot's SDK runtime, fetched inside NVX Ancile. */
const RUNTIME = {
  name: 'Copilot runtime',
  version: '1.0.31',
  state: 'absent',
  size_bytes: 196_758_289,
  fetched_bytes: null,
  path: null,
  detail: null,
} as const;

/**
 * GH1f: goose's stored keys as Core sends them: the saved keys it has a variable for, the ticked ones in the order
 * ticked (`gone`: ticked but no longer saved), and the provider it is told to use, from the first one still saved.
 */
function gooseKeys(c: StoryCtx, ticked: string[], gone: string[] = []): Record<string, unknown> {
  const saved = [
    { id: 'openrouter', name: c.hard ? c.str.model : 'OpenRouter', env: 'OPENROUTER_API_KEY' },
    { id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY' },
    { id: 'google', name: 'Google', env: 'GOOGLE_API_KEY' },
  ];
  const chosen = ticked.map((id) => {
    const k = saved.find((s) => s.id === id) ?? { id, name: id, env: id };
    return { ...k, missing: gone.includes(id) };
  });
  const first = chosen.find((k) => !k.missing);
  return {
    choices: saved.filter((s) => !gone.includes(s.id)),
    chosen,
    provider: first ? { env: 'GOOSE_PROVIDER', value: first.id, from: first.id } : null,
  };
}

function card(c: StoryCtx, over: Record<string, unknown> = {}): EngineCard {
  const base: Record<string, unknown> = { ...DEEPSEEK, ...over };
  if (c.hard) {
    base.name = c.str.model;
    base.maker = c.str.person;
    if (typeof base.reason === 'string') base.reason = c.str.paragraph;
  }
  return fixture(EngineCard, base);
}

function view(
  c: StoryCtx,
  over: Record<string, unknown> = {},
  extra: Partial<Parameters<typeof EngineCardView>[0]> = {},
  /** EH1d: a card taller than its tile (Details open) scrolls, as the settings page it sits in does. */
  scroll = false,
) {
  return (
    <div
      style={
        scroll
          ? {
              padding: 8,
              height: '100%',
              overflow: 'auto',
              overscrollBehavior: 'contain',
              boxSizing: 'border-box',
            }
          : { padding: 8 }
      }
    >
      <EngineCardView card={card(c, over)} actions={NOOP} {...extra} />
    </div>
  );
}

export default defineStories({
  id: 'engines.cards',
  contract: engineCardContract,
  title: 'Engine cards',
  // The tallest state (the terms the card is held against) is about 676 px at this width: the tile holds it whole.
  minTile: [320, 700],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium' },
  states: {
    loading: (c) => {
      quietCore(c);
      useUi.setState({ demo: false });
      c.api('GET', '/engines/cards', never);
      return (
        <div style={{ padding: 8 }}>
          <EnginesGroup />
        </div>
      );
    },
    empty: na(
      'The catalogue always lists the engines NVX Ancile knows; a list with none is not a state Core sends.',
    ),
    error: na(
      'A failed read is the shared LoadFailed, drawn and checked in the state kit; this group adds nothing to it.',
    ),
    partial: (c) =>
      view(
        c,
        {
          state: 'not_installed',
          installed: false,
          installed_version: null,
          reason: 'DeepSeek Harness is not installed on this computer.',
        },
        { busy: 'install' },
      ),
    cancelled: na('Installing and signing in carry on in the engine; the card has nothing to cancel.'),
    offline: na(
      'Offline is the shared LoadFailed with its offline words, drawn and checked in the state kit.',
    ),
    private: na('A private notebook never reaches an engine; the picker says so, and the card is the same.'),
    noKey: na(
      'An engine keeps its own sign-in; the saved key it can be handed is its own states below (none saved, chosen, no longer saved).',
    ),
    overBudget: na(
      'An engine reports no usage to count against a limit; the receipt marks the figure as an estimate.',
    ),
    modelUnavailable: (c) =>
      view(c, {
        state: 'paused',
        reason:
          'DeepSeek Harness sent something NVX Ancile did not expect. It is paused until you check again.',
      }),

    ready: (c) => view(c),
    notInstalled: (c) =>
      view(c, {
        state: 'not_installed',
        installed: false,
        installed_version: null,
        sign_in: 'unknown',
        reason: 'DeepSeek Harness is not installed on this computer.',
      }),
    signedOut: (c) =>
      view(c, {
        state: 'signed_out',
        sign_in: 'signed_out',
        reason: 'DeepSeek Harness says it is not signed in.',
      }),
    signInInTerminal: (c) =>
      view(
        c,
        { state: 'signed_out', sign_in: 'signed_out', reason: 'DeepSeek Harness says it is not signed in.' },
        {
          signIn: {
            status: 'terminal',
            command: c.hard ? c.str.command : 'dsh login',
            note: 'DeepSeek Harness signs in from a terminal. Run this command there, then press Check again.',
          },
        },
      ),
    againstTerms: (c) => view(c, GEMINI),
    againstTermsSecondStep: {
      render: (c) => view(c, GEMINI),
      play: [{ do: 'click', target: '.eng-card__terms > button' }],
    },
    termsUnclear: (c) =>
      view(c, {
        state: 'needs_confirmation',
        reason: 'OpenAI’s terms for Codex are unclear. Confirm once to use it.',
        terms: {
          verdict: 'unclear',
          words: 'Build Codex into your own internal tools and workflows.',
          source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
          accepted: false,
        },
      }),
    needsNewerNode: (c) =>
      view(c, {
        state: 'needs_node',
        installed_version: null,
        reason:
          'DeepSeek Harness needs Node 24.9 or newer. This computer has 22.17.1. Install a newer Node, then press Check again.',
      }),
    wrongVersion: (c) =>
      view(c, {
        state: 'wrong_version',
        installed_version: '0.3.0',
        reason: 'This computer has DeepSeek Harness 0.3.0. NVX Ancile has tested 0.2.2-rc.1.',
      }),
    notTestedYet: (c) =>
      view(c, {
        ...CURSOR,
        reason:
          'No pinned version yet. NVX Ancile could not read a version of Cursor CLI to pin from its maker, so it does not run.',
      }),

    // EH1b: the verdicts, a maker's own install, a sign-in in the terminal, and an engine that has been used.
    allowed: (c) => view(c, COPILOT),
    conditions: (c) => view(c, KIMI),
    installedByMaker: (c) =>
      view(c, {
        ...GOOSE,
        state: 'not_installed',
        installed: false,
        installed_version: null,
        reason: 'goose is not installed on this computer.',
      }),
    signingInInTerminal: (c) =>
      view(c, {
        ...COPILOT,
        state: 'signed_out',
        sign_in: 'signed_out',
        reason: 'GitHub Copilot CLI says it is not signed in.',
        signing_in: {
          terminal_id: 'term_signin',
          command: c.hard ? c.str.command : 'copilot',
          started_at: '2026-11-07T00:00:00.000Z',
          state: 'running',
          exit_code: null,
          ended_at: null,
        },
      }),
    signInClosed: (c) =>
      view(c, {
        ...COPILOT,
        state: 'signed_out',
        sign_in: 'signed_out',
        reason: 'GitHub Copilot CLI says it is not signed in.',
        last_sign_in: {
          terminal_id: 'term_signin',
          command: 'copilot',
          started_at: '2026-11-07T00:00:00.000Z',
          state: 'closed',
          exit_code: null,
          ended_at: '2026-11-07T00:01:00.000Z',
        },
      }),
    used: (c) =>
      view(c, {
        usage: c.hard ? { turns_5h: 1284, turns_7d: 99_120 } : { turns_5h: 12, turns_7d: 40 },
      }),
    // EH1c: Codex through its own app-server reports the plan's allowance; NVX Ancile's count sits beside it.
    allowanceReported: (c) =>
      view(c, {
        id: 'codex',
        name: 'Codex',
        maker: 'OpenAI',
        transport: 'native',
        version_pin: '0.167.0',
        installed_version: '0.167.0',
        install: { ...DEEPSEEK.install, package: '@openai/codex', command: ['codex', 'app-server'] },
        terms: {
          verdict: 'unclear',
          words: 'Build Codex into your own internal tools and workflows.',
          source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
          accepted: true,
        },
        sign_in: 'signed_in',
        usage: c.hard ? { turns_5h: 1284, turns_7d: 99_120 } : { turns_5h: 3, turns_7d: 9 },
        allowance: {
          windows: [
            {
              label: c.hard ? 'the longest window name Codex sends' : '5 hours',
              used_percent: 33,
              resets_at: null,
            },
            { label: 'the week', used_percent: c.hard ? 100 : 12, resets_at: null },
          ],
          at: '2026-11-09T01:00:00.000Z',
        },
      }),
    // EH1d: Codex hands every action over; its own rules and hooks are listed by count, names on hover.
    ownRulesListed: (c) =>
      view(
        c,
        {
          ...CODEX_CARD,
          guards: {
            decides: 'ancile',
            rules: c.hard
              ? Array.from({ length: 12 }, (_, i) => `${c.str.slug}-${i}.rules`)
              : ['default.rules'],
            hooks: c.hard ? [`${c.str.slug} (user)`, 'preToolUse (project)'] : ['preToolUse (user)'],
            sandbox: c.hard
              ? 'No sandbox on Windows until Codex sets one up. NVX Ancile still decides every action.'
              : 'Writes only inside the thread’s folder; network on. NVX Ancile decides each action as if unsandboxed.',
            stored_in: c.hard
              ? `${c.str.path} (Codex's own folder: its threads and settings)`
              : 'C:\\Users\\you\\.codex (Codex’s own folder: its threads and settings)',
          },
          models: [
            {
              id: 'acp/codex:gpt-5.5-codex',
              name: 'GPT-5.5 Codex',
              billing: { kind: 'plan', payer: 'openai' },
              default: true,
            },
            {
              id: 'acp/codex:gpt-5.5-mini',
              name: 'GPT-5.5 mini',
              billing: { kind: 'plan', payer: 'openai' },
              default: false,
            },
          ],
        },
        { openDetails: true },
        true,
      ),
    // EH1d: the app-server would not start, so the codex-acp bridge runs, and the line says so.
    fallbackInUse: (c) =>
      view(c, {
        ...CODEX_CARD,
        fallback: c.hard
          ? c.str.sentence
          : 'Running through the codex-acp bridge: Codex’s app server would not start. Its plan’s allowance is not shown while it does.',
      }),
    // EH1f: Copilot's runtime is fetched inside NVX Ancile: offered with its size, while it runs, after a failure,
    // and once it is stored (Remove sits in Details).
    runtimeToFetch: (c) =>
      view(c, {
        ...COPILOT,
        fallback:
          'Running over ACP until GitHub Copilot CLI’s runtime is fetched (about 188 MB). Fetch it from this card to see the plan’s premium requests.',
        runtime: { ...RUNTIME, state: 'absent' },
      }),
    runtimeFetching: (c) =>
      view(c, {
        ...COPILOT,
        fallback: 'Running over ACP until GitHub Copilot CLI’s runtime is fetched (about 188 MB).',
        runtime: { ...RUNTIME, state: 'fetching', fetched_bytes: c.hard ? 196_758_000 : 64_000_000 },
      }),
    runtimeFailed: (c) =>
      view(c, {
        ...COPILOT,
        runtime: {
          ...RUNTIME,
          state: 'failed',
          detail: c.hard
            ? c.str.paragraph.slice(0, 280)
            : 'The downloaded files did not match the maker’s published hash, so they were not used.',
        },
      }),
    runtimeStored: (c) =>
      view(
        c,
        {
          ...COPILOT,
          runtime: {
            ...RUNTIME,
            state: 'ready',
            path: c.hard ? c.str.path : 'C:/Users/you/.ancile/engines/runtimes/copilot/1.0.31-win32-x64',
          },
        },
        { openDetails: true },
        true,
      ),
    // EH1f: a server Codex still has on after NVX Ancile switched the others off, by name, with what to do.
    serversLeftOn: (c) =>
      view(
        c,
        {
          ...CODEX_CARD,
          left_on: c.hard ? [c.str.slug, `${c.str.slug}-two`, 'notes'] : ['figma', 'notes'],
          mcp_note: null,
        },
        { openDetails: true },
        true,
      ),
    // GH1d: "Use my stored key for this tool": off by default (in Details), chosen (one quiet line on the card), the
    // chosen key no longer saved, and no key that fits saved yet.
    storedKeyOff: (c) =>
      view(
        c,
        {
          ...DEEPSEEK,
          stored_key: {
            env: 'DEEPSEEK_API_KEY',
            chosen: null,
            missing: false,
            choices: [{ id: 'deepseek', name: c.hard ? c.str.model : 'DeepSeek' }],
          },
        },
        { openDetails: true },
        true,
      ),
    storedKeyChosen: (c) =>
      view(
        c,
        {
          ...DEEPSEEK,
          stored_key: {
            env: 'DEEPSEEK_API_KEY',
            chosen: { id: 'deepseek', name: c.hard ? c.str.model : 'DeepSeek' },
            missing: false,
            choices: [{ id: 'deepseek', name: c.hard ? c.str.model : 'DeepSeek' }],
          },
        },
        { openDetails: true },
        true,
      ),
    storedKeyMissing: (c) =>
      view(
        c,
        {
          ...DEEPSEEK,
          stored_key: {
            env: 'DEEPSEEK_API_KEY',
            chosen: { id: 'deepseek', name: c.hard ? c.str.model : 'DeepSeek' },
            missing: true,
            choices: [],
          },
        },
        { openDetails: true },
        true,
      ),
    storedKeyNoneSaved: (c) =>
      view(
        c,
        {
          ...DEEPSEEK,
          stored_key: { env: 'DEEPSEEK_API_KEY', chosen: null, missing: false, choices: [] },
        },
        { openDetails: true },
        true,
      ),
    // GH1f: "Use my stored keys for this tool", for an engine that uses several providers (goose): none ticked (the
    // default, in Details), one ticked, several ticked (goose's provider says which), and a ticked key no longer saved.
    storedKeysNone: (c) => view(c, { ...GOOSE, stored_keys: gooseKeys(c, []) }, { openDetails: true }, true),
    storedKeysOne: (c) =>
      view(c, { ...GOOSE, stored_keys: gooseKeys(c, ['openrouter']) }, { openDetails: true }, true),
    storedKeysSeveral: (c) =>
      view(
        c,
        { ...GOOSE, stored_keys: gooseKeys(c, ['openrouter', 'anthropic', 'google']) },
        { openDetails: true },
        true,
      ),
    storedKeysMissing: (c) =>
      view(
        c,
        { ...GOOSE, stored_keys: gooseKeys(c, ['openrouter', 'anthropic'], ['openrouter']) },
        { openDetails: true },
        true,
      ),
    // EH1d: Codex's own sign-in by code on another device: the page to open and the code to enter.
    signInCode: (c) =>
      view(
        c,
        {
          ...CODEX_CARD,
          sign_in: 'signed_out',
          state: 'signed_out',
          reason: 'Codex says it is not signed in.',
        },
        {
          signIn: {
            status: 'device_code',
            command: null,
            url: 'https://auth.openai.com/codex/device',
            code: c.hard ? 'ABCD-1234-EFGH-5678' : 'ABCD-1234',
            note: 'Open the page on any device and enter the code. Codex keeps the sign-in; NVX Ancile checks again when it finishes.',
          },
        },
      ),
  },
});
