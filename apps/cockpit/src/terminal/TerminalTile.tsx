/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal tile
 *  Ref      |  docs/terminal.md · docs/layout.md (size classes)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The terminal as drawn in 23b: a head (the terminal icon,
 *           |  "Terminal", the folder as a middle-truncated path with a
 *           |  title, Stop for a running command, hide), tabs (Your
 *           |  shell, one read-only tab per agent run with a lock, and
 *           |  New shell), and the screen. Every state the card
 *           |  declares has a drawing here: rest, running, a failed
 *           |  command (its pendant cracks), an agent asking to type in
 *           |  Your shell, folder missing, terminal helper missing, the
 *           |  shell ended ("Start again"), Core away.
 *  How      |  Presentational: it is given the list, the stream's
 *           |  transport and what to do, so a story and a test drive it
 *           |  with a scripted one. TerminalDock wires the real data.
 *           |  What gives way as the tile narrows, in order: tab
 *           |  labels (to glyphs with titles, under 560), the folder
 *           |  path (under 560), the tab strip into a "Tabs" menu
 *           |  (under 360). Never: the prompt, Stop, the agent tab's
 *           |  lock, the question's two buttons.
 *           |  EH1b: a sign-in tab (a key) runs an engine's own sign-in
 *           |  and is typed in like Your shell; when it ends it says so
 *           |  and offers to close. A tab whose program reports its own
 *           |  state shows it as a shape after the label (working, done,
 *           |  waiting on you with an amber notch, error with a crack),
 *           |  the word in its title and accessible name.
 *           |  TS3: a tab that came back after a restart says so in one
 *           |  line until the person runs a command; an agent's tab
 *           |  shows how the last command ended (ResultCard).
 *  Note     |  An agent's question shows the exact text in the mono
 *           |  face with Approve once and Decline and nothing else near
 *           |  it (the words of every approval, approvals/words.ts);
 *           |  Decline has the focus. Answering is the paired browser's
 *           |  alone (Core refuses anything else). Output is only ever
 *           |  drawn by the screen; the tile never reads it.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, TileTab, TileTabs } from '@nvx/aperture';
import type { TerminalAgent, TerminalAsk, TerminalEvent, TerminalInfo, TerminalList } from '@nvx/contracts';
import { type ComponentType, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { APPROVE_ONCE, DECLINE } from '../approvals/words';
import { localError } from '../lib/api';
import { Pane, usePaneSize } from '../runtime';
import { arbiter } from '../runtime/attention';
import { ConfirmDialog } from '../ui/Confirm';
import { ErrorState } from '../ui/ErrorState';
import { Icon } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Tip } from '../ui/primitives';
import { AGENT_WORDS, agentTitle } from './agentState';
import { KeyRow } from './KeyRow';
import { ResultCard } from './ResultCard';
import type { TerminalTransport } from './transport';
import type { XtermHandle, XtermViewProps } from './XtermView';

/** The screen is its own chunk: xterm.js does not load until a terminal is on show. */
const LazyScreen = lazy(() => import('./XtermView').then((m) => ({ default: m.XtermView })));

/** A path with its middle cut out so both ends stay readable: `C:\Users\…\nvx-gauges`. */
export function midTruncate(path: string, max: number): string {
  if (path.length <= max) return path;
  const keepEnd = Math.ceil((max - 1) * 0.6);
  const keepStart = max - 1 - keepEnd;
  return `${path.slice(0, keepStart)}…${path.slice(path.length - keepEnd)}`;
}

export interface TerminalTileProps {
  /** Null while the first answer is on its way. */
  list: TerminalList | null;
  /** Core is not answering: what is here is kept, and typing is refused. */
  away?: boolean;
  /** Why the last attempt to open a shell failed, if it did. */
  openError?: { code: string; title: string; hint: string } | null;
  activeId: string | null;
  onActive: (id: string) => void;
  onNewShell: () => void;
  onClose: (id: string) => void;
  onHide: () => void;
  onAnswer: (terminalId: string, ask: string, answer: 'allow' | 'deny') => void;
  transport: TerminalTransport;
  /** Touch input: the key row shows above the keyboard. */
  touch?: boolean;
  /** Tests and stories give a screen of their own. */
  Screen?: ComponentType<XtermViewProps>;
  /** The tile is a sheet on a tablet: it shows the grabber's way down. */
  grabber?: React.ReactNode;
  /** Stories draw a result card with its details open. */
  resultOpen?: boolean;
}

const traceless = '0'.repeat(32);

function stateCard(code: string, title: string, hint: string, retry?: () => void) {
  return (
    <div className="term-state">
      <ErrorState
        error={localError(code, title, hint, traceless)}
        {...(retry ? { onRetry: retry, retry: 'always' as const } : {})}
        compact
      />
    </div>
  );
}

