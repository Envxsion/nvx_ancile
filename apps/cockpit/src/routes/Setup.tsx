/**
 * ------------------------------------------------------------------
 *  Title    |  First run
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Short steps from nothing to a first answer, with no file
 *           |  to edit (DESIGN.md §13.5).
 *  How      |  Steps are a real sequence, so they are numbered. "Test"
 *           |  sends one real request through Core with the key; only a
 *           |  key that works is stored (encrypted). Finishing saves the
 *           |  permission preset and memory preference, then opens a
 *           |  first thread with the composer ready.
 *  Note     |  With no key at all, the offline test model lets you try
 *           |  everything; the screen says plainly what it is.
 *           |  SU1: the first step asks how you are starting (new, from
 *           |  another computer, bring my chats), then Models, Look, Safety
 *           |  (permissions and memory), an optional first notebook, and a
 *           |  last step that holds the statistics choice (ST2 comes last).
 *           |  Every step can be skipped, and Skip setup finishes with the
 *           |  defaults. TODO(phase-5): the Controller check.
 * ------------------------------------------------------------------
 */

import { AncileMark, Button, buttonClass, Input, Select, TextArea } from '@nvx/aperture';
import type {
  ProviderId,
  ProviderInfo,
  ProviderRegion,
  ProviderTestResponse,
  SetupStatus,
} from '@nvx/contracts';
import { isPersonalAnthropicKey } from '@nvx/contracts/credentials';
import { entryById } from '@nvx/contracts/settings-registry';
import * as RadioGroup from '@radix-ui/react-radio-group';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  friendlyProblem,
  notOfferedLine,
  recogniseKey,
  regionLabel,
  safeDocsUrl,
  useProviders,
  withArticle,
} from '../credentials/providers';
import { ApiCallError, api } from '../lib/api';
import { keys as queryKeys, useSetup } from '../lib/data';
import { queryClient } from '../lib/query';
import { startCoreHint } from '../lib/runtime';
import { ChatImportPanel } from '../setup/ChatImport';
import { finishNotice } from '../setup/finishNotice';
import { FirstNotebook, MakeItYours } from '../setup/MakeItYours';
import { MoveComputer } from '../setup/MoveComputer';
import { type SettingsLevel, SettingsLevelChoice } from '../setup/SettingsLevel';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { ShareStatsCard } from '../telemetry/ShareStats';
import { Icon } from '../ui/Icon';
import { Kbd } from '../ui/primitives';

/** How often to look for Ollama again while it is missing. */
const OLLAMA_POLL_MS = 4_000;

const STEPS = ['Start', 'Models', 'Look', 'Safety', 'Notebook', 'Finish'] as const;

const STARTS = [
  { id: 'new', name: 'New here', body: 'Start fresh. This takes about a minute.' },
  { id: 'move', name: 'Moving from another computer', body: 'Bring everything over from a backup.' },
  { id: 'chats', name: 'Bring my chats', body: 'From ChatGPT, Claude or Open WebUI.' },
] as const;

const PROVIDERS: { id: ProviderId; name: string; placeholder: string }[] = [
  { id: 'anthropic', name: 'Anthropic', placeholder: 'sk-ant-…' },
  { id: 'openai', name: 'OpenAI', placeholder: 'sk-…' },
  { id: 'google', name: 'Google', placeholder: 'AIza…' },
  { id: 'openrouter', name: 'OpenRouter', placeholder: 'sk-or-…' },
];

/** A choice's name, from the registry row that holds it: first-run setup and Settings say the same words. */
const nameOf = (row: string, value: string): string => {
  const c = entryById(row)?.control;
  return (c?.kind === 'choice' ? c.options.find((o) => o.value === value)?.label : undefined) ?? value;
};

// R1: the three autonomy tiers, kept as the preset ids they run (careful = Manual). Hands-off folded into Auto.
const PRESETS = [
  {
    id: 'careful',
    name: nameOf('privacy.preset', 'careful'),
    body: 'Everything beyond reading asks or is proposed first, and an answer covers that one call.',
    example: 'Saving a file asks in every new thread.',
  },
  {
    id: 'balanced',
    name: nameOf('privacy.preset', 'balanced'),
    body: 'Reading is free. Writing in your workspace asks once per place. Deleting, sending and spending always ask.',
    example: 'Approve saving to a folder once, or allow similar steps in a thread.',
  },
  {
    id: 'auto',
    name: nameOf('privacy.preset', 'auto'),
    body: 'A reviewer decides each step. Spending, sending outside and deleting for good still ask.',
    example: 'Tests and builds run on their own; a push to GitHub still asks.',
  },
] as const;

