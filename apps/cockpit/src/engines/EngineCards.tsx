/**
 * ------------------------------------------------------------------
 *  Title    |  Engines (Settings › Models)
 *  Ref      |  docs/engines.md (Engines over ACP) · spec EH1a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One card per engine NVX Ancile can drive over the Agent
 *           |  Client Protocol (DeepSeek Harness first): whether it is
 *           |  installed, its version and the one NVX Ancile has
 *           |  tested, whether it is signed in as the engine reports,
 *           |  what its maker's terms say, and the one action that
 *           |  moves it along.
 *  How      |  EngineCardView is a pure view of one EngineCard (the
 *           |  gallery draws it in each state). EnginesGroup reads
 *           |  /engines/cards. The primary action follows the state:
 *           |  Install, Sign in, or (against terms) a warning that
 *           |  quotes the maker and asks twice before Use anyway.
 *           |  EH1b: a verdict with conditions says its condition in
 *           |  one line; Sign in opens the engine's own sign-in in a
 *           |  tab of the terminal and the card says so until it ends;
 *           |  an engine installed by its maker links to the maker's
 *           |  page instead of Install; once used, one line counts its
 *           |  turns (NVX Ancile's own count, said on hover); the
 *           |  maker's words, page and the day they were read sit in
 *           |  Details for every verdict.
 *  Note     |  Quiet by default (QU1): the lede says once that the
 *           |  engine keeps its sign-in and NVX Ancile decides what it
 *           |  asks to do; the capability record sits behind Details.
 *           |  NVX Ancile never reads, stores or forwards a login.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Select } from '@nvx/aperture';
import type { CredentialId, EngineCard, EngineSignInResult } from '@nvx/contracts';
import { useContext, useId, useState } from 'react';
import { CopyButton, LoadFailed } from '../ops/common';
import { Block, matches, SearchContext } from '../routes/settings/rows';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/primitives';
import {
  acceptEngineTerms,
  checkEngine,
  chooseEngineKey,
  chooseEngineKeys,
  fetchEngineRuntime,
  installEngine,
  removeEngineRuntime,
  showSignInTab,
  signInToEngine,
  useEngineCards,
} from './cards';
import { StoredKeysLine, StoredKeysPicker } from './StoredKeys';
import '../styles/engine-cards.css';

const KEYWORDS = 'engines deepseek harness agent client protocol acp install sign in terms use anyway';

export const ENGINES_LEDE =
  'NVX Ancile starts the maker’s own program and decides what it asks to read, write or run. Each engine keeps its own sign-in.';

/** The short word on the card for where the engine stands. */
export const STATE_WORDS: Record<EngineCard['state'], string> = {
  ready: 'Ready',
  not_installed: 'Not installed',
  needs_node: 'Needs newer Node',
  wrong_version: 'Different version',
  not_pinned: 'No pinned version yet',
  against_terms: 'Against its terms',
  needs_confirmation: 'Terms unclear',
  signed_out: 'Signed out',
  paused: 'Paused',
};

const SIGN_IN_WORDS: Record<EngineCard['sign_in'], string | null> = {
  signed_in: 'Signed in',
  signed_out: 'Signed out',
  unknown: null,
  not_needed: 'No sign-in needed',
};

const PERMISSION_WORDS: Record<EngineCard['capabilities']['permissions'], string> = {
  ancile_gate: 'NVX Ancile decides every request',
  ancile_gate_and_engine: 'NVX Ancile decides every request; the engine asks first by its own rules',
};

const yes = (v: boolean, on: string, off: string) => (v ? on : off);

/** EH1d (SC9): who decides an engine's actions, in one plain line. */
const DECIDES_WORDS: Record<NonNullable<EngineCard['guards']>['decides'], string> = {
  ancile: 'NVX Ancile decides every action it asks about',
  engine_first: 'Its own rules answer first; NVX Ancile checks what they let through',
};

