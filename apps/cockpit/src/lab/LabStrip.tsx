/**
 * ------------------------------------------------------------------
 *  Title    |  The lab composer's strip
 *  Ref      |  LB46 · contracts/lab46.contract.ts · docs/lab.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the lab adds to a coding thread's composer: the
 *           |  Plan and Build switch, the question a `!` command
 *           |  asks before it runs, the output of commands waiting to
 *           |  go with the next message, the command files `/` finds,
 *           |  and the two dialogs for a command file (its expanded
 *           |  prompt, and trusting a repository's files).
 *  How      |  Plain props in, callbacks out: no request is made
 *           |  here (labComposer.tsx does that), so every state is
 *           |  drawn from fixtures in the story. Quiet by default: the
 *           |  strip renders nothing on a thread that is not a coding
 *           |  thread, and a row only while it has something to say.
 *  Note     |  A repository's command text is shown inside the prompt
 *           |  as data. Violet is not used: nothing here is the primary
 *           |  action of the composer.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Segmented } from '@nvx/aperture';
import type { LabCommand, LabCommandExpansion, LabCommandTrust, LabMode, LabModeState } from '@nvx/contracts';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';

export interface BangAsk {
  command: string;
  tier: 'gated' | 'critical';
  why: string;
}

export interface BangOutput {
  /** Counts up as outputs are kept, so a row keeps its place when another is removed. */
  id: number;
  command: string;
  output: string;
  exit_code: number | null;
  truncated: boolean;
}

export function PlanBuildSwitch({
  state,
  onChange,
  disabled,
}: {
  state: LabModeState;
  onChange: (mode: LabMode) => void;
  disabled?: boolean;
}) {
  return (
    <div className="lab-mode" data-mode={state.mode} data-tour="plan-build">
      <Tip label={state.says}>
        <span>
          <Segmented<LabMode>
            label="Plan or Build"
            size="sm"
            value={state.mode}
            disabled={disabled}
            onChange={(next) => next !== state.mode && onChange(next)}
            options={[
              { value: 'plan', label: 'Plan' },
              { value: 'build', label: 'Build' },
            ]}
          />
        </span>
      </Tip>
      {state.running ? (
        <span className="lab-mode__note mute" role="status">
          {state.engine === 'claude_code'
            ? 'Applies from its next step.'
            : 'Applies from the next step. The one in progress keeps the old mode.'}
        </span>
      ) : null}
    </div>
  );
}

export function BangAskRow({
  ask,
  busy,
  onRun,
  onCancel,
}: {
  ask: BangAsk;
  busy: boolean;
  onRun: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="lab-ask" role="group" aria-label="Run this command?">
      <span className="lab-ask__line">
        <Icon name="node" size={13} />
        <span>Run</span>
        <code className="lab-ask__cmd">{ask.command}</code>
        <span>in the lab folder?</span>
      </span>
      <span className="lab-ask__why mute">{ask.why}</span>
      <span className="lab-ask__actions">
        <Button type="button" size="sm" disabled={busy} onClick={onRun}>
          Run once
        </Button>
        <Button type="button" size="sm" variant="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </div>
  );
}