const CAPTURE = [
  {
    id: 'auto_confident',
    name: nameOf('knowledge.memoryLearns', 'auto_confident'),
    body: 'Clear corrections are saved straight away, with Undo. Anything less certain waits for you in the inbox.',
  },
  {
    id: 'propose_all',
    name: nameOf('knowledge.memoryLearns', 'propose_all'),
    body: 'Nothing is remembered until you approve it.',
  },
  {
    id: 'off',
    name: nameOf('knowledge.memoryLearns', 'off'),
    body: 'Memory is only what you write yourself.',
  },
] as const;

type TestState =
  | { state: 'testing' }
  | { state: 'ok'; detail: string; notOffered?: string }
  | {
      state: 'failed';
      title: string;
      hint: string;
      detail?: string;
      /** Other regions to try in one click (a key made in another region). */
      tryRegions?: ProviderRegion[];
    };

export function SetupScreen() {
  const status = useSetup();
  const [step, setStep] = useState(0);
  const [keyText, setKeyText] = useState<Record<string, string>>({});
  /** The workspace a personal Anthropic key (sk-ant-usr-) bills. */
  const [workspace, setWorkspace] = useState('');
  /** The region picked for providers that have them; unset means the provider's default. */
  const [regionPick, setRegionPick] = useState<Record<string, string>>({});
  const [moreOpen, setMoreOpen] = useState(false);
  const providers = useProviders();
  const [tests, setTests] = useState<Record<string, TestState | undefined>>({});
  const [preset, setPreset] = useState<(typeof PRESETS)[number]['id']>('balanced');
  const [level, setLevel] = useState<SettingsLevel>('essentials');
  const [capture, setCapture] = useState<(typeof CAPTURE)[number]['id']>('auto_confident');
  const [about, setAbout] = useState('');
  const [finishing, setFinishing] = useState(false);
  const [start, setStart] = useState<(typeof STARTS)[number]['id']>('new');
  const navigate = useNavigate();

  // Providers already connected (a key in .env was imported, or setup was run before).
  useEffect(() => {
    const s = status.data;
    if (!s) return;
    setTests((t) => {
      const next = { ...t };
      for (const p of s.providers)
        if (p.configured && !next[p.id]) next[p.id] = { state: 'ok', detail: 'Connected' };
      return next;
    });
    // R1: a saved hands_off reads as Auto (the tier it folded into).
    if (s.preset) setPreset(s.preset === 'hands_off' ? 'auto' : s.preset);
  }, [status.data]);

  /** `quiet`: a background look (Ollama polling) that only speaks up when it succeeds. */
  const test = async (provider: ProviderId, quiet = false, regionOverride?: string) => {
    if (!quiet) setTests((t) => ({ ...t, [provider]: { state: 'testing' } }));
    const info = providers.data?.find((i) => i.id === provider);
    const region = info?.regions ? (regionOverride ?? regionPick[provider] ?? info.default_region) : null;
    try {
      const r = await api.post<ProviderTestResponse>('/setup/providers/test', {
        provider,
        ...(keyText[provider] && { key: keyText[provider] }),
        ...(provider === 'anthropic' &&
          isPersonalAnthropicKey(keyText.anthropic) &&
          workspace.trim() && { workspace_id: workspace.trim() }),
        ...(region && { region }),
      });
      setTests((t) => ({
        ...t,
        [provider]: {
          state: 'ok',
          detail: `Connected in ${r.latency_ms} ms · ${r.enabled.length} ${r.enabled.length === 1 ? 'model' : 'models'} on`,
          ...(notOfferedLine(r.not_offered) && { notOffered: notOfferedLine(r.not_offered) as string }),
        },
      }));
      setKeyText((k) => ({ ...k, [provider]: '' }));
      if (provider === 'anthropic') setWorkspace('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.models });
    } catch (error) {
      if (quiet) return;
      const e = error instanceof ApiCallError ? error.body.error : null;
      const words = e
        ? friendlyProblem(
            { title: e.title, hint: e.hint, code: e.code, ...(e.detail && { detail: e.detail }) },
            {
              name: info?.name ?? PROVIDERS.find((p) => p.id === provider)?.name ?? provider,
              regions: info?.regions ?? null,
              region,
            },
          )
        : null;
      setTests((t) => ({
        ...t,
        [provider]: {
          state: 'failed',
          title: words?.title ?? 'Core did not answer',
          hint: words?.hint ?? `NVX Ancile's Core did not answer. ${startCoreHint()} Then test again.`,
          ...(words?.detail && { detail: words.detail }),
          ...(words?.tryRegions.length && { tryRegions: words.tryRegions }),
        },
      }));
    }
  };

  const connected = Object.values(tests).some((t) => t?.state === 'ok');
  // Model providers beyond the original four: listed by Core, kept behind one disclosure so first run stays short.
  const moreProviders: ProviderInfo[] = (providers.data ?? [])
    .filter((i) => i.credential_id && !PROVIDERS.some((p) => p.id === i.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  const neighbours = [
    ...PROVIDERS.map((p) => ({ id: p.id as string, name: p.name })),
    ...moreProviders.map((i) => ({ id: i.id, name: i.name })),
  ];
  /** What a key row needs beyond its name: Core's facts, the typed value, the region, and where a pasted key may belong. */
  const rowProps = (id: ProviderId) => {
    const info = providers.data?.find((i) => i.id === id);
    const value = keyText[id] ?? '';
    const near = recogniseKey(value, id, neighbours);
    return {
      ...(info && { info }),
      state: tests[id],
      value,
      onValue: (v: string) => setKeyText((k) => ({ ...k, [id]: v })),
      onTest: (regionOverride?: string) => {
        if (regionOverride) setRegionPick((r) => ({ ...r, [id]: regionOverride }));
        void test(id, false, regionOverride);
      },
      region: regionPick[id] ?? info?.default_region ?? '',
      onRegion: (v: string) => setRegionPick((r) => ({ ...r, [id]: v })),
      ...(near && {
        suggestion: near,
        onMove: () => {
          setKeyText((k) => ({ ...k, [id]: '', [near.id]: value.trim() }));
          if (!PROVIDERS.some((p) => p.id === near.id)) setMoreOpen(true);
        },
      }),
    };
  };

  // Ollama not found: keep looking every few seconds while this step is open,
  // so installing it is noticed without another click.
  const ollamaMissing = step === 1 && tests.ollama?.state === 'failed';
  const latestTest = useRef(test);
  latestTest.current = test;
  useEffect(() => {
    if (!ollamaMissing) return;
    const timer = window.setInterval(() => void latestTest.current('ollama', true), OLLAMA_POLL_MS);
    return () => window.clearInterval(timer);
  }, [ollamaMissing]);
  const offline = status.data?.offline_model ?? false;
  const canNext = step !== 1 || connected || offline;
  const last = step === STEPS.length - 1;

  const finish = async () => {
    setFinishing(true);
    try {
      // SK1 (ST2): the same preference Settings, This computer edits, so the two always agree.
      usePrefs.getState().set('layout', { settingsLevel: level });
      await api.post<SetupStatus>('/setup/complete', {
        preset,
        memory_capture: capture,
        ...(about.trim() && { about: about.trim() }),
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.setup });
      // Skipped with no model: it does not say it is ready (setup/finishNotice.ts).
      finishNotice(connected || offline, navigate);
      // Home, not an empty thread: nothing is created until you ask something.
      await navigate({ to: '/' });
    } catch (error) {
      notify({
        level: 'error',
        title: error instanceof ApiCallError ? error.body.error.title : 'Setup could not be saved',
        body:
          error instanceof ApiCallError
            ? error.body.error.hint
            : `NVX Ancile's Core did not answer. ${startCoreHint()} Then try again.`,
      });
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div className="setup">
      <aside className="setup__rail" aria-label="Setup progress">
        <div className="setup__brand">
          <AncileMark size={26} />
          <span className="wordmark">
            NVX <span>Ancile</span>
          </span>
        </div>
        <ol className="setup__steps">
          {STEPS.map((s, i) => (
            <li
              key={s}
              data-state={i < step ? 'done' : i === step ? 'current' : 'todo'}
              aria-current={i === step ? 'step' : undefined}
            >
              <span className="setup__num" data-num>
                {i < step ? <Icon name="check" size={11} /> : i + 1}
              </span>
              {s}
            </li>
          ))}
        </ol>
        <p className="setup__privacy mute">Everything you set here stays on this machine.</p>
        {!last ? (
          <Button
            type="button"
            variant="link"
            className="setup__skip"
            disabled={finishing}
            onClick={() => void finish()}
          >
            Skip setup and use the defaults
          </Button>
        ) : null}
      </aside>

      <main className="setup__main">
        <div className="setup__card" key={step}>
          {step === 0 ? (
            <>
              <h1 className="setup__title" data-display>
                Welcome to NVX Ancile
              </h1>
              <p className="setup__lede">
                A private place to think with AI. Your conversations, sources and memory stay on this machine.
                Models are only sent what a question needs, and you can see exactly what that was for every
                answer.
              </p>
              <ul className="setup__points">
                <li>Connect the models you already pay for, or run your own.</li>
                <li>Decide once what the AI may do on its own.</li>
                <li>Add sources and get answers that cite them.</li>
              </ul>
              <RadioGroup.Root
                className="options"
                value={start}
                onValueChange={(v) => setStart(v as typeof start)}
                aria-label="How are you starting?"
              >
                {STARTS.map((o) => (
                  <RadioGroup.Item key={o.id} value={o.id} className="option" aria-label={o.name}>
                    <span className="option__name">{o.name}</span>
                    <span className="option__body">{o.body}</span>
                  </RadioGroup.Item>
                ))}
              </RadioGroup.Root>
              {start === 'chats' ? <ChatImportPanel /> : null}
              {start === 'move' ? <MoveComputer /> : null}
            </>
          ) : null}

          {step === 1 ? (
            <>
              <h1 className="setup__title" data-display>
                Connect your models
              </h1>
              <p className="setup__lede">
                Add at least one. A key is tested with one short request, then encrypted on this machine and
                only used to call that provider.
              </p>
              <div className="setup__providers">
                {PROVIDERS.map((p) => (
                  <SetupKeyRow
                    key={p.id}
                    id={p.id}
                    name={p.name}
                    placeholder={p.placeholder}
                    {...rowProps(p.id)}
                  >
                    {p.id === 'anthropic' && isPersonalAnthropicKey(keyText.anthropic) ? (
                      <div className="provider__extra">
                        <label htmlFor="workspace-anthropic" className="provider__name">
                          Workspace ID
                        </label>
                        <Input
                          id="workspace-anthropic"
                          mono
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="wrkspc_…"
                          value={workspace}
                          onChange={(e) => setWorkspace(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && workspace.trim()) void test('anthropic');
                          }}
                          aria-describedby="workspace-anthropic-hint"
                        />
                        <p id="workspace-anthropic-hint" className="provider__note">
                          A personal key bills the workspace you name. In the Claude Console, open Settings →
                          Workspaces, open the workspace and copy its ID.
                        </p>
                      </div>
                    ) : null}
                  </SetupKeyRow>
                ))}
                <div className="provider provider--detected" data-state={tests.ollama?.state}>
                  <span className="provider__name">Ollama</span>
                  <span className="mute">Models running on this computer. No key needed.</span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={tests.ollama?.state === 'testing'}
                    onClick={() => void test('ollama')}
                  >
                    {tests.ollama?.state === 'testing' ? 'Looking' : 'Find it'}
                  </Button>
                  {tests.ollama?.state === 'ok' ? (
                    <p className="provider__note" data-tone="ok">
                      <Icon name="check" size={12} /> {tests.ollama.detail}
                    </p>
                  ) : null}
                  {tests.ollama?.state === 'failed' ? (
                    <div className="provider__note provider__ollama" data-tone="fail">
                      <p role="alert">
                        <strong>{tests.ollama.title}.</strong> If Ollama isn't on this computer yet, get it,
                        open it once, and NVX Ancile finds it by itself.
                      </p>
                      <div className="provider__ollama-actions">
                        <a
                          className={buttonClass({ size: 'sm' })}
                          href="https://ollama.com/download"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Get Ollama
                          <Icon name="ext" size={11} />
                        </a>
                        <Button type="button" variant="quiet" size="sm" onClick={() => void test('ollama')}>
                          I've installed it, look again
                        </Button>
                        <span className="mute provider__looking" aria-live="polite">
                          Looking every few seconds
                        </span>
                      </div>
                      <p className="mute">
                        Nothing to install right now? The built-in test model works without anything
                        installed. It doesn't use AI, but it shows how NVX Ancile works.
                      </p>
                    </div>
                  ) : null}
                </div>
                {moreProviders.length ? (
                  <div className="setup__more">
                    <Button
                      type="button"
                      variant="link"
                      className="setup__more-toggle"
                      aria-expanded={moreOpen}
                      aria-controls="setup-more-providers"
                      onClick={() => setMoreOpen((o) => !o)}
                    >
                      <Icon name={moreOpen ? 'chevronDown' : 'chevronRight'} size={12} />
                      More providers
                    </Button>
                    {moreOpen ? (
                      <div
                        id="setup-more-providers"
                        className="setup__providers"
                        role="group"
                        aria-label="More providers"
                      >
                        {moreProviders.map((info) => (
                          <SetupKeyRow
                            key={info.id}
                            id={info.id as ProviderId}
                            name={info.name}
                            placeholder="Paste the key"
                            showHint
                            {...rowProps(info.id as ProviderId)}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {!connected && offline ? (
                <p className="setup__offline">
                  <Icon name="model" size={14} />
                  No key yet? Continue with the built-in test model. It doesn't use AI and needs nothing
                  installed, but it streams, calls tools and asks for permission like a real one, so you can
                  try everything. Add a key later in Settings → Models.
                </p>
              ) : null}
            </>
          ) : null}

          {step === 2 ? (
            <>
              <h1 className="setup__title" data-display>
                Make it yours
              </h1>
              <p className="setup__lede">Pick how it looks. You will see it change as you choose.</p>
              <MakeItYours />
            </>
          ) : null}

          {step === 3 ? (
            <>
              <h1 className="setup__title" data-display>
                What may the AI do without asking?
              </h1>
              <p className="setup__lede">
                You can change this at any time, and every permission you grant is listed in Settings →
                Privacy and permissions with a revoke button.
              </p>
              <RadioGroup.Root
                className="options"
                value={preset}
                onValueChange={(v) => setPreset(v as typeof preset)}
                aria-label="Permission preset"
              >
                {PRESETS.map((p) => (
                  <RadioGroup.Item key={p.id} value={p.id} className="option" aria-label={p.name}>
                    <span className="option__name">
                      {p.name}
                      {p.id === 'balanced' ? <span className="option__rec">Recommended</span> : null}
                    </span>
                    <span className="option__body">{p.body}</span>
                    <span className="option__example mute">{p.example}</span>
                  </RadioGroup.Item>
                ))}
              </RadioGroup.Root>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <h2 className="setup__title setup__title--sub" data-display>
                How should it learn from you?
              </h2>
              <p className="setup__lede">
                Memory is a set of plain files, versioned with git. You can read, edit or roll back any of it.
              </p>
              <RadioGroup.Root
                className="options"
                value={capture}
                onValueChange={(v) => setCapture(v as typeof capture)}
                aria-label="Memory capture"
              >
                {CAPTURE.map((c) => (
                  <RadioGroup.Item key={c.id} value={c.id} className="option" aria-label={c.name}>
                    <span className="option__name">{c.name}</span>
                    <span className="option__body">{c.body}</span>
                  </RadioGroup.Item>
                ))}
              </RadioGroup.Root>
              <label className="field">
                <span>Anything it should know from the start? (optional)</span>
                <TextArea
                  rows={3}
                  value={about}
                  onChange={(e) => setAbout(e.target.value)}
                  placeholder="I write in British English. I'm an energy analyst; keep answers short and end with a recommendation."
                />
              </label>
            </>
          ) : null}

          {step === 4 ? (
            <>
              <h1 className="setup__title" data-display>
                Your first notebook
              </h1>
              <p className="setup__lede">
                A notebook holds sources and the threads about them. Drag in a few files to ask questions of
                them, or skip and do this later.
              </p>
              <FirstNotebook />
            </>
          ) : null}

          {step === 5 ? (
            <>
              <h1 className="setup__title" data-display>
                Five keys worth knowing
              </h1>
              <ul className="setup__keys">
                <li>
                  <Kbd keys="mod+k" /> Find anything, run any command
                </li>
                <li>
                  <Kbd keys="m" /> Change model, mid-thread
                </li>
                <li>
                  <Kbd keys="i" /> Write a message
                </li>
                <li>
                  <Kbd keys="w" /> See why the AI said what it said
                </li>
                <li>
                  <Kbd keys="?" /> Every other shortcut
                </li>
              </ul>
              <SettingsLevelChoice value={level} onChange={setLevel} />
              <ShareStatsCard place="setup" />
            </>
          ) : null}
        </div>

        <div className="setup__nav">
          {step > 0 ? (
            <Button type="button" onClick={() => setStep((s) => s - 1)}>
              Back
            </Button>
          ) : (
            <span />
          )}
          {!last && step > 0 ? (
            <Button type="button" variant="quiet" onClick={() => setStep((s) => s + 1)}>
              Skip this step
            </Button>
          ) : null}
          <Button
            type="button"
            variant="primary"
            disabled={!canNext || finishing}
            title={canNext ? undefined : 'Connect at least one model first'}
            onClick={() => {
              if (last) void finish();
              else setStep((s) => s + 1);
            }}
          >
            {last ? (finishing ? 'Opening' : 'Open NVX Ancile') : step === 0 ? 'Get started' : 'Continue'}
          </Button>
        </div>
      </main>
    </div>
  );
}

interface SetupKeyRowProps {
  id: ProviderId;
  name: string;
  placeholder: string;
  info?: ProviderInfo;
  state: TestState | undefined;
  value: string;
  onValue: (v: string) => void;
  onTest: (regionOverride?: string) => void;
  region: string;
  onRegion: (v: string) => void;
  suggestion?: { id: string; name: string };
  onMove?: () => void;
  /** Show how this provider's keys look, and where to make one. */
  showHint?: boolean;
  children?: ReactNode;
}

/** One provider on the first-run list: key, test, region, and what went wrong in words. */
function SetupKeyRow({
  id,
  name,
  placeholder,
  info,
  state: t,
  value,
  onValue,
  onTest,
  region,
  onRegion,
  suggestion,
  onMove,
  showHint = false,
  children,
}: SetupKeyRowProps) {
  const docs = safeDocsUrl(info?.docs_url);
  const regions = info?.regions ?? null;
  return (
    <div className="provider" data-state={t?.state}>
      <label htmlFor={`key-${id}`} className="provider__name">
        {name}
        <span className="sr-only"> API key</span>
      </label>
      <Input
        id={`key-${id}`}
        mono
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={t?.state === 'ok' ? 'Connected. Paste a new key to replace it.' : placeholder}
        value={value}
        onChange={(e) => onValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value) onTest();
        }}
        aria-describedby={showHint && info?.key_hint ? `hint-${id}` : undefined}
      />
      <Button
        type="button"
        size="sm"
        disabled={!value || t?.state === 'testing'}
        onClick={() => onTest()}
        aria-label={`Test ${name} key`}
      >
        {t?.state === 'testing' ? 'Testing' : 'Test'}
      </Button>
      {showHint && (info?.key_hint || docs) ? (
        <p id={`hint-${id}`} className="provider__note provider__hint">
          {info?.key_hint && info.needs_key ? `Your key ${info.key_hint}.` : null}
          {docs ? (
            <a className="credential__get" href={docs} target="_blank" rel="noreferrer">
              Get a key
              <Icon name="ext" size={10} />
            </a>
          ) : null}
        </p>
      ) : null}
      {regions ? (
        <div className="provider__extra">
          <label htmlFor={`region-${id}`} className="provider__name">
            Region
          </label>
          <Select
            id={`region-${id}`}
            value={region}
            onChange={(e) => onRegion(e.target.value)}
            aria-describedby={`region-hint-${id}`}
          >
            {regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
          <p id={`region-hint-${id}`} className="provider__note">
            A {name} key only works in the region it was made in.
          </p>
        </div>
      ) : null}
      {suggestion && onMove ? (
        <p className="provider__note" role="status">
          This looks like {withArticle(suggestion.name)} key.{' '}
          <Button type="button" variant="link" onClick={onMove}>
            Move it there
          </Button>
        </p>
      ) : null}
      {t?.state === 'ok' ? (
        <p className="provider__note" data-tone="ok">
          <Icon name="check" size={12} /> {t.detail}
        </p>
      ) : null}
      {t?.state === 'ok' && t.notOffered ? <p className="provider__note">{t.notOffered}</p> : null}
      {children}
      {t?.state === 'failed' ? (
        <div className="provider__note" data-tone="fail" role="alert">
          <p>
            <strong>{t.title}.</strong> {t.hint}
          </p>
          {t.detail ? (
            <p className="credential__said">
              {name} said: <q>{t.detail}</q>
            </p>
          ) : null}
          {t.tryRegions?.length ? (
            <div className="provider__ollama-actions">
              {t.tryRegions.map((r) => (
                <Button key={r.id} type="button" size="sm" onClick={() => onTest(r.id)}>
                  Try {regionLabel(info, r.id)}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