/** EH1d: its own rules and hooks, as counts, with the names on hover. Null when it reported none. */
export function ownRulesWords(card: EngineCard): { line: string; names: string } | null {
  const g = card.guards;
  if (!g || (!g.rules.length && !g.hooks.length)) return null;
  const parts = [
    g.rules.length ? `${g.rules.length} allow rule file${g.rules.length === 1 ? '' : 's'}` : null,
    g.hooks.length ? `${g.hooks.length} hook${g.hooks.length === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  return { line: parts.join(' and '), names: [...g.rules, ...g.hooks].join(', ') };
}

const mb = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`;

/**
 * GH1d: what the card says about "Use my stored key for this tool". Null when the engine takes no key from NVX Ancile.
 * `line` is the one quiet line on the card, and only while a key is chosen; `note` sits under the choice.
 */
export function storedKeyWords(
  card: EngineCard,
): { line: string | null; note: string; missing: boolean } | null {
  const k = card.stored_key;
  if (!k) return null;
  const line = k.chosen
    ? k.missing
      ? `Your stored ${k.chosen.name} key is no longer saved, so ${card.name} gets no key.`
      : `Using your stored ${k.chosen.name} key.`
    : null;
  const note = k.choices.length
    ? `Hands ${card.name} that one key, as ${k.env}, and nothing else. Off unless you choose one.`
    : `No key that ${card.name} can use is saved yet. Add one in Settings, Models, Accounts and keys, then choose it here.`;
  return { line, note, missing: k.missing };
}

/**
 * Where a maker allows a key and not its own login (Gemini CLI), the choice is the way out of the terms warning, so it
 * sits under that warning; Details then does not repeat it.
 */
const keyUnderWarning = (card: EngineCard) =>
  !!card.stored_key &&
  (card.state === 'against_terms' || card.state === 'needs_confirmation') &&
  card.terms.verdict === 'against';

/** The choice itself: Off, or one of the saved keys this engine can use. A value is never on the card. */
export function StoredKeyPicker({
  card,
  onChoose,
}: {
  card: EngineCard;
  onChoose?: ((key: CredentialId | null) => void) | undefined;
}) {
  const k = card.stored_key;
  const words = storedKeyWords(card);
  if (!k || !words) return null;
  return (
    <div className="eng-card__key">
      <Select
        size="sm"
        aria-label={`Use my stored key for ${card.name}`}
        value={k.chosen?.id ?? ''}
        disabled={!onChoose || (!k.choices.length && !k.chosen)}
        onChange={(e) => onChoose?.(e.target.value === '' ? null : (e.target.value as CredentialId))}
      >
        <option value="">Off</option>
        {k.choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        {k.chosen && k.missing ? (
          <option value={k.chosen.id} disabled>
            {k.chosen.name} (no longer saved)
          </option>
        ) : null}
      </Select>
      <p className="mute">{words.note}</p>
    </div>
  );
}

/**
 * EH1f: the runtime an engine's SDK needs, fetched inside NVX Ancile: the button's label, the progress line and the
 * Details row. The size is always known before anything downloads. Null when the engine has no runtime to fetch.
 */
export function runtimeWords(card: EngineCard): {
  button: string;
  progress: string;
  stored: string;
  failed: string | null;
} | null {
  const r = card.runtime;
  if (!r || r.state === 'unsupported') return null;
  const size = r.size_bytes != null ? mb(r.size_bytes) : null;
  return {
    button: r.state === 'failed' ? 'Fetch again' : size ? `Fetch runtime (${size})` : 'Fetch runtime',
    progress:
      r.fetched_bytes != null && size
        ? `Fetching the runtime, ${mb(r.fetched_bytes)} of ${size}`
        : 'Fetching the runtime',
    stored: [r.path, size].filter(Boolean).join(', '),
    failed: r.state === 'failed' ? (r.detail ?? 'The runtime did not download.') : null,
  };
}

/** EH1d (MD3): a model the engine lists, as the card says it: billed to the plan, never as money. */
export function engineModelWords(card: EngineCard, m: NonNullable<EngineCard['models']>[number]): string {
  const who = m.billing.kind === 'plan' ? `your ${card.maker} plan` : `your ${card.maker} key`;
  return `${m.name}: billed to ${who}${m.multiplier != null ? `, ×${m.multiplier} premium requests a call` : ''}`;
}

const VERDICT_WORDS: Record<EngineCard['terms']['verdict'], string> = {
  allowed: 'Allowed by its maker',
  conditions: 'Allowed with conditions',
  unclear: 'Unclear',
  against: 'Against its maker’s terms',
};

/** "25 Oct 2026" for "2026-10-25"; the input as it is when it is not a day. */
export function dayWords(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** The maker's own words, their page and the day they were read. */
function MakerWords({ card }: { card: EngineCard }) {
  const checked = dayWords(card.terms.checked_on);
  return (
    <>
      {card.terms.words ? (
        <blockquote className="eng-card__quote">
          {card.terms.words}
          {card.terms.source_url ? (
            <cite>
              <a href={card.terms.source_url} target="_blank" rel="noreferrer">
                {card.maker}’s page
              </a>
              {checked ? `, read ${checked}` : null}
            </cite>
          ) : null}
        </blockquote>
      ) : (
        <p className="mute">
          {card.maker} says nothing we found about other apps.
          {card.terms.source_url ? (
            <>
              {' '}
              <a href={card.terms.source_url} target="_blank" rel="noreferrer">
                {card.maker}’s terms
              </a>
              {checked ? `, read ${checked}.` : '.'}
            </>
          ) : null}
        </p>
      )}
      {card.terms.note ? <p className="mute">{card.terms.note}</p> : null}
    </>
  );
}

/** The engine's details, behind one disclosure: what it can do and who decides. */
export function EngineDetails({
  card,
  open,
  onRemoveRuntime,
  onChooseKey,
  onChooseKeys,
}: {
  card: EngineCard;
  open?: boolean;
  onRemoveRuntime?: () => void;
  onChooseKey?: (key: CredentialId | null) => void;
  onChooseKeys?: (keys: CredentialId[]) => void;
}) {
  const c = card.capabilities;
  const rules = ownRulesWords(card);
  const runtime = runtimeWords(card);
  return (
    <details className="eng-card__details" open={open}>
      <summary>Details</summary>
      <div className="eng-card__said">
        <p className="eng-card__verdict">{VERDICT_WORDS[card.terms.verdict]}</p>
        <MakerWords card={card} />
      </div>
      <dl>
        <dt>Permissions</dt>
        <dd>{card.guards ? DECIDES_WORDS[card.guards.decides] : PERMISSION_WORDS[c.permissions]}</dd>
        {rules ? (
          <>
            <dt>Its own rules</dt>
            <dd title={rules.names}>{rules.line}. NVX Ancile still checks what they let through.</dd>
          </>
        ) : null}
        {card.guards?.sandbox ? (
          <>
            <dt>Its sandbox</dt>
            <dd>{card.guards.sandbox}</dd>
          </>
        ) : null}
        {card.guards?.stored_in ? (
          <>
            <dt>Stored in</dt>
            <dd data-num>{card.guards.stored_in}</dd>
          </>
        ) : null}
        {runtime && card.runtime?.state === 'ready' ? (
          <>
            <dt>Its runtime</dt>
            <dd>
              <span data-num>{runtime.stored}</span>
              {onRemoveRuntime ? (
                <>
                  {' '}
                  <Button type="button" variant="quiet" size="sm" onClick={onRemoveRuntime}>
                    Remove
                  </Button>
                </>
              ) : null}
            </dd>
          </>
        ) : null}
        {card.stored_key && !keyUnderWarning(card) ? (
          <>
            <dt>Stored key</dt>
            <dd>
              <StoredKeyPicker card={card} onChoose={onChooseKey} />
            </dd>
          </>
        ) : null}
        {card.stored_keys ? (
          <>
            <dt>Stored keys</dt>
            <dd>
              <StoredKeysPicker card={card} onChoose={onChooseKeys} />
            </dd>
          </>
        ) : null}
        {card.left_on?.length ? (
          <>
            <dt>Left on</dt>
            <dd>
              <span data-num>{card.left_on.join(', ')}</span>. Turn{' '}
              {card.left_on.length === 1 ? 'it' : 'them'} off in {card.name}’s settings. NVX Ancile stops a
              turn that calls {card.left_on.length === 1 ? 'it' : 'them'}.
            </dd>
          </>
        ) : null}
        {card.mcp_note ? (
          <>
            <dt>MCP servers</dt>
            <dd>{card.mcp_note}</dd>
          </>
        ) : null}
        {card.models?.length ? (
          <>
            <dt>Its models</dt>
            <dd title={card.models.map((m) => engineModelWords(card, m)).join('\n')}>
              {card.models.length} listed by {card.name}, each billed to the plan it is signed in with
            </dd>
          </>
        ) : null}
        <dt>Files and commands</dt>
        <dd>
          {yes(
            c.files_via_ancile && c.terminal_via_ancile,
            'Done by NVX Ancile, one request at a time',
            'Partly by the engine itself',
          )}
        </dd>
        <dt>Images</dt>
        <dd>{yes(c.images, 'It can read them', 'Not sent to it')}</dd>
        <dt>Usage</dt>
        <dd>
          {yes(
            c.reports_usage,
            'The engine reports it',
            'Not reported, so NVX Ancile estimates and marks it',
          )}
        </dd>
        <dt>Your messages</dt>
        <dd>{yes(c.data_leaves_machine, 'Leave this computer', 'Stay on this computer')}</dd>
        {card.requires_node ? (
          <>
            <dt>Runs on</dt>
            <dd data-num>Node {card.requires_node}</dd>
          </>
        ) : null}
        <dt>Starts with</dt>
        <dd data-num>{card.install.command.join(' ')}</dd>
        {card.version_pin ? (
          <>
            <dt>Pinned version</dt>
            <dd data-num>
              {card.version_pin}
              {card.install.integrity_checked ? ', with the hash npm publishes' : ''}
            </dd>
          </>
        ) : null}
      </dl>
    </details>
  );
}

/** The ban-risk warning: the maker's own words, and two steps before the engine is switched on. */
function TermsBlock({
  card,
  onAccept,
  onChooseKey,
}: {
  card: EngineCard;
  onAccept: () => void;
  onChooseKey?: ((key: CredentialId | null) => void) | undefined;
}) {
  const [asking, setAsking] = useState(false);
  const id = useId();
  const against = card.terms.verdict === 'against';
  return (
    <div className="eng-card__terms" data-verdict={card.terms.verdict}>
      <p id={id}>
        <Icon name="warn" size={13} />
        <span>
          {against
            ? `${card.maker}’s terms do not allow other apps to use ${card.name}. Using it here can get your ${card.maker} account suspended.`
            : `${card.maker}’s terms for ${card.name} are unclear. Read what it says, then confirm once.`}
        </span>
      </p>
      <MakerWords card={card} />
      {asking ? (
        <div className="eng-card__confirm" role="group" aria-labelledby={id}>
          <Button type="button" variant="danger" size="sm" onClick={onAccept}>
            {against ? `Use ${card.name} anyway` : `Confirm and use ${card.name}`}
          </Button>
          <Button type="button" size="sm" onClick={() => setAsking(false)}>
            {against ? 'Keep it off' : 'Not now'}
          </Button>
        </div>
      ) : (
        <Button type="button" size="sm" onClick={() => setAsking(true)}>
          {against ? 'Use anyway' : 'Read and confirm'}
        </Button>
      )}
      {/* GH1d: a maker that allows a key and not its own login (Gemini CLI): the key is the way out of this warning. */}
      {keyUnderWarning(card) ? <StoredKeyPicker card={card} onChoose={onChooseKey} /> : null}
    </div>
  );
}

export interface EngineCardActions {
  onInstall: () => void;
  onSignIn: () => void;
  onCheck: () => void;
  onAccept: () => void;
  /** EH1b: bring up the terminal on the sign-in's tab. */
  onShowTerminal?: () => void;
  /** EH1f: fetch the engine's runtime into NVX Ancile's data folder, or remove it again. */
  onFetchRuntime?: () => void;
  onRemoveRuntime?: () => void;
  /** GH1d: choose one of the saved keys for this engine, or null for none. */
  onChooseKey?: (key: CredentialId | null) => void;
  /** GH1f: the saved keys ticked for an engine that uses several providers, in the order ticked; none: off. */
  onChooseKeys?: (keys: CredentialId[]) => void;
}

/** One engine, in whatever state it is in. Pure: the gallery draws it from fixtures. */
export function EngineCardView({
  card,
  actions,
  busy,
  signIn,
  openDetails,
}: {
  card: EngineCard;
  actions: EngineCardActions;
  /** What is under way: installing or signing in. */
  busy?: 'install' | 'sign-in' | null;
  /** What the last sign-in said, when it wants a terminal. */
  signIn?: EngineSignInResult | null;
  /** EH1d: start with Details open (the gallery draws what is inside). */
  openDetails?: boolean;
}) {
  const titleId = useId();
  const signed = SIGN_IN_WORDS[card.sign_in];
  const runtime = runtimeWords(card);
  // EH1d: while a fallback runs (the codex-acp bridge, Copilot over ACP) the line says so.
  const line = card.reason
    ? card.reason
    : card.fallback
      ? card.fallback
      : [
          card.installed_version ? `Version ${card.installed_version}` : null,
          card.version_pin && card.installed_version === card.version_pin
            ? 'the one NVX Ancile tested'
            : null,
          signed,
        ]
          .filter(Boolean)
          .join(' · ');
  return (
    <section className="eng-card m-raised" aria-labelledby={titleId} data-state={card.state}>
      <header className="eng-card__head">
        <span className="eng-card__glyph" aria-hidden="true">
          <Icon name="command" size={16} />
        </span>
        <div className="eng-card__words">
          <h3 id={titleId} className="eng-card__title">
            {card.name}
            <span className="eng-card__maker mute"> by {card.maker}</span>
          </h3>
          <p className="eng-card__line">{line}</p>
        </div>
        <span className="eng-card__state" data-state={card.state}>
          {STATE_WORDS[card.state]}
        </span>
      </header>

      {card.state === 'against_terms' || card.state === 'needs_confirmation' ? (
        <TermsBlock card={card} onAccept={actions.onAccept} onChooseKey={actions.onChooseKey} />
      ) : card.terms.verdict === 'conditions' && card.terms.condition ? (
        <p className="eng-card__cond">
          <Icon name="info" size={13} />
          <span>{card.terms.condition}</span>
        </p>
      ) : null}

      <EngineUseLine card={card} />
      {storedKeyWords(card)?.line ? (
        <p className="eng-card__cond" data-text="meta" data-missing={card.stored_key?.missing || undefined}>
          <Icon name={card.stored_key?.missing ? 'warn' : 'info'} size={13} />
          <span>{storedKeyWords(card)?.line}</span>
        </p>
      ) : null}
      <StoredKeysLine card={card} />
      {/* TODO(phase-5): FB1a: the card's one line for how it is paid for (FB1a's payment-source component) goes here. */}

      <div className="eng-card__action">
        {card.signing_in ? (
          <div className="eng-card__signing" role="status">
            <span className="eng-spin" aria-hidden="true" />
            <span>Signing in, in the terminal</span>
            <Button type="button" variant="quiet" size="sm" onClick={actions.onShowTerminal}>
              Show the terminal
            </Button>
          </div>
        ) : null}

        {(card.state === 'not_installed' || card.state === 'wrong_version') &&
        card.install.method !== 'npm' ? (
          <>
            <a
              className={buttonClass({ variant: 'primary', size: 'sm' })}
              href={card.install.docs_url}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="ext" size={13} />
              How {card.maker} installs it
            </a>
            <Button type="button" variant="quiet" size="sm" onClick={actions.onCheck}>
              Check again
            </Button>
          </>
        ) : null}

        {(card.state === 'not_installed' || card.state === 'wrong_version') &&
        card.install.method === 'npm' ? (
          card.version_pin ? (
            <>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={actions.onInstall}
                disabled={busy === 'install'}
                data-busy={busy === 'install' || undefined}
              >
                {busy === 'install' ? (
                  <span className="eng-spin" aria-hidden="true" />
                ) : (
                  <Icon name="download" size={13} />
                )}
                {busy === 'install' ? `Installing ${card.name}` : `Install ${card.version_pin}`}
              </Button>
              <Button type="button" variant="quiet" size="sm" onClick={actions.onCheck}>
                Check again
              </Button>
            </>
          ) : null
        ) : null}

        {runtime && card.installed && card.runtime?.state === 'fetching' ? (
          <div className="eng-card__signing" role="status">
            <span className="eng-spin" aria-hidden="true" />
            <span>{runtime.progress}</span>
          </div>
        ) : null}

        {runtime &&
        card.installed &&
        (card.runtime?.state === 'absent' || card.runtime?.state === 'failed') &&
        actions.onFetchRuntime ? (
          <>
            {runtime.failed ? (
              <p className="mute" aria-live="polite">
                {runtime.failed}
              </p>
            ) : null}
            <Button type="button" variant="quiet" size="sm" onClick={actions.onFetchRuntime}>
              <Icon name="download" size={13} />
              {runtime.button}
            </Button>
          </>
        ) : null}

        {card.state === 'signed_out' && !card.signing_in ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={actions.onSignIn}
            disabled={busy === 'sign-in'}
            data-busy={busy === 'sign-in' || undefined}
          >
            {busy === 'sign-in' ? (
              <span className="eng-spin" aria-hidden="true" />
            ) : (
              <Icon name="ext" size={13} />
            )}
            {busy === 'sign-in' ? `Waiting for ${card.name}` : `Sign in to ${card.name}`}
          </Button>
        ) : null}

        {card.state === 'needs_node' ? (
          <Button type="button" size="sm" onClick={actions.onCheck}>
            <Icon name="regenerate" size={13} />
            Check again
          </Button>
        ) : null}

        {card.state === 'paused' ? (
          <Button type="button" size="sm" onClick={actions.onCheck}>
            <Icon name="regenerate" size={13} />
            Check again
          </Button>
        ) : null}

        {card.state === 'ready' && !card.signing_in ? (
          <>
            {card.sign_in === 'unknown' || card.sign_in === 'signed_in' ? (
              <Button type="button" variant="quiet" size="sm" onClick={actions.onSignIn}>
                {card.sign_in === 'signed_in' ? 'Sign in again' : 'Sign in'}
              </Button>
            ) : null}
            <Button type="button" variant="quiet" size="sm" onClick={actions.onCheck}>
              Check again
            </Button>
          </>
        ) : null}

        {(signIn?.status === 'browser' || signIn?.status === 'device_code') && signIn.url ? (
          <div className="eng-card__terminal">
            <p className="mute" aria-live="polite">
              {signIn.note}
            </p>
            {signIn.code ? (
              <>
                <code data-num>{signIn.code}</code>
                <CopyButton text={signIn.code} label="Copy the code" small />
              </>
            ) : null}
            <a
              className={buttonClass({ variant: 'quiet', size: 'sm' })}
              href={signIn.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open the sign-in page
            </a>
          </div>
        ) : signIn?.status === 'terminal' && signIn.command ? (
          <div className="eng-card__terminal">
            <p className="mute">{signIn.note}</p>
            <code data-num>{signIn.command}</code>
            <CopyButton text={signIn.command} label="Copy the command" small />
          </div>
        ) : signIn && signIn.status !== 'in_terminal' ? (
          <p className="mute" aria-live="polite">
            {signIn.note}
          </p>
        ) : !card.signing_in && card.last_sign_in && card.last_sign_in.state !== 'done' ? (
          <p className="mute" aria-live="polite">
            {card.last_sign_in.state === 'closed'
              ? 'The sign-in was closed before it finished.'
              : `The sign-in ended with an error${card.last_sign_in.exit_code !== null ? ` (exit ${card.last_sign_in.exit_code})` : ''}.`}
          </p>
        ) : null}
      </div>

      <EngineDetails
        card={card}
        open={openDetails}
        onRemoveRuntime={actions.onRemoveRuntime}
        onChooseKey={actions.onChooseKey}
        onChooseKeys={actions.onChooseKeys}
      />
    </section>
  );
}

/**
 * One line, once the engine has been used: how many turns it answered through NVX Ancile, and its plan's allowance
 * where the engine itself reports one. The count is NVX Ancile's own, never the maker's, and the hover says so.
 */
export function EngineUseLine({ card }: { card: EngineCard }) {
  const u = card.usage;
  const a = card.allowance;
  if (!a?.windows.length && !(u && u.turns_7d > 0)) return null;
  const counted = u && u.turns_7d > 0;
  return (
    <p className="eng-card__use" data-text="meta">
      {a?.windows.length ? (
        <span title={`${card.name} reported this itself.`}>
          {a.windows.map((w) => `${Math.round(w.used_percent)}% of ${w.label} used`).join(' · ')}
        </span>
      ) : null}
      {a?.windows.length && counted ? ' · ' : null}
      {counted ? (
        <span
          title={
            a?.windows.length
              ? 'NVX Ancile’s own count of the turns it sent.'
              : `NVX Ancile’s own count of the turns it sent. ${card.maker} does not report its plan’s allowance.`
          }
        >
          {u.turns_5h === 1 ? '1 turn' : `${u.turns_5h} turns`} in 5 hours, {u.turns_7d} this week through NVX
          Ancile
        </span>
      ) : null}
    </p>
  );
}

export function EnginesGroup() {
  const q = useContext(SearchContext);
  const [busy, setBusy] = useState<Record<string, 'install' | 'sign-in' | null>>({});
  const [said, setSaid] = useState<Record<string, EngineSignInResult | null>>({});
  const cards = useEngineCards();
  const set = (id: string, v: 'install' | 'sign-in' | null) => setBusy((b) => ({ ...b, [id]: v }));

  if (!matches(q, 'Engines', KEYWORDS, ...(cards.data ?? []).map((c) => c.name))) return null;

  return (
    <Block title="Engines" lede={ENGINES_LEDE}>
      <div className="setting" data-stack>
        {cards.isPending ? (
          <Skeleton lines={3} label="Checking engines" />
        ) : !cards.data ? (
          <LoadFailed error={cards.error} what="the engines" onRetry={() => void cards.refetch()} />
        ) : (
          <div className="eng-cards">
            {cards.data.map((card) => (
              <EngineCardView
                key={card.id}
                card={card}
                busy={busy[card.id] ?? null}
                signIn={said[card.id] ?? null}
                actions={{
                  onInstall: () => {
                    set(card.id, 'install');
                    void installEngine(card.id).finally(() => set(card.id, null));
                  },
                  onSignIn: () => {
                    set(card.id, 'sign-in');
                    void signInToEngine(card.id)
                      .then((r) => setSaid((s) => ({ ...s, [card.id]: r })))
                      .finally(() => set(card.id, null));
                  },
                  onCheck: () => void checkEngine(card.id),
                  onFetchRuntime: () => void fetchEngineRuntime(card.id),
                  onRemoveRuntime: () => void removeEngineRuntime(card.id),
                  onChooseKey: (key) => void chooseEngineKey(card.id, key),
                  onChooseKeys: (keys) => void chooseEngineKeys(card.id, keys),
                  onAccept: () => void acceptEngineTerms(card.id),
                  onShowTerminal: () => showSignInTab(card.signing_in?.terminal_id ?? null),
                }}
              />
            ))}
          </div>
        )}
      </div>
    </Block>
  );
}