export function OutputChips({ items, onRemove }: { items: BangOutput[]; onRemove: (index: number) => void }) {
  if (!items.length) return null;
  return (
    <ul className="lab-outputs" aria-label="Command output going with the next message">
      {items.map((o, i) => (
        <li key={o.id} className="lab-output" data-failed={o.exit_code !== 0 || undefined}>
          <Tip label={o.output ? o.output.slice(0, 600) : 'It printed nothing.'}>
            <span className="lab-output__label">
              <code>!{o.command}</code>
              <span className="mute" data-num>
                {o.exit_code === null ? 'stopped' : `exit ${o.exit_code}`}
                {o.truncated ? ', the end of a long output' : ''}
              </span>
            </span>
          </Tip>
          <button
            type="button"
            className="lab-output__x"
            aria-label={`Remove the output of ${o.command}`}
            onClick={() => onRemove(i)}
          >
            <Icon name="close" size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function CommandChips({ items, onPick }: { items: LabCommand[]; onPick: (c: LabCommand) => void }) {
  if (!items.length) return null;
  return (
    <ul className="lab-commands" aria-label="Command files">
      {items.map((c) => (
        <li key={c.name}>
          <Tip label={c.description || `/${c.name}`}>
            <button
              type="button"
              className="lab-command"
              data-source={c.source}
              data-trusted={c.trusted || undefined}
              onClick={() => onPick(c)}
            >
              <span data-num>/{c.name}</span>
              <span className="mute" data-text="meta">
                {c.source === 'repo' ? (c.trusted ? 'repository' : 'repository, not trusted') : 'notebook'}
              </span>
            </button>
          </Tip>
        </li>
      ))}
    </ul>
  );
}

interface PreviewProps {
  expansion: LabCommandExpansion;
  repoName: string | null;
  sending: boolean;
  onSend: () => void;
  onCancel: () => void;
}

/** Everything in the preview but its title and frame, so a story can draw it without a dialog over the page. */
export function PreviewBody({ expansion, repoName, sending, onSend, onCancel }: PreviewProps) {
  return (
    <>
      <p id="lab-preview-lede" className="ap-dialog__lede">
        {expansion.as_data
          ? `This is what will be sent. The command file comes from ${repoName ?? 'the repository'}, so its text goes in as data inside a fixed template, not as your own words.`
          : 'This is what will be sent, with your arguments filled in.'}
      </p>
      {expansion.description ? <p className="mute lab-preview__what">{expansion.description}</p> : null}
      <textarea
        className="lab-preview__prompt"
        readOnly
        rows={12}
        value={expansion.prompt}
        aria-label="The prompt"
      />
      {expansion.notes.length ? (
        <ul className="lab-preview__notes mute">
          {expansion.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <div className="ap-dialog__actions">
        <Button type="button" variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="primary" disabled={sending} onClick={onSend}>
          Send this prompt
        </Button>
      </div>
    </>
  );
}

export function CommandPreview(p: PreviewProps) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && p.onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby="lab-preview-lede">
          <Dialog.Title>/{p.expansion.name}</Dialog.Title>
          <PreviewBody {...p} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface TrustProps {
  trust: LabCommandTrust;
  repoName: string | null;
  busy: boolean;
  onTrust: () => void;
  onCancel: () => void;
}

export const trustTitle = (repoName: string | null) =>
  `Trust the commands in ${repoName ?? 'this repository'}?`;

/** Everything in the trust question but its title and frame (see PreviewBody). */
export function TrustBody({ trust, busy, onTrust, onCancel }: TrustProps) {
  const waiting = trust.state === 'settings_untrusted';
  return (
    <>
      <p id="lab-trust-lede" className="ap-dialog__lede">
        {waiting
          ? 'This folder has Claude Code settings (hooks or servers) that wait for your yes first. Trust the folder in a Claude Code thread, then come back to its commands.'
          : trust.state === 'changed'
            ? 'Some of these files changed since you last trusted them. A command becomes a prompt for the lab, which can edit files and ask to run commands, so read what is there now.'
            : 'These files come from the repository. A command becomes a prompt for the lab, which can edit files and ask to run commands. Each edit and command still asks as it always does.'}
      </p>
      <ul className="lab-trust__files" aria-label="Command files">
        {trust.files.map((f) => (
          <li key={f}>
            <code>{f}</code>
          </li>
        ))}
      </ul>
      <div className="ap-dialog__actions">
        <Button type="button" variant="quiet" onClick={onCancel}>
          {waiting ? 'Close' : 'Not now'}
        </Button>
        {waiting ? null : (
          <Button type="button" variant="primary" disabled={busy} onClick={onTrust}>
            Trust these commands
          </Button>
        )}
      </div>
    </>
  );
}

export function CommandTrustDialog(p: TrustProps) {
  return (
    <Dialog.Root open onOpenChange={(o) => !o && p.onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby="lab-trust-lede">
          <Dialog.Title>{trustTitle(p.repoName)}</Dialog.Title>
          <TrustBody {...p} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