function Skeleton() {
  return (
    <div className="term-skel" aria-hidden="true">
      <span style={{ width: '38%' }} />
      <span style={{ width: '72%' }} />
      <span style={{ width: '54%' }} />
    </div>
  );
}

export function TerminalTile(props: TerminalTileProps) {
  return (
    <Pane as="section" className="term-tile" aria-label="Terminal">
      <Inner {...props} />
    </Pane>
  );
}

function Inner({
  list,
  away,
  openError,
  activeId,
  onActive,
  onNewShell,
  onClose,
  onHide,
  onAnswer,
  transport,
  touch,
  Screen = LazyScreen,
  grabber,
  resultOpen,
}: TerminalTileProps) {
  const { width } = usePaneSize();
  const glyphs = width < 560;
  const menu = width < 360;
  const items = list?.items ?? [];
  const active: TerminalInfo | undefined =
    items.find((t) => t.id === activeId) ?? items.find((t) => t.kind === 'shell') ?? items[0];
  const screen = useRef<XtermHandle | null>(null);
  const [ctrl, setCtrl] = useState(false);
  const [confirm, setConfirm] = useState<null | {
    kind: 'close' | 'hide';
    id: string;
    command: string | null;
  }>(null);
  const [screenFailed, setScreenFailed] = useState(false);
  // A question the stream brought before the list did: it shows at once.
  const [live, setLive] = useState<{ id: string; asks: TerminalAsk[] } | null>(null);
  const [ended, setEnded] = useState<{ id: string; code: number } | null>(null);
  // TS3: the "Restored" line goes away when the person runs their first command in the tab.
  const [ranSince, setRanSince] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: what belongs to one tab is dropped when another is shown
  useEffect(() => {
    setLive(null);
    setEnded(null);
    setCtrl(false);
    setScreenFailed(false);
  }, [active?.id]);

  const onEvent = (e: TerminalEvent) => {
    if (!active) return;
    if (e.type === 'ask')
      setLive((l) => ({ id: active.id, asks: [...(l?.asks ?? []).filter((a) => a.id !== e.ask.id), e.ask] }));
    else if (e.type === 'ask_done')
      setLive((l) => (l ? { id: l.id, asks: l.asks.filter((a) => a.id !== e.id) } : l));
    else if (e.type === 'exit') setEnded({ id: active.id, code: e.code });
    else if (e.type === 'output') setEnded(null);
    else if (e.type === 'command' && e.phase === 'started') setRanSince(active.id);
  };

  const helper = list?.helper;
  const helperDown = helper && helper.state !== 'ok';
  const folder = active?.cwd ?? null;
  const asks = active
    ? [
        ...(active.asks ?? []),
        ...(live?.id === active.id ? live.asks.filter((a) => !active.asks.some((x) => x.id === a.id)) : []),
      ]
    : [];
  const stopped = active?.state === 'exited' || ended?.id === active?.id;
  // Your shell and a sign-in are typed in by the person; an agent's tab never is.
  const typable = !!active && active.kind !== 'agent' && !stopped && !away;

  const requestClose = (t: TerminalInfo) => {
    if (t.kind === 'shell' && t.running) setConfirm({ kind: 'close', id: t.id, command: t.running.command });
    else onClose(t.id);
  };
  const requestHide = () => {
    const busy = items.find((t) => t.kind === 'shell' && t.running);
    if (busy) setConfirm({ kind: 'hide', id: busy.id, command: busy.running?.command ?? null });
    else onHide();
  };
  const stopAndGo = () => {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    if (c.kind === 'close') onClose(c.id);
    else {
      // Ctrl+C reaches the foreground command; the shell itself keeps running and the tile steps aside.
      screen.current?.send('\u0003');
      onHide();
    }
  };

  const tabButton = (t: TerminalInfo, short: boolean) => {
    const on = t.id === active?.id;
    const agent = t.kind === 'agent';
    const signin = t.kind === 'signin';
    const who = agent ? (t.title.split(',')[0] ?? t.title) : '';
    // What the tab's program says about itself (EH1b): a shape, never colour alone; the words on hover.
    const said = t.agent && t.agent.state !== 'idle' ? t.agent : null;
    const base = agent ? `${t.title}. Read-only for ${who}` : t.title;
    return (
      <TileTab
        key={t.id}
        active={on}
        short={short}
        title={said ? `${base}. ${agentTitle(said)}` : base}
        onSelect={() => onActive(t.id)}
        icon={
          agent ? (
            <Icon name="lock" size={12} label={`Read-only for ${who}`} />
          ) : signin ? (
            <Icon name="key" size={13} label="Sign-in" />
          ) : (
            <Icon name="terminal" size={14} />
          )
        }
        label={t.title}
        mark={
          said ? (
            <AgentMark tab={t.id} state={said.state} />
          ) : t.state === 'running' && (t.running || (agent && on)) ? (
            <i className="term-lamp" role="img" aria-label="Running" />
          ) : null
        }
        {...(on && !short ? { onClose: () => requestClose(t), closeLabel: `Close ${t.title}` } : {})}
      />
    );
  };

  const tabsMenuItems: MenuEntry[] = items.map((t) => ({
    label: t.agent && t.agent.state !== 'idle' ? `${t.title} · ${AGENT_WORDS[t.agent.state]}` : t.title,
    icon: t.kind === 'agent' ? 'lock' : t.kind === 'signin' ? 'key' : 'terminal',
    ...(t.id === active?.id ? { detail: 'Open' } : {}),
    onSelect: () => onActive(t.id),
  }));

  let body: React.ReactNode;
  if (list === null) body = <Skeleton />;
  else if (!active && helperDown)
    body = stateCard(
      helper.state === 'missing' ? 'terminal.helper_missing' : 'terminal.helper_failed',
      helper.state === 'missing' ? 'The terminal helper is missing' : 'The terminal helper did not start',
      helper.hint ?? 'Run `pnpm doctor` and read the terminal line.',
    );
  else if (!active)
    body = openError ? (
      stateCard(openError.code, openError.title, openError.hint, onNewShell)
    ) : (
      <div className="term-empty">
        <p>No shell is open.</p>
        <Button type="button" variant="primary" size="sm" onClick={onNewShell}>
          Open Your shell
        </Button>
      </div>
    );
  else if (active.failure === 'folder_missing')
    body = stateCard(
      'terminal.folder_missing',
      'The project folder is gone',
      'Choose it again in the notebook.',
    );
  else if (active.failure === 'shell_failed')
    body = stateCard(
      'terminal.shell_failed',
      'The terminal could not start a shell',
      'Check that PowerShell runs on this computer, then try again.',
      onNewShell,
    );
  else
    body = (
      <>
        {screenFailed ? (
          stateCard(
            'terminal.screen_failed',
            'The terminal screen could not load',
            'Reload NVX Ancile. The shell itself is still running.',
          )
        ) : (
          <Suspense fallback={<Skeleton />}>
            <Screen
              key={active.id}
              id={active.id}
              readOnly={active.kind === 'agent'}
              transport={transport}
              onEvent={onEvent}
              handle={screen}
              onCtrlUsed={() => setCtrl(false)}
              onFailed={() => setScreenFailed(true)}
            />
          </Suspense>
        )}
        {away ? (
          <p className="term-note" role="status" data-text="meta">
            NVX Ancile is not answering. What is here is kept.
          </p>
        ) : null}
        {/* UX2: no helper is built, so this shell runs over pipes; the tile says what that limits, beside the shell. */}
        {helper?.state === 'ok' && helper.hint && active.kind === 'shell' ? (
          <p className="term-note" role="status" data-text="meta" data-limited>
            {helper.hint}
          </p>
        ) : null}
        {active.restored && ranSince !== active.id ? (
          <p className="term-note" role="status" data-text="meta">
            {active.restored_folder_missing
              ? 'Restored. The old folder is gone, so this is a fresh shell in your home folder. Nothing was run again.'
              : 'Restored. A fresh shell in the same folder. Nothing was run again.'}
          </p>
        ) : null}
        {active.kind === 'agent' && active.last_result ? (
          <ResultCard card={active.last_result} defaultOpen={resultOpen ?? false} />
        ) : null}
        {stopped && active.kind === 'shell' ? (
          <div className="term-ended" role="status">
            <span>
              Shell ended
              {(ended?.code ?? active.exit_code) !== null ? ` (exit ${ended?.code ?? active.exit_code})` : ''}
              .
            </span>
            <Button type="button" variant="primary" size="sm" onClick={onNewShell}>
              <Icon name="play" size={12} /> Start again
            </Button>
          </div>
        ) : null}
        {stopped && active.kind === 'signin' ? (
          <div className="term-ended" role="status">
            <span>
              {(ended?.code ?? active.exit_code) === 0
                ? 'The sign-in ended. Its card checks again.'
                : `The sign-in ended with an error${(ended?.code ?? active.exit_code) !== null ? ` (exit ${ended?.code ?? active.exit_code})` : ''}. Its card checks again.`}
            </span>
            <Button type="button" variant="quiet" size="sm" onClick={() => onClose(active.id)}>
              Close this tab
            </Button>
          </div>
        ) : null}
        {asks.map((a) => (
          <AskCard key={a.id} ask={a} onAnswer={(answer) => onAnswer(active.id, a.id, answer)} />
        ))}
      </>
    );

  return (
    <>
      {grabber}
      <header className="term-head">
        <Icon name="terminal" size={14} />
        <b className="term-head__title">Terminal</b>
        {folder && !glyphs ? (
          <small className="term-path" title={folder}>
            {midTruncate(folder, width >= 900 ? 60 : 28)}
          </small>
        ) : null}
        <span className="term-head__sp" />
        {active?.kind === 'shell' && active.running && typable ? (
          <Tip label="Stop this command">
            <button
              type="button"
              className="term-stop"
              aria-label="Stop this command"
              onClick={() => screen.current?.send('\u0003')}
            >
              <Icon name="stop" size={12} />
              {menu ? null : <span>Stop this command</span>}
            </button>
          </Tip>
        ) : null}
        <Tip label="Hide the terminal" binding="terminal.open" side="left">
          <IconButton type="button" size="sm" label="Hide the terminal" tip={false} onClick={requestHide}>
            <Icon name="chevronDown" size={14} />
          </IconButton>
        </Tip>
      </header>
      <TileTabs
        label="Terminal tabs"
        rule
        glyphs={glyphs}
        end={
          menu ? null : (
            <Tip label="New shell" binding="terminal.newTab">
              <Button
                type="button"
                variant="quiet"
                size="sm"
                icon={glyphs}
                aria-label="New shell"
                onClick={onNewShell}
              >
                <Icon name="plus" size={14} />
                {glyphs ? null : <span>New shell</span>}
              </Button>
            </Tip>
          )
        }
      >
        {menu ? (
          <>
            {active ? tabButton(active, false) : null}
            <DropMenu
              side="top"
              align="start"
              items={[
                ...tabsMenuItems,
                { kind: 'separator' },
                { label: 'New shell', icon: 'plus', onSelect: onNewShell },
              ]}
              trigger={
                <Button type="button" variant="quiet" size="sm" title="Tabs">
                  <Icon name="chevronDown" size={12} />
                  <span>Tabs</span>
                </Button>
              }
            />
          </>
        ) : (
          items.map((t) => tabButton(t, glyphs && t.id !== active?.id))
        )}
      </TileTabs>
      <div className="term-body" data-away={away || undefined}>
        {body}
      </div>
      {touch && typable ? (
        <KeyRow
          ctrl={ctrl}
          onCtrl={(on) => {
            setCtrl(on);
            screen.current?.armCtrl(on);
          }}
          onKey={(k) => screen.current?.key(k)}
        />
      ) : null}
      <ConfirmDialog
        copy={
          confirm
            ? {
                title: confirm.command ? `Stop ${confirm.command}?` : 'Stop the running command?',
                body:
                  confirm.kind === 'close'
                    ? 'It is still running in this shell. Closing the tab ends the shell and the command with it.'
                    : 'It is still running in this shell. Stopping it sends Ctrl+C; the shell stays open behind the hidden tile.',
                action: confirm.kind === 'close' ? 'Stop it and close' : 'Stop it and hide',
                keep: 'Keep it open',
              }
            : null
        }
        onConfirm={stopAndGo}
        onClose={() => setConfirm(null)}
      />
    </>
  );
}

/**
 * The shape a tab's program state takes. Waiting on you gives one firm pulse only while the arbiter grants its
 * claim (agentState.ts makes it); under Reduced motion and Performance it holds still.
 */
function AgentMark({ tab, state }: { tab: string; state: TerminalAgent['state'] }) {
  const id = `terminal-agent:${tab}`;
  const grant = useSyncExternalStore(
    (n) => arbiter.subscribe(n),
    () => arbiter.grantOf(id),
    () => undefined,
  );
  return (
    <i
      className="term-agent"
      data-state={state}
      data-pulse={state === 'blocked' && grant?.state === 'granted' && !grant.still ? '' : undefined}
      role="img"
      aria-label={AGENT_WORDS[state]}
    />
  );
}

/** An agent asks to type in Your shell: the exact text, and two buttons. Nothing decorative near it. */
export function AskCard({ ask, onAnswer }: { ask: TerminalAsk; onAnswer: (a: 'allow' | 'deny') => void }) {
  const deny = useRef<HTMLButtonElement | null>(null);
  useEffect(() => deny.current?.focus(), []);
  return (
    <section className="term-ask" role="group" aria-label={`${ask.agent} wants to type in Your shell`}>
      <p className="term-ask__title">{ask.agent} wants to type in Your shell</p>
      <pre className="term-ask__text">{ask.text}</pre>
      <div className="term-ask__actions">
        <Button type="button" variant="quiet" size="sm" onClick={() => onAnswer('allow')}>
          {APPROVE_ONCE}
        </Button>
        <Button type="button" ref={deny} size="sm" onClick={() => onAnswer('deny')}>
          {DECLINE}
        </Button>
      </div>
    </section>
  );
}
