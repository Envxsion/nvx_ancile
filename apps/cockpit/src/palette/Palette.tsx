/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone, the everything bar (Ctrl K)
 *  Ref      |  K2a · KP1 · W2 · TS1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One box reaches everything: threads and the words in
 *           |  them, notebooks, sources and passages, notes, memory,
 *           |  runs, flows, automations, models, engines, settings,
 *           |  every command, tags, bookmarks, approvals, terminal
 *           |  commands and the guide. It answers small sums in place,
 *           |  reads plain-language "open, find, show" requests with a
 *           |  preview, and answers questions about NVX Ancile from the
 *           |  guide. With nothing typed it shows Now.
 *  How      |  cmdk inside a Radix dialog, with Keystone's own matching
 *           |  and ranking (keystone/): every source is a provider with
 *           |  a deadline and a budget (keystone/providers.ts), the
 *           |  sources this window already holds answer at once, and
 *           |  Top matches lifts what you most likely mean (counts only,
 *           |  learned here). A prefix typed at the start becomes a chip
 *           |  (keystone/prefixes.ts). The tools are their own chunk.
 *           |  It does not animate beyond a fade: it opens dozens of
 *           |  times a day.
 *  Note     |  Command hints come from the keymap, so they are never
 *           |  out of date.
 *  KP1      |  Enter does the one obvious thing. Tab or Ctrl+Enter opens
 *           |  the action panel for the highlighted result (actions.ts);
 *           |  Shift+Enter does the obvious thing and leaves it open. A
 *           |  settings result that is on or off, or one of a few
 *           |  choices, changes right there (settingsIndex.ts). A
 *           |  destructive command asks for a second Enter.
 * ------------------------------------------------------------------
 */

import {
  COMMAND_SCRIM,
  CommandChip,
  CommandHeading,
  CommandInputRow,
  CommandNote,
  CommandPanel,
  commandClass,
  Dialog,
} from '@nvx/aperture';
import type { ClaudeCodeStatus, Preferences, PrefGroup } from '@nvx/contracts';
import { ALL_ACTIONS } from '@nvx/contracts/key-actions-registry';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { Command } from 'cmdk';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { openActivity } from '../activity/api';
import { openStopAll } from '../activity/stopAll';
import { syncThread, useClaudeCodeStatus } from '../claudecode/api';
import { openClaudeCodeSessions } from '../claudecode/SessionsDialog';
import { openEditor } from '../editors/store';
import { SET_UP_CLAUDE_CODE, useClaudeCodeSetup, useModelGroups } from '../engines/api';
import { useFlows } from '../flows/api';
import { searchHelp } from '../help/articles';
import { guideLoaded, loadGuide, useGuideVersion } from '../help/lazyGuide';
import { filterQuery, type SearchFilter } from '../lib/searchFilter';
import { type SettingsAt, settingsAt } from '../lib/settingsAt';
import { flowSource, flowsFor, setThreadFlow, useFlowList, useResolvedFlow } from '../thread/flowActions';
import { lazyHost } from '../ui/lazyHost';
import { forgetUses, liveUses, readUses, recordUse, score, type Use } from './frecency';
import { layoutCommands } from './layoutCommands';
import { modelSections } from './modelSections';

/** The palette's dialog, by its tour hook (kept alive by the tours test), for finding its drawn rows. */
const PALETTE_ROOT = '[data-tour-target="palette-dialog"]';
const SearchFilters = lazyHost(() => import('./SearchFilters'), 'SearchFilters');

import { threadLink } from '../desktop/api';
import { helpDone, useHelp } from '../help/store';
import { tourEvent } from '../help/tourEvent';
import { TOURS } from '../help/tours';
import { useLayer } from '../keys/dispatch';
import { keysFor } from '../keys/registry';
import { AnswerView } from '../keystone/AnswerView';
import { strongOwnMatch } from '../keystone/askRows';
import { ChainRow } from '../keystone/ChainRow';
import { frictionActions } from '../keystone/friction';
import { type GrammarCtx, isBareFind, type Plan, parse as parsePlan } from '../keystone/grammar';
import { answerFromGuide, isQuestion } from '../keystone/guideAnswer';
import { learn, readCounts } from '../keystone/learn';
import { match } from '../keystone/match';
import { type NowRow, nowRows } from '../keystone/now';
import { chipOf, PLACEHOLDER_ALL, parsePrefix, scopeIncludes, visiblePrefixes } from '../keystone/prefixes';
import { CORE_PROVIDERS, probeWeb, webReady } from '../keystone/providers';
import { AnswerRow, GuideAnswerRows, Row } from '../keystone/Rows';
import { RunView } from '../keystone/RunView';
import { rank } from '../keystone/rank';
import type { ToolAnswer } from '../keystone/tools/types';
import { triggerFor, triggerProblem, withTrigger } from '../keystone/triggers';
import { type KItem, type ProviderCtx, type Scope, SECTION_LABEL } from '../keystone/types';
import { useAsk } from '../keystone/useAsk';
import { useProviders } from '../keystone/useProviders';
import { useRun } from '../keystone/useRun';
import { mergeVerbs } from '../keystone/verbs';
import { ApiCallError, api } from '../lib/api';
import { compactNow } from '../lib/branching';
import { useConnection } from '../lib/connection';
import {
  threadQuery,
  useApprovals,
  useModels,
  useNotebooks,
  useSource,
  useThread,
  useThreads,
} from '../lib/data';
import { useRunStatus } from '../lib/handover';
import { partsText } from '../lib/mappers';
import { chooseInClaudeCodeThread, chooseModel, useCurrentModel, useThreadIdFromRoute } from '../lib/models';
import { openInNewWindow } from '../lib/newWindow';
import { PRELOAD_DELAY_MS, paletteTarget, prefetchTarget } from '../lib/prefetch';
import { queryClient } from '../lib/query';
import { useTaskState } from '../lib/taskstate';
import { deleteThread, exportThread, moveThread, setArchived, setPinned } from '../lib/threads';
import { useTrash } from '../lib/trash';
import { createThread, sendMessage } from '../lib/turns';
import type { Hue } from '../lib/types';
import { pickAndReplace } from '../lib/versions';
import { parseSearch, validateThreadSearch } from '../lib/viewState';
import { useWarmMarks, WarmMark } from '../models/WarmMark';
import { openBeam } from '../pro/beam';
import { gilt, useProGilt } from '../pro/gilt';
import { openCommandsDialog, UserCommandsHost, useUserCommands } from '../pro/UserCommands';
import { useRepoCommands } from '../repos/commands';
import { useSignal } from '../runtime/signals';
import {
  cancelReembed,
  embedControls,
  resumeReembed,
  useEmbedderFocus,
  useEmbedStatus,
  useEmbedStopped,
} from '../sources/embedder';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { type PaletteScope, useUi } from '../state/ui';
import { describeBlock } from '../terminal/blocks';
import { lastFailure, useCommandHistory } from '../terminal/history';
import { newTerminalTab, openTerminal, toggleTerminal } from '../terminal/store';
import { useBranchLayer } from '../tree/store';
import { Icon, type IconName } from '../ui/Icon';
import { TERMINAL_ICONS } from '../ui/icons/surfaces';
import { Kbd } from '../ui/primitives';
import { usePlanLimits, useUsageReport } from '../usage/api';
import { ActionPanel } from './ActionPanel';
import { type ActionDeps, actionsFor, type PanelAction, type Target, targetOf } from './actions';
import { hintsFor } from './hints';
import { PaletteFoot, statusesFor } from './PaletteFoot';
import {
  announceChange,
  nextState,
  opensAt,
  SETTINGS_INDEX,
  type SettingDef,
  settingByKey,
  stateWords,
} from './settingsIndex';
import {
  type ChainAction,
  chainSaid,
  commandInScope,
  describeCommand,
  FLOW_PROBLEM_WORDS,
  flowInput,
  runChain,
  threadTranscript,
} from './userCommands';
import { useToolAnswers } from './useToolAnswers';
// UO1c: the palette's base rules come with its chunk, not up front; keystone.css after them still wins.
import '@nvx/aperture/command.css';
import '../keystone/keystone.css';

/** The scopes the app opens the bar in, as Keystone's. `help` is now "ask about NVX Ancile". */
const SCOPE_OF: Record<PaletteScope, Scope> = {
  all: 'all',
  commands: 'commands',
  models: 'models',
  notebooks: 'notebooks',
  help: 'ask',
  settings: 'settings',
};

/** Sections that are lists of everything when the bar is narrowed to them and nothing is typed. */
const LISTS_UNTYPED: ReadonlySet<Scope> = new Set([
  'commands',
  'models',
  'agents',
  'notebooks',
  'settings',
  'tags',
  'cost',
]);

interface Cmd {
  id: string;
  label: string;
  icon: IconName;
  binding?: string;
  words?: string;
  run: () => unknown;
  when?: boolean;
  /** Shown but not offered, with why (one line). */
  disabled?: string;
  /** A few words beside the name: what a command of your own does. */
  meta?: string;
  /** Takes something away (Undo or the Trash brings it back): a chain may only end with it. Keystone asks again first. */
  destructive?: boolean;
  /** Not a step a chain of your own may use. */
  noChain?: boolean;
}

/** Commands that open the palette again, set it up or are tours: not steps of a chain. */
const NOT_CHAIN_STEPS = new Set(['model', 'setup', 'your-commands']);

/** Why "New Claude Code thread in a folder" cannot start one yet, or undefined when it can. */
export function newClaudeCodeBlocked(
  status: Pick<ClaudeCodeStatus, 'installed'> | undefined,
  failed: boolean,
): string | undefined {
  if (status?.installed) return undefined;
  if (status) return 'Claude Code is not installed. Set it up in Settings → Models';
  return failed ? "Claude Code's status could not be read" : 'Checking for Claude Code';
}

const DAY_MS = 86_400_000;
/** Midnight of a YYYY-MM-DD day in the person's own time (the day the filter means). */
const localDay = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getTime();
};

/** A thread passes the find's filters (notebook, from, to) when they are set. */
function passes(t: { notebookId: string | null; updatedAt: string }, f: SearchFilter): boolean {
  if (f.notebook && t.notebookId !== f.notebook) return false;
  const at = Date.parse(t.updatedAt);
  if (f.from && !(at >= localDay(f.from))) return false;
  if (f.to && !(at < localDay(f.to) + DAY_MS)) return false;
  return true;
}

export function Palette() {
  const pro = useProGilt();
  const open = useUi((s) => s.paletteOpen);
  const initialScope = useUi((s) => s.paletteScope);
  const initialQuery = useUi((s) => s.paletteQuery);
  const openPalette = useUi((s) => s.openPalette);
  const close = useUi((s) => s.closePalette);
  const threadId = useThreadIdFromRoute();
  const currentModel = useCurrentModel(threadId)?.id;
  // Claude Code, cloud and local models, with what this thread's scope rules out (docs/engines.md).
  const modelGroups = useModelGroups(threadId, currentModel ?? null);
  const [olderOpen, setOlderOpen] = useState<ReadonlySet<string>>(() => new Set());
  const warmOf = useWarmMarks(threadId, open);
  // FX1: the flows this thread could be answered by, beside the models (thread/WhoAnswers.tsx).
  const realThread = !!threadId?.startsWith('thr_');
  // HO2c: "Resume this run" is offered only while the thread's latest run is waiting for you (interrupted).
  const resumable =
    useRunStatus(useTaskState(open && realThread ? threadId : undefined).data?.run_id).data === 'interrupted';
  const answerNotebook = useThread(realThread ? threadId : undefined).data?.notebookId ?? null;
  const answerFlows = flowsFor(useFlowList(open && realThread).data, answerNotebook);
  const answering = useResolvedFlow(open && realThread ? threadId : undefined).data;
  // Why Claude Code cannot answer here, for its separate "Set up Claude Code" row.
  const ccSetup = useClaudeCodeSetup(threadId);
  const navigate = useNavigate();
  const notebooks = useNotebooks();
  const threads = useThreads();
  const startTour = useHelp((s) => s.startTour);
  const tourProgress = useHelp((s) => s.progress);
  const prefs = usePrefs((s) => s.prefs);
  const setPrefs = usePrefs((s) => s.set);
  // A setting changed from the palette is recorded as such, so the changes list can say so (ST1).
  const setPref = useCallback(
    <G extends PrefGroup>(group: G, patch: Partial<Preferences[G]>) =>
      setPrefs(group, patch, { via: 'palette' }),
    [setPrefs],
  );
  // K2a: the prefix as a chip (scope), and the words typed after it.
  const [scope, setScope] = useState<Scope>('all');
  const [text, setText] = useState('');
  // KP1: the highlighted result, the action panel on it, what to tell a screen reader, and Shift+Enter.
  const [highlighted, setHighlighted] = useState('');
  const [panel, setPanel] = useState<{ target: Target; title: string } | null>(null);
  const [said, setSaid] = useState('');
  // K2a: a destructive row waiting for its second Enter, and a trigger word being named.
  const [confirm, setConfirm] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ key: string; title: string } | null>(null);
  const [triggerDraft, setTriggerDraft] = useState('');
  const keepOpen = useRef(false);
  // The highlight was moved by a key or the pointer since the last thing typed.
  const moved = useRef(false);
  // The thread or notebook the highlighted item opens is fetched once the highlight rests on it.
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(highlightTimer.current), []);
  const onHighlight = (item: string) => {
    setHighlighted(item);
    clearTimeout(highlightTimer.current);
    const target = paletteTarget(item);
    if (target) highlightTimer.current = setTimeout(() => prefetchTarget(target), PRELOAD_DELAY_MS);
  };
  const repoCommands = useRepoCommands();
  useLayer(open);
  // `!` (the web) is offered only once the search layer answers (WB2). Asked once, with nothing typed.
  const [webOn, setWebOn] = useState(webReady);
  useEffect(() => {
    if (open && !webOn) void probeWeb().then(setWebOn);
  }, [open, webOn]);

  // The shortcuts that open it live in the shell (AppShell.tsx), so they work before this chunk has loaded.

  const [filters, setFilters] = useState<SearchFilter>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let s = SCOPE_OF[initialScope];
    let t = initialQuery;
    if (s === 'all') {
      const tag = /^tag:\s*(.+)$/i.exec(initialQuery.trim());
      if (tag?.[1]) {
        s = 'tags';
        t = tag[1].trim().replace(/^#/, '');
      } else {
        const p = parsePrefix(initialQuery, { web: webReady() });
        s = p.scope;
        t = p.query;
      }
    }
    setScope(s);
    setText(t);
    setPanel(null);
    setSaid('');
    setConfirm(null);
    setNaming(null);
    setFilters({});
    helpDone('palette');
    tourEvent('palette-opened');
  }, [open, initialScope, initialQuery]);

  /** Typing: a prefix at the start of an empty box becomes a chip; "tag:word" is the tags chip. */
  const onType = (v: string) => {
    setConfirm(null);
    moved.current = false;
    if (scope === 'all') {
      const tag = /^tag:\s*(.+)$/i.exec(v);
      if (tag?.[1]) {
        setScope('tags');
        setText(tag[1].trimStart().replace(/^#/, ''));
        return;
      }
      if (text === '' && v.length > 0) {
        const p = parsePrefix(v, { web: webOn });
        if (p.scope !== 'all') {
          setScope(p.scope);
          setText(p.query);
          return;
        }
      }
    }
    setText(v);
  };

  // The box takes each key at once; the results follow when there is time, and a key typed meanwhile
  // replaces them, so fast typing never waits on a list it is about to leave (25 Nov: it stuttered).
  const query = useDeferredValue(text);
  const typed = query.trim().length > 0;
  const show = (section: string) => scopeIncludes(scope, section);
  const modelRows = useMemo(
    () => modelSections(modelGroups, { typed, olderOpen }),
    [modelGroups, typed, olderOpen],
  );
  // The "Providers and paying" chapter loads the first time a search could reach the guide.
  // The guide's lists also change when Pro's topics and tours join them: a number that moves with them.
  const guideIn = useGuideVersion();
  const searchesGuide = open && typed && show('guide');
  useEffect(() => {
    if (searchesGuide) void loadGuide().catch(() => undefined);
  }, [searchesGuide]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: guideIn adds the lazy chapter
  const helpHits = useMemo(
    () => (show('guide') && typed ? searchHelp(query).slice(0, 5) : []),
    [query, scope, guideIn],
  );
  const stored = useMemo(() => (open ? readUses() : {}), [open]);
  // Recent offers only what still exists: a deleted notebook, or a thread that is in the Trash or
  // gone for good (asked once for any recent thread the sidebar does not already show), is dropped
  // from the list and forgotten.
  const [goneThreads, setGoneThreads] = useState<ReadonlySet<string>>(new Set());
  const trashedIds = useTrash(open).data?.items;
  const knownNotebooks = useMemo(() => notebooks.data?.map((n) => n.id), [notebooks.data]);
  const threadIdsNow = useMemo(() => threads.data?.map((t) => t.id), [threads.data]);
  useEffect(() => {
    if (!open) return;
    const inTrash = new Set((trashedIds ?? []).map((t) => t.id));
    const showing = new Set(threadIdsNow ?? []);
    const gone = new Set<string>();
    const ask: string[] = [];
    for (const key of Object.keys(stored)) {
      if (!key.startsWith('thread:')) continue;
      const id = key.slice('thread:'.length);
      if (inTrash.has(id)) gone.add(id);
      else if (!showing.has(id)) ask.push(id);
    }
    if (gone.size) setGoneThreads((prev) => new Set([...prev, ...gone]));
    let live = true;
    for (const id of ask.slice(0, 8))
      api.get(`/threads/${encodeURIComponent(id)}`).catch((e: unknown) => {
        if (live && e instanceof ApiCallError && e.status === 404)
          setGoneThreads((prev) => new Set([...prev, id]));
      });
    return () => {
      live = false;
    };
  }, [open, stored, trashedIds, threadIdsNow]);
  const uses = useMemo(
    () =>
      liveUses(stored, {
        ...(knownNotebooks && { notebooks: knownNotebooks }),
        gone: goneThreads,
      }),
    [stored, knownNotebooks, goneThreads],
  );
  const dead = Object.keys(stored)
    .filter((k) => !(k in uses))
    .join('|');
  useEffect(() => {
    if (dead) forgetUses(dead.split('|'));
  }, [dead]);

  const run = (fn: () => void, use?: { key: string; label: string; kind: Use['kind'] }) => {
    if (use) recordUse(use.key, { label: use.label, kind: use.kind });
    // Shift+Enter: do the thing and stay, so the next result is one arrow away.
    if (keepOpen.current) keepOpen.current = false;
    else close();
    fn();
  };

  const thread = threadId ? threads.data?.find((t) => t.id === threadId) : undefined;
  // The project folder belongs to a notebook: the one you are on, or the one this thread is in.
  const routeNotebook = useRouterState({
    select: (r) => (r.location.pathname.startsWith('/n/') ? r.location.pathname.split('/')[2] : undefined),
  });
  const folderNotebook = routeNotebook ?? thread?.notebookId ?? null;
  // KP1 (Pro): the words selected when the palette opened, read before focus moves into its input.
  const selected = useRef({ open: false, text: '' });
  if (open !== selected.current.open)
    selected.current = { open, text: open ? (window.getSelection()?.toString() ?? '') : '' };
  const mine = useUserCommands(open);
  const flows = useFlows();
  // Claude Code's status, asked for while the palette is open (kept for 30 seconds).
  const cc = useClaudeCodeStatus({ enabled: open });
  const ccStatus = open ? cc.data : undefined;
  // SR4: the re-embed, asked for while the palette is open; Cancel and Resume are offered only when they apply.
  const sampleData = useUi((s) => s.demo);
  const embedJob = useEmbedStatus({ enabled: open && !sampleData });
  const embedStopped = useEmbedStopped((s) => s.stopped);
  const embed = embedControls(open ? embedJob.data : undefined, embedStopped);
  // SR2: the source open in the viewer, for "Replace file…" and "Show versions".
  const viewer = useUi((s) => s.viewer);
  const viewedSource = useSource(open ? viewer?.sourceId : null).data;
  const go = (to: string, params?: Record<string, string>) => () =>
    navigate({ to, ...(params && { params }) } as Parameters<typeof navigate>[0]);
  // A place in Settings by its new name: the group and the row (lib/settingsAt.ts).
  const goSettings = (at: SettingsAt) => () => navigate(at as never);

  // KP1: what the action panel needs, from the same functions the rest of the app uses.
  const modelViews = useModels({ all: true }).data ?? [];
  const actionDeps: ActionDeps = {
    origin: window.location.origin,
    threadId,
    threads: threads.data ?? [],
    notebooks: notebooks.data ?? [],
    models: modelViews,
    prefs,
    open: (to, params, search) =>
      void navigate({
        to,
        ...(params && { params }),
        ...(search && { search }),
      } as Parameters<typeof navigate>[0]),
    openWindow: (path) => void openInNewWindow(path),
    copy: (text) => void navigator.clipboard?.writeText(text),
    say: (n) => notify(n),
    threadsApi: {
      setPinned,
      setArchived,
      moveThread,
      deleteThread: (id, title) =>
        deleteThread(id, title, id === threadId ? () => void navigate({ to: '/' }) : undefined),
      exportThread: async (id) => {
        await queryClient.fetchQuery(threadQuery(id)).catch(() => undefined);
        exportThread(id);
      },
    },
    chooseModel,
    setPref: (group, patch) => setPref(group as PrefGroup, patch as never),
  };
  const builtIn: Cmd[] = [
    { id: 'new', label: 'New thread', icon: 'plus', binding: 'thread.new', run: go('/') },
    ...repoCommands,
    {
      id: 'new-notebook',
      label: 'New notebook',
      icon: 'notebook',
      words: 'create project',
      run: () => window.dispatchEvent(new CustomEvent('ancile:new-notebook')),
    },
    {
      id: 'model',
      label: 'Switch model',
      icon: 'model',
      binding: 'model.switch',
      run: () => setTimeout(() => openPalette('models'), 0),
    },
    {
      id: 'your-commands',
      label: 'Your commands',
      icon: 'command',
      words: 'own custom chain macro shortcut create edit delete flow selection',
      meta: mine.usable ? `${mine.commands.length} saved` : 'Pro',
      run: () => setTimeout(openCommandsDialog, 0),
    },
    {
      id: 'beam',
      label: 'Ask several models at once',
      icon: 'compare',
      words: 'beam fan out fuse compare models',
      run: () => openBeam({ threadId: thread?.id ?? null, notebookId: thread?.notebookId ?? null }),
    },
    {
      id: 'settings',
      label: 'Open settings',
      icon: 'settings',
      binding: 'settings.open',
      run: goSettings(settingsAt('look')),
    },
    {
      id: 'help',
      label: 'Open the guide',
      icon: 'book',
      binding: 'help.open',
      run: () => useUi.getState().setHelp(true),
    },
    {
      id: 'theme',
      label: 'Switch theme',
      icon: 'sun',
      binding: 'theme.toggle',
      run: () => useUi.getState().cycleTheme(),
    },
    {
      id: 'focus',
      label: useUi.getState().focusMode ? 'Leave focus mode' : 'Focus mode',
      icon: 'expand',
      binding: 'view.focus',
      words: 'zen distraction hide',
      run: () => useUi.getState().toggleFocus(),
    },
    // Nothing can be lost: the way back for the sidebar, side panel, status bar, layout and artifact windows.
    ...layoutCommands(),
    {
      // HO2b: the thread's task state (goal, plan, decisions, files, open items, next step) in the side panel.
      id: 'task-state',
      label: 'Open task state',
      icon: 'logs',
      words: 'goal plan decisions files open items next step what was decided where we are',
      when: realThread,
      run: () => useUi.getState().openDrawer('task'),
    },
    {
      // HO2c: the Task tab opens on the resume check for a run that was cut off.
      id: 'resume-run',
      label: 'Resume this run',
      icon: 'play',
      words: 'carry on continue interrupted crashed stopped retry after review check',
      when: realThread && resumable,
      run: () => useUi.getState().openDrawer('task'),
    },
    {
      id: 'notifications',
      label: 'Show notifications',
      icon: 'bell',
      binding: 'center.open',
      run: () => useUi.getState().setCenter(true),
    },
    {
      id: 'activity',
      label: 'Show activity',
      icon: 'pulse',
      binding: 'activity.open',
      run: openActivity,
    },
    {
      id: 'stop-everything',
      label: 'Stop everything',
      icon: 'pulse',
      run: openStopAll,
    },
    {
      id: 'shortcuts',
      label: 'Show keyboard shortcuts',
      icon: 'keyboard',
      binding: 'shortcuts.show',
      run: () => useUi.getState().setShortcuts(true),
    },
    // Admin is gone (ST1b): these open the places that took its pages, by their new names. The ids stay,
    // so a recent command or a chain of your own keeps working.
    {
      id: 'admin',
      label: 'Open Health',
      icon: 'shield',
      binding: 'go.admin',
      words: 'services status admin restart',
      run: goSettings(settingsAt('health')),
    },
    {
      id: 'approvals',
      label: 'Open Approvals',
      icon: 'shield',
      words: 'permission log decisions audit what did the agent do history of approvals',
      run: goSettings(settingsAt('health', 'approvalsLog', { tab: 'approvals' })),
    },
    {
      id: 'traces',
      label: 'Open runs and traces',
      icon: 'tree',
      words: 'trace waterfall why was it slow what happened replay',
      run: goSettings(settingsAt('health', 'traces', { tab: 'traces' })),
    },
    {
      id: 'logs',
      label: 'Go to logs',
      icon: 'logs',
      binding: 'go.logs',
      run: goSettings(settingsAt('health', 'logs', { tab: 'logs' })),
    },
    {
      id: 'diagnostics',
      label: 'Run diagnostics',
      icon: 'factcheck',
      words: 'self-check doctor check my setup copy debug info',
      run: goSettings(settingsAt('health', 'diagnostics')),
    },
    {
      id: 'flows',
      label: 'Open flows',
      icon: 'branch',
      binding: 'go.flows',
      words: 'routing router graph canvas pipeline team models',
      run: go('/flows'),
    },
    {
      id: 'automations',
      label: 'Open automations',
      icon: 'clock',
      binding: 'go.automations',
      words: 'schedule cron jobs backup cleanup reminders',
      run: goSettings(settingsAt('extensions', 'automations')),
    },
    {
      id: 'extensions',
      label: 'Open extensions',
      icon: 'ext',
      words: 'plugins mcp servers tools connect an app token',
      run: goSettings(settingsAt('extensions', 'plugins')),
    },
    {
      id: 'permissions',
      label: 'Open saved permissions',
      icon: 'shield',
      words: 'permissions grants allowed remembered revoke expired preset careful balanced',
      run: goSettings(settingsAt('privacy', 'grants')),
    },
    {
      id: 'memory',
      label: 'Search memory',
      icon: 'memory',
      words: 'notes files inbox history remember',
      run: goSettings(settingsAt('knowledge', 'memory')),
    },
    {
      id: 'models',
      label: 'Open models',
      icon: 'model',
      words: 'providers keys accounts default model routing helper models tiers lineup',
      run: goSettings(settingsAt('models', 'modelsList')),
    },
    {
      id: 'compute',
      label: 'Open compute nodes',
      icon: 'node',
      words: 'gpu runpod pods node ollama vllm cost cap',
      run: goSettings(settingsAt('models', 'nodes')),
    },
    {
      id: 'licence',
      label: 'Open edition and licence',
      icon: 'seal',
      words: 'pro key licence license seat team move to another computer',
      run: goSettings(settingsAt('computer', 'licence')),
    },
    // SR4: no shortcut (nearly every key is taken); these are not steps a chain of your own may use.
    {
      id: 'embed-change',
      label: 'Change meaning search',
      icon: 'search',
      words: 'embedding model meaning semantic multilingual bge ollama re-embed vectors languages',
      noChain: true,
      run: () => {
        useEmbedderFocus.getState().ask();
        void navigate(settingsAt('knowledge', 'embedding'));
      },
    },
    // SR2: no shortcut; they apply to the source open in the viewer.
    {
      id: 'source-replace',
      label: 'Replace file…',
      icon: 'upload',
      words: 'source version new file upload swap',
      when: viewedSource?.kind === 'file',
      noChain: true,
      run: () => viewedSource && pickAndReplace(viewedSource),
    },
    {
      id: 'source-versions',
      label: 'Show versions',
      icon: 'clock',
      words: 'source version history compare changes earlier',
      when: (viewedSource?.versions ?? 0) >= 2,
      noChain: true,
      run: () => viewedSource && useUi.getState().openViewer({ sourceId: viewedSource.id, view: 'versions' }),
    },
    {
      id: 'embed-cancel',
      label: 'Cancel re-embedding',
      icon: 'stop',
      words: 'embedding model meaning stop switch vectors',
      when: embed.cancel,
      noChain: true,
      run: () => void cancelReembed(),
    },
    {
      id: 'embed-resume',
      label: 'Resume re-embedding',
      icon: 'play',
      words: 'embedding model meaning carry on switch vectors',
      when: embed.resume,
      noChain: true,
      run: () => void resumeReembed(),
    },
    {
      id: 'claude-code-sessions',
      label: 'Open Claude Code sessions',
      icon: 'command',
      words: 'claude code sessions terminal cli import sync',
      run: () => openClaudeCodeSessions(),
    },
    {
      id: 'claude-code-import',
      label: 'Import Claude Code sessions',
      icon: 'download',
      words: 'claude code sessions bring in',
      // Only when sessions do not come in by themselves (the default is that they do).
      when: ccStatus?.settings.auto_import === false,
      run: () => openClaudeCodeSessions(),
    },
    {
      id: 'claude-code-sync',
      label: 'Sync this thread from Claude Code',
      icon: 'regenerate',
      words: 'claude code session update new messages',
      when: !!thread?.fromClaudeCode,
      run: () => thread && void syncThread(thread.id),
    },
    {
      id: 'setup',
      label: 'Run setup again',
      icon: 'key',
      words: 'keys providers onboarding',
      run: go('/setup'),
    },
    // The thread on screen
    {
      id: 'pin',
      label: thread?.pinned ? 'Unpin this thread' : 'Pin this thread',
      icon: 'pin',
      when: !!thread,
      run: () => thread && setPinned(thread.id, !thread.pinned),
    },
    {
      id: 'export',
      label: 'Export this thread',
      icon: 'download',
      when: !!threadId,
      run: () => threadId && exportThread(threadId),
    },
    {
      id: 'new-window',
      label: 'Open this thread in a new window',
      icon: 'ext',
      words: 'window tab second copy duplicate side by side',
      when: !!threadId,
      // The same view: the panel tab and the selected message travel in the address.
      run: () => void openInNewWindow(`${window.location.pathname}${window.location.search}`),
    },
    {
      id: 'copy-link',
      label: 'Copy a link to this thread',
      icon: 'link',
      when: !!threadId,
      run: () => {
        // The address as it is, so the side panel tab and the selected message travel with it.
        const view = validateThreadSearch(parseSearch(window.location.search));
        void navigator.clipboard?.writeText(
          threadId ? threadLink(threadId, undefined, view) : window.location.href,
        );
        notify({ level: 'success', title: 'Link copied' });
      },
    },
    {
      id: 'thread-scope',
      label: 'What this thread may use',
      icon: 'shield',
      words: 'scope private local only limits network tools engines',
      when: !!thread,
      run: () => thread && openEditor({ kind: 'scope', level: 'thread', id: thread.id }),
    },
    {
      id: 'thread-instructions',
      label: 'Instructions and persona for this thread',
      icon: 'note',
      words: 'system prompt persona instructions behaviour',
      when: !!thread,
      run: () => thread && openEditor({ kind: 'instructions', level: 'thread', id: thread.id }),
    },
    {
      id: 'thread-packs',
      label: 'Context packs for this thread',
      icon: 'archive',
      words: 'pack packs context attach bundle',
      when: !!thread,
      run: () => thread && openEditor({ kind: 'packs', level: 'thread', id: thread.id, title: thread.title }),
    },
    {
      id: 'project-folder',
      label: 'Set project folder',
      icon: 'folder',
      words: 'project folder directory working lab files path',
      when: !!folderNotebook,
      run: () => folderNotebook && openEditor({ kind: 'project-folder', notebookId: folderNotebook }),
    },
    {
      id: 'terminal-open',
      label: 'Open terminal',
      icon: TERMINAL_ICONS.terminal,
      binding: 'terminal.open',
      words: 'terminal shell console command line powershell bash',
      noChain: true,
      run: toggleTerminal,
    },
    {
      id: 'terminal-new-tab',
      label: 'New terminal tab',
      icon: TERMINAL_ICONS.newShell,
      binding: 'terminal.newTab',
      words: 'terminal shell tab new another console',
      noChain: true,
      run: newTerminalTab,
    },
    {
      id: 'new-claude-code',
      label: 'New Claude Code thread in a folder',
      icon: 'terminal',
      words: 'claude code session folder project start',
      // Always listed: until Claude Code is known to be there, it says why it cannot start one.
      disabled: newClaudeCodeBlocked(ccStatus, cc.isError),
      run: () => openEditor({ kind: 'new-claude-code', notebookId: folderNotebook, cwd: null }),
    },
    {
      id: 'archive',
      label: 'Archive this thread',
      icon: 'archive',
      destructive: true,
      when: !!thread,
      run: () => {
        if (!thread) return;
        void setArchived(thread.id, true, thread.title);
        void navigate({ to: '/' });
      },
    },
    {
      id: 'delete',
      label: 'Delete this thread',
      icon: 'trash',
      destructive: true,
      when: !!thread,
      run: () => thread && deleteThread(thread.id, thread.title, () => void navigate({ to: '/' })),
    },
    {
      id: 'recently-deleted',
      label: 'Open Recently deleted',
      icon: 'trash',
      words: 'trash deleted restore undelete bring back notebooks notes sources threads 30 days',
      run: goSettings(settingsAt('computer', 'trash')),
    },
    {
      id: 'tree',
      label: 'Show the branch tree',
      icon: 'tree',
      binding: 'go.tree',
      when: !!threadId,
      run: () => useBranchLayer.getState().setFull(true),
    },
    {
      id: 'tree-panel',
      label: 'Show the branch tree beside the thread',
      icon: 'panelRight',
      binding: 'drawer.tree',
      when: !!threadId,
      run: () => useUi.getState().openDrawer('tree'),
    },
    {
      id: 'compact',
      label: 'Compact this branch',
      icon: 'zap',
      words: 'context summary shorten tokens full',
      when: !!threadId && !useUi.getState().demo,
      run: () => threadId && void compactNow(threadId),
    },
    // Tours. A stopped one is offered here and in Help, never as a pop-up (H4).
    ...Object.values(TOURS)
      .filter((t) => tourProgress[t.id] !== undefined)
      .map((t) => ({
        id: `tour-continue-${t.id}`,
        label: `Continue the tour where you left off: ${t.title}`,
        icon: 'play' as IconName,
        words: 'resume tour guide walkthrough carry on',
        run: () => startTour(t.id, tourProgress[t.id] ?? 0),
      })),
    ...Object.values(TOURS).map((t) => ({
      id: `tour-${t.id}`,
      label: `Tour: ${t.title}`,
      icon: 'play' as IconName,
      words: 'learn guide walkthrough',
      run: () => startTour(t.id),
    })),
  ];
  // KP1 (Pro): each built-in command is a step a chain of your own may use. The chain runs the very
  // functions above, so Undo, the Trash, scope and permissions are the ones each action always has.
  const chainActions: ChainAction[] = builtIn
    .filter((c) => !c.noChain && !NOT_CHAIN_STEPS.has(c.id) && !c.id.startsWith('tour-'))
    .map((c) => ({
      id: c.id,
      label: c.label,
      ...(c.destructive && { destructive: true }),
      ...(c.when === false && { unavailable: 'it does not apply to what is open' }),
      ...(c.when !== false && c.disabled && { unavailable: c.disabled }),
      run: c.run,
    }));
  const flowName = (id: string) =>
    flows.data ? (flows.data.find((f) => f.id === id)?.name ?? null) : undefined;
  const runYours = async (c: (typeof mine.commands)[number]) => {
    if (c.kind === 'chain') {
      const r = await runChain(c.steps, (id) => chainActions.find((a) => a.id === id));
      notify({ level: r.ok ? 'success' : 'error', ...chainSaid(c.name, r, c.steps.length) });
      return;
    }
    const problem = (p: keyof typeof FLOW_PROBLEM_WORDS) =>
      notify({ level: 'warn', ...FLOW_PROBLEM_WORDS[p](c.name, flowName(c.flow_id ?? '') ?? '') });
    if (flowName(c.flow_id ?? '') === null) return problem('flow_missing');
    let text: string | null = null;
    if (c.flow_target === 'thread' && threadId) {
      const t = await queryClient.fetchQuery(threadQuery(threadId)).catch(() => undefined);
      text = t
        ? threadTranscript(
            t.title,
            t.messages.map((m) => ({ role: m.role, text: partsText(m.parts) })),
          )
        : '';
    }
    const input = flowInput(c, { selection: selected.current.text, thread: text });
    if ('problem' in input) return problem(input.problem);
    // A new thread, in the notebook the command belongs to, so the answer never lands in a thread you did not choose.
    const created = await createThread(null, c.notebook_id ?? thread?.notebookId ?? null);
    if (!created) return;
    if (await sendMessage({ threadId: created, parentId: null, text: input.text, flowId: c.flow_id }))
      void navigate({ to: '/t/$threadId', params: { threadId: created } });
  };
  const yours: Cmd[] = mine.commands
    .filter((c) => commandInScope(c, thread?.notebookId))
    .map((c) => ({
      id: `your-${c.id}`,
      label: c.name,
      icon: c.kind === 'flow' ? 'branch' : 'command',
      words: 'your own command custom',
      meta: describeCommand(c, (id) => chainActions.find((a) => a.id === id)?.label, flowName),
      run: () => runYours(c),
    }));
  const allCommands: Cmd[] = [...builtIn, ...yours];
  const commands = allCommands.filter((c) => c.when !== false);

  // K2a: one verb list. The registry's actions with no object (the terminal, moving about the window,
  // the tiler's layout commands when they land) join the palette's own, with no two rows for one thing.
  const verbs = mergeVerbs(commands, ALL_ACTIONS);
  const verbById = (id: string) => verbs.find((v) => v.ids.includes(id) && v.when !== false && !v.disabled);

  /* ---- what is in view ---------------------------------------------------------- */

  const privacy = useSignal('privacy');
  const privateHere = !!privacy?.private;
  const coreAway = useConnection((s) => s.status === 'offline');
  const counts = useMemo(() => (open ? readCounts() : {}), [open]);
  const notebookList = notebooks.data ?? [];
  const threadList = threads.data ?? [];
  const listing = Object.keys(filters).length > 0;

  /* ---- Now --------------------------------------------------------------------------- */

  const empty = scope === 'all' && !typed && !listing;
  const approvals = useApprovals().data ?? [];
  const agents = useSignal('agents.working')?.count ?? 0;
  const spendSignal = useSignal('spend');
  const today = useUsageReport('day', { enabled: open && empty && !sampleData }).data;
  const planLimits = usePlanLimits({ enabled: open && empty && !sampleData }).data;
  const history = useCommandHistory();
  const failure = useMemo(() => (history.length ? lastFailure() : null), [history]);
  const nowList: NowRow[] = useMemo(() => {
    const session =
      planLimits?.available !== false ? planLimits?.windows.find((w) => w.percent !== null) : undefined;
    return nowRows({
      approvals: approvals.length,
      firstApproval: approvals[0]?.id ?? null,
      agents,
      todayUsd: today ? today.totals.cost_usd : null,
      limitUsd:
        spendSignal?.hard_limit_cents != null
          ? spendSignal.hard_limit_cents / 100
          : spendSignal?.soft_limit_cents != null
            ? spendSignal.soft_limit_cents / 100
            : null,
      plan: session ? { label: 'Claude plan', percent: session.percent ?? 0 } : null,
      threads: threadList.map((t) => ({
        id: t.id,
        title: t.title,
        updatedAt: t.updatedAt,
        notebookId: t.notebookId,
      })),
      failure,
    });
  }, [approvals, agents, today, planLimits, spendSignal, threadList, failure]);
  // What Enter on a Now row does.
  const nowRun: Record<string, () => void> = {
    'now approvals': () => useUi.getState().setApproval(true, approvals[0]?.id ?? null),
    'now agents': openActivity,
    'now terminal-failure': openTerminal,
    'now spend': () => void navigate(settingsAt('models', 'planLimits') as never),
  };

  /* ---- the rows this window already holds ------------------------------------------- */

  const commandItems: KItem[] = verbs
    .filter((c) => c.when !== false)
    .map((c) => ({
      key: `command ${c.id}`,
      section: 'commands',
      title: c.label,
      ...(c.words ? { words: c.words } : {}),
      icon: c.icon,
      ...(c.binding ? { binding: c.binding } : {}),
      ...(c.disabled ? { disabled: c.disabled } : {}),
      ...(c.meta ? { meta: c.meta } : {}),
      ...(c.destructive ? { destructive: true } : {}),
      learn: `command:${c.id}`,
      run: c.run,
    }));

  const threadItems: KItem[] = threadList
    .filter((t) => passes(t, filters))
    .map((t) => ({
      key: `thread ${t.id}`,
      section: 'threads',
      title: t.title,
      words: `thread ${(t.tags ?? []).map((x) => `#${x} ${x}`).join(' ')}`,
      ...(t.tags?.length ? { meta: t.tags.map((x) => `#${x}`).join(' ') } : {}),
      icon: t.pinned ? 'pin' : 'thread',
      notebookId: t.notebookId,
      at: t.updatedAt,
      learn: `thread:${t.id}`,
      go: { to: '/t/$threadId', params: { threadId: t.id } },
    }));

  const notebookItems: KItem[] = notebookList.map((n) => ({
    key: `notebook ${n.id}`,
    section: 'notebooks',
    title: n.title,
    words: 'notebook',
    icon: 'notebook',
    hue: (n.color as Hue) ?? 'chalk',
    meta: `${n.sources} ${n.sources === 1 ? 'source' : 'sources'}`,
    learn: `notebook:${n.id}`,
    go: { to: '/n/$notebookId', params: { notebookId: n.id } },
  }));

  const chooseModelRow = (e: (typeof modelRows.sections)[number]['items'][number]) => () => {
    if (!e.model) {
      if (threadId) chooseInClaudeCodeThread(threadId, e);
      return;
    }
    const m = e.model;
    if (threadId) void chooseModel(m, threadId);
    else {
      void chooseModel(m);
      if (!m.status || m.status === 'ready')
        notify({ level: 'success', title: `New threads use ${m.name}`, body: 'Change it any time with M.' });
    }
  };
  const modelItem = (e: (typeof modelRows.sections)[number]['items'][number]): KItem => {
    const w = warmOf(e);
    return {
      key: `model ${e.id}`,
      section: 'models',
      title: e.name,
      words: `model ${e.badge} ${e.model?.provider ?? ''}`,
      hue: e.hue,
      icon: 'model',
      meta:
        e.disabled ??
        (e.model?.offline
          ? 'Test model · no AI'
          : [e.note ?? e.model?.provider ?? '', modelRows.also.has(e.id) ? 'also via OpenRouter' : '']
              .filter(Boolean)
              .join(' · ')),
      ...(e.disabled ? { disabled: e.disabled } : {}),
      ...(e.model?.status && e.model.status !== 'ready' ? { unavailable: true } : {}),
      ...(e.current ? { current: true } : {}),
      learn: `model:${e.id}`,
      trail: (
        <>
          {w ? <WarmMark warm={w} /> : null}
          <span className="model-badge" data-kind={e.kind} {...(e.badgeTitle && { title: e.badgeTitle })}>
            {e.badge}
          </span>
        </>
      ),
      run: chooseModelRow(e),
    };
  };
  const modelItems: KItem[] = modelRows.sections.flatMap((s) => s.items.map(modelItem));
  // FX1: "Answer with <flow>" for the thread on screen, found from the plain box too.
  const flowAnswerItems: KItem[] =
    realThread && threadId
      ? answerFlows.map((f) => {
          const off = answering?.paused?.id === f.id;
          return {
            key: `flow-answer ${f.id}`,
            section: 'models',
            title: `Answer with ${f.name}`,
            words: 'flow answer routing',
            icon: 'tree',
            meta: [flowSource(f, answerNotebook), off ? 'paused here' : ''].filter(Boolean).join(' · '),
            ...(answering?.flow?.id === f.id ? { current: true } : {}),
            run: () => void setThreadFlow(threadId, { flow_id: off ? null : f.id }),
          };
        })
      : [];

  const changeInPlace = (def: SettingDef) => {
    if (def.kind === 'opens') return;
    const { group, patch } = nextState(prefs, def);
    setPref(group, patch as never);
    setSaid(announceChange(def, usePrefs.getState().prefs));
  };
  const settingItems: KItem[] = SETTINGS_INDEX.map((def) => {
    const state = stateWords(prefs, def);
    return {
      key: `setting ${def.key}`,
      section: 'settings',
      title: def.label,
      words: `${def.words} ${def.group} setting`,
      icon: 'settings',
      ...(state ? { state } : {}),
      meta: def.groupLabel,
      learn: `setting:${def.key}`,
      ...(def.kind !== 'opens'
        ? { stays: true, run: () => changeInPlace(def) }
        : {
            go: (opensAt(def) ?? { to: '/settings/$group', params: { group: def.group } }) as never,
            ...(def.row === 'embedder' ? { run: () => useEmbedderFocus.getState().ask() } : {}),
          }),
    };
  });

  const guideItems: KItem[] = helpHits.map((a) => ({
    key: `help ${a.id}`,
    section: 'guide',
    title: a.title,
    words: `${a.summary} ${a.keywords ?? ''}`,
    snippet: a.summary,
    icon: 'book',
    fixed: true,
    run: () => useUi.getState().setHelp(true, a.id),
  }));

  const terminalItems: KItem[] = history
    .filter((r) => r.command)
    .slice(-60)
    .reverse()
    .map((r) => ({
      key: `terminal ${r.id}`,
      section: 'terminal',
      title: r.command as string,
      words: 'terminal command shell',
      meta: `${describeBlock({ state: r.endedAt === null ? 'run' : r.code ? 'fail' : 'ok', code: r.code, ms: r.ms })}${r.agent ? ' · agent' : ''}`,
      icon: 'terminal',
      run: () => {
        void navigator.clipboard?.writeText(r.command ?? '');
        openTerminal();
        notify({ level: 'info', title: 'Command copied', body: 'Paste it in the terminal to run it again.' });
      },
    }));

  /* ---- the providers that ask Core -------------------------------------------------- */

  const providerCtx: ProviderCtx = {
    scope,
    messageFilter: filterQuery(filters),
    notebookId: folderNotebook,
    privateNotebook: privateHere,
    demo: sampleData,
    notebooks: notebookList.map((n) => ({ id: n.id, title: n.title })),
  };
  const remote = useProviders(CORE_PROVIDERS, query, scope, providerCtx, {
    enabled: open && !panel && !naming,
    coreAway,
  });

  /* ---- tools (their own chunk), commands, the guide's answer, trigger words ----------- */

  const toolQuery =
    scope === 'all' || scope === 'commands' || scope === 'cost'
      ? query
      : scope === 'tags' && /^([0-9a-f]{3}|[0-9a-f]{6})(\s+on\s+.+)?$/i.test(query.trim())
        ? `#${query.trim()}`
        : '';
  const { toolAnswers, stopTimers } = useToolAnswers(open, toolQuery, query, modelViews);

  const threadNow = thread ? thread.id : null;
  const threadTitle = thread ? thread.title : null;
  const planRead: Plan | null = useMemo(() => {
    if (!open || !typed || (scope !== 'all' && scope !== 'commands')) return null;
    const grammarCtx: GrammarCtx = {
      notebooks: notebookList,
      threads: threadList,
      thread: threadNow ? { id: threadNow, title: threadTitle ?? '' } : null,
    };
    return parsePlan(query, grammarCtx);
  }, [open, scope, query, typed, notebookList, threadList, threadNow, threadTitle]);
  // K4a: commands and chains: the preview says what decides each step and what it asks; a mark of friction
  // (hold, or type its name) is honoured alone and in every step of a chain.
  const kcmd = useRun({
    open,
    close,
    navigate: (g) => void navigate(g as never),
    verbById,
    find: (step) => {
      setScope('all');
      setFilters(step.filter);
      setText(step.query);
      setSaid(`Find ${step.query || 'everything'}.`);
    },
    threads: threadList,
    notebooks: notebookList,
    thread: threadNow ? { id: threadNow, title: threadTitle ?? '' } : null,
    friction: prefs.keyboard.friction ?? {},
    verbs,
  });
  const chainRow = open && typed && (scope === 'all' || scope === 'commands') ? kcmd.chainItem(query) : null;
  const plan = chainRow ? null : planRead;
  // A plan that only looks through everything for the words ("where is ...") does not stop a question being asked.
  const bareFind = isBareFind(plan);
  const asking = scope === 'ask' || (scope === 'all' && isQuestion(query) && (!plan || bareFind));
  // guideIn is in the list on purpose: the lazy chapters arriving is a reason to answer again.
  const guideAnswer = useMemo(
    () => (open && asking && typed && guideIn && guideLoaded() ? answerFromGuide(query) : null),
    [open, asking, typed, query, guideIn],
  );
  useEffect(() => {
    if (open && asking && typed) void loadGuide().catch(() => undefined);
  }, [open, asking, typed]);

  // K4a: answers in place; nothing asked until Enter; notebook and thread read only once switched on.
  const ask = useAsk({ notebookId: folderNotebook, threadId, open, demo: sampleData });
  /* ---- everything, ranked ---------------------------------------------------------------- */

  const local: KItem[] = [
    ...(show('commands') ? commandItems : []),
    ...(show('threads') && (scope === 'all' || (scope === 'tags' && typed)) ? threadItems : []),
    ...(show('notebooks') ? notebookItems : []),
    ...(show('models') && scope !== 'models' ? [...flowAnswerItems, ...modelItems] : []),
    ...(show('settings') ? settingItems : []),
    ...(show('guide') ? guideItems : []),
    ...(scope === 'all' ? terminalItems : []),
  ];
  const all: KItem[] = [...local, ...remote.items.filter((i) => show(i.section))];
  // The Answer row is first for what reads as a question, unless one of your own things matches most of the words
  // (adaptive bar: a generic confidence rule, never a phrase list).
  const askAll =
    open &&
    scope === 'all' &&
    typed &&
    (!plan || (bareFind && isQuestion(query))) &&
    !chainRow &&
    !toolAnswers.length &&
    !ask.active
      ? ask.rows(query, {
          notebook: notebookList.find((n) => n.id === folderNotebook)?.title ?? null,
          thread: thread?.title ?? null,
          privateHere,
        })
      : [];
  const scoped = scope !== 'all';
  // Ranked every render: the rows are rebuilt every render anyway, and a thousand rows rank in a few ms.
  const ranking = rank(all, {
    query: scope === 'tags' ? query.replace(/^#/, '') : query,
    notebookId: folderNotebook,
    counts,
    scoped,
  });
  // Only what is drawn can come first: an own thing that matches most of the words, and that the ranking shows.
  // Then that match is the row to press, and the Answer row steps aside (typing "ask ..." always asks).
  const askLate =
    askAll.length > 0 &&
    !/^ask\s/i.test(query.trim()) &&
    strongOwnMatch(query, [...ranking.top, ...ranking.sections.flatMap((s) => s.items)]);
  const askRows = askLate ? [] : askAll;
  // The plan row leads, except a bare find beside an Answer row: then it sits under the Answer row.
  const planFirst = !!plan && !(bareFind && askRows.length > 0);

  const triggerKey = typed ? triggerFor(prefs.keyboard.triggers ?? {}, query) : null;
  const triggered = triggerKey
    ? all.find((i) => i.learn === triggerKey || i.key === triggerKey.replace(':', ' '))
    : undefined;

  /* ---- choosing ---------------------------------------------------------------------------- */

  const choose = (item: KItem) => {
    if (item.disabled) return;
    // A command you marked asks for a hold or its name first; the chain machine asks it.
    if (item.key.startsWith('command ') && kcmd.guardVerb(item.key.slice(8), item.title)) return;
    if (item.destructive && confirm !== item.key) {
      setConfirm(item.key);
      setSaid(`${item.title}. Press Enter again to confirm.`);
      return;
    }
    setConfirm(null);
    if (item.learn) {
      learn(item.learn, folderNotebook);
      const m = /^(thread|notebook|command):/.exec(item.learn);
      if (m) recordUse(item.learn, { label: item.title, kind: m[1] as Use['kind'] });
    }
    const stays = !!item.stays || keepOpen.current;
    keepOpen.current = false;
    if (!stays) close();
    if (item.go) void navigate(item.go as never);
    item.run?.();
  };

  const toolItem = (a: ToolAnswer, i: number): KItem => ({
    key: `tool ${a.tool} ${i}`,
    section: 'answer',
    title: a.title,
    icon: a.tool === 'timer' ? 'clock' : a.tool === 'colour' ? 'paint' : a.tool === 'cost' ? 'value' : 'zap',
    fixed: true,
    ...(a.problem ? { unavailable: true } : {}),
    stays: !a.action,
    run: () => {
      if (a.action) {
        a.action.run();
        notify({ level: 'success', title: a.title, body: 'Started. It ends with a notice here.' });
        return;
      }
      if (a.copy !== undefined) {
        void navigator.clipboard?.writeText(a.copy);
        setSaid(`Copied ${a.copy.length > 60 ? 'the answer' : a.copy}.`);
      }
    },
  });

  /* ---- telling a screen reader how many ------------------------------------------------- */

  const [countSaid, setCountSaid] = useState('');
  const countNow = ranking.count + toolAnswers.length + (plan ? 1 : 0);
  const firstTitle = ranking.top[0]?.title ?? ranking.sections[0]?.items[0]?.title ?? '';
  useEffect(() => {
    if (!open || !typed || remote.pending) return;
    const t = setTimeout(() => {
      setCountSaid(
        countNow === 0
          ? 'No results.'
          : `${countNow} ${countNow === 1 ? 'result' : 'results'}.${firstTitle ? ` First: ${firstTitle}.` : ''}`,
      );
    }, 450);
    return () => clearTimeout(t);
  }, [open, typed, remote.pending, countNow, firstTitle]);

  /* ---- the action panel and trigger words ----------------------------------------------- */

  const targetDef = (t: Target | null): SettingDef | undefined =>
    t?.kind === 'setting' ? settingByKey(t.id) : undefined;
  const titleOf = (t: Target): string => {
    if (t.kind === 'thread') return threads.data?.find((x) => x.id === t.id)?.title ?? 'Thread';
    if (t.kind === 'notebook') return notebooks.data?.find((x) => x.id === t.id)?.title ?? 'Notebook';
    if (t.kind === 'model') return modelViews.find((x) => x.id === t.id)?.name ?? 'Model';
    if (t.kind === 'command') return verbs.find((v) => v.id === t.id)?.label ?? 'Command';
    return targetDef(t)?.label ?? 'Result';
  };
  const triggerAction = (t: Target): PanelAction => ({
    id: 'trigger-word',
    label: 'Give this a trigger word…',
    icon: 'key',
    hint: 'Type it in Keystone to open this',
    keepOpen: true,
    run: () => {
      setPanel(null);
      setTriggerDraft('');
      setNaming({ key: `${t.kind}:${t.id}`, title: titleOf(t) });
    },
  });
  const openPanel = () => {
    // The highlight cmdk holds, if that row is still drawn; else the first row (a new scope redrew the list).
    // Found through the dialog's tour hook, not a look class: UO1e's surface dropped `.keystone`, and Tab found nothing.
    const drawn = (v: string) =>
      [...document.querySelectorAll<HTMLElement>(`${PALETTE_ROOT} [cmdk-item]`)].some(
        (el) => el.dataset.value === v,
      );
    const first =
      document.querySelector<HTMLElement>(`${PALETTE_ROOT} [cmdk-list] [cmdk-item]`)?.dataset.value ?? '';
    const target = targetOf(highlighted && drawn(highlighted) ? highlighted : first);
    if (!target) {
      setSaid('No other actions for this result. Enter does its one thing.');
      return;
    }
    setSaid('');
    setPanel({ target, title: titleOf(target) });
  };
  const panelActions: PanelAction[] = panel
    ? [
        ...actionsFor(panel.target, actionDeps, targetDef(panel.target)),
        triggerAction(panel.target),
        ...(panel.target.kind === 'command'
          ? frictionActions(
              prefs.keyboard.friction,
              panel.target.id,
              panel.title,
              (friction) => setPref('keyboard', { friction }),
              setSaid,
            )
          : []),
      ]
    : [];
  const triggers = prefs.keyboard.triggers ?? {};
  const triggerError =
    naming && triggerDraft.trim() ? triggerProblem(triggerDraft, triggers, naming.key) : null;
  const saveTrigger = () => {
    if (!naming) return;
    const problem = triggerProblem(triggerDraft, triggers, naming.key);
    if (problem) {
      setSaid(problem);
      return;
    }
    setPref('keyboard', { triggers: withTrigger(triggers, triggerDraft, naming.key) });
    setSaid(`“${triggerDraft.trim()}” now opens ${naming.title}.`);
    setNaming(null);
  };

  /* ---- drawing ---------------------------------------------------------------------------- */

  const recent = Object.entries(uses)
    .sort((a, b) => score(b[1]) - score(a[1]))
    .slice(0, 5);
  const chip = chipOf(scope);
  const chips = visiblePrefixes({ web: webOn });
  // Filters is offered for a search of everything that has words to narrow (the same test the old funnel used).
  const filtersAvailable =
    scope === 'all' && (listing || (query.trim().length >= 3 && !plan && !toolAnswers.length));
  const placeholder = chip?.placeholder ?? PLACEHOLDER_ALL;
  const answersShown =
    !!plan ||
    !!chainRow ||
    toolAnswers.length > 0 ||
    !!guideAnswer ||
    !!triggered ||
    stopTimers.length > 0 ||
    askRows.length > 0;
  // An answer that lands after typing (a tool's, from its chunk) takes the highlight, unless you moved it yourself.
  const firstAnswer = triggered
    ? `trigger ${triggered.key}`
    : chainRow
      ? 'chain preview'
      : plan?.question
        ? 'plan choice 0'
        : planFirst
          ? 'plan'
          : toolAnswers[0]
            ? `tool ${toolAnswers[0].tool} 0`
            : stopTimers[0]
              ? `timer ${stopTimers[0].id}`
              : guideAnswer && !askRows.length
                ? guideAnswer.kind === 'answer'
                  ? 'guide-answer'
                  : 'guide-none'
                : '';
  const planRow = () => {
    if (!plan) return null;
    const it = kcmd.planItem(plan, 'plan');
    const hint = it.disabled ? undefined : plan.destructive ? 'Enter, then Enter again' : 'Enter runs it';
    return (
      <AnswerRow
        item={it}
        onChoose={choose}
        detail={plan.note ? `${plan.note} ${it.meta}` : it.meta}
        confirming={confirm === it.key}
        hint={hint}
      />
    );
  };
  // A layout effect: the highlight is on the answer in the frame the answer appears, not one frame after.
  useLayoutEffect(() => {
    if (firstAnswer && !moved.current) setHighlighted(firstAnswer);
  }, [firstAnswer]);
  // The results follow the key (useDeferredValue above), but cmdk picks the first row when the key lands, before
  // the new rows exist. Once they are drawn the highlight goes to the first of them, as it did when the two came
  // together, unless an arrow key moved it since; and it never stays on a row that is no longer there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is the results for this query arriving that matters
  useLayoutEffect(() => {
    if (!open || panel || naming || ask.active || kcmd.active) return;
    const rows = [
      ...document.querySelectorAll<HTMLElement>(
        `${PALETTE_ROOT} [cmdk-list] [cmdk-item]:not([aria-disabled="true"])`,
      ),
    ];
    const here = rows.some((el) => el.dataset.value === highlighted);
    const first = rows[0]?.dataset.value;
    if (first && (!here || !moved.current)) onHighlight(first);
  }, [open, query, scope]);
  // A row that looks the same as before is not drawn again (keystone/Rows.tsx), so it may hold a handler from
  // an older render. What is chosen is looked up by its key among the rows of the latest render instead.
  const drawn = new Map<string, KItem>();
  const latest = useRef({ choose, drawn });
  useLayoutEffect(() => {
    latest.current = { choose, drawn };
  });
  const chooseRow = useCallback((item: KItem) => {
    const now = latest.current;
    now.choose(now.drawn.get(item.key) ?? item);
  }, []);
  const rowOf = (item: KItem, i: number, list: readonly KItem[]) => {
    drawn.set(item.key, item);
    return (
      <Row
        key={item.key}
        item={item}
        onChoose={chooseRow}
        confirming={confirm === item.key}
        sameGroup={!!item.group && list[i - 1]?.group === item.group}
      />
    );
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={(o) => (o ? openPalette() : close())}>
        <Dialog.Portal>
          <Dialog.Overlay className={COMMAND_SCRIM} />
          <Dialog.Content
            bare
            // The command surface (UO1e): its panel is inside; in Pro a gilt hairline along its top edge.
            className={commandClass()}
            aria-describedby={undefined}
            data-tour-target="palette-dialog"
            data-private={privateHere || undefined}
            // Escape in the action panel or the naming goes back to the results; then the chip; then it closes.
            onEscapeKeyDown={(e) => {
              if (ask.active || kcmd.active) {
                e.preventDefault();
                ask.reset();
                kcmd.cancel();
              } else if (panel) {
                e.preventDefault();
                setPanel(null);
              } else if (naming) {
                e.preventDefault();
                setNaming(null);
              } else if (confirm) {
                e.preventDefault();
                setConfirm(null);
              } else if (listing) {
                e.preventDefault();
                setFilters({});
              }
            }}
            onKeyDownCapture={(e) => {
              if (panel || naming || ask.active || kcmd.active) return;
              if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key))
                moved.current = true;
              const ctrlEnter = e.key === 'Enter' && (e.ctrlKey || e.metaKey);
              if ((e.key === 'Tab' && !e.shiftKey) || ctrlEnter) {
                e.preventDefault();
                e.stopPropagation();
                openPanel();
              } else if (e.key === 'Enter' && e.shiftKey) {
                keepOpen.current = true;
                // If cmdk finds nothing to select, the flag must not leak into the next Enter.
                setTimeout(() => {
                  keepOpen.current = false;
                }, 0);
              }
            }}
          >
            <CommandPanel pro={pro.full} className={gilt(pro.full, 'pro-gilt-edge').trim() || undefined}>
              <Dialog.Title bare className="sr-only">
                Keystone: search and commands
              </Dialog.Title>
              <p className="sr-only" role="status" aria-live="polite">
                {said}
              </p>
              <p className="sr-only" role="status" aria-live="polite">
                {countSaid}
              </p>
              {ask.active ? (
                <AnswerView {...ask.viewProps(close, (g) => navigate(g as never))} />
              ) : kcmd.run ? (
                <RunView run={kcmd.run} title={kcmd.title} onClose={kcmd.cancel} />
              ) : panel ? (
                <ActionPanel
                  title={panel.title}
                  actions={panelActions}
                  onBack={() => setPanel(null)}
                  onChosen={(a) => {
                    if (a.keepOpen) {
                      if (a.id !== 'trigger-word') setSaid(`${a.label} chosen.`);
                      return;
                    }
                    close();
                  }}
                />
              ) : naming ? (
                <form
                  className="keystone__naming"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveTrigger();
                  }}
                >
                  <label className="keystone__naming-label" htmlFor="keystone-trigger">
                    A trigger word for {naming.title}
                  </label>
                  <CommandInputRow icon={<Icon name="key" />}>
                    <input
                      id="keystone-trigger"
                      // biome-ignore lint/a11y/noAutofocus: the form exists only to take this word
                      autoFocus
                      value={triggerDraft}
                      maxLength={40}
                      placeholder="One or two words, such as tt"
                      aria-invalid={triggerError ? true : undefined}
                      aria-describedby="keystone-trigger-help"
                      onChange={(e) => setTriggerDraft(e.target.value)}
                    />
                  </CommandInputRow>
                  <p
                    id="keystone-trigger-help"
                    className={triggerError ? 'keystone__naming-error' : 'mute keystone__naming-help'}
                  >
                    {triggerError ??
                      'Enter saves it. Esc goes back. Settings › Accessibility and keyboard lists them all.'}
                  </p>
                </form>
              ) : (
                <Command
                  label="Keystone"
                  shouldFilter={false}
                  loop
                  // cmdk reports a highlight only to a list whose value is held here.
                  value={highlighted}
                  onValueChange={onHighlight}
                >
                  <CommandInputRow
                    icon={<Icon name="search" />}
                    scope={chip ? chip.label : undefined}
                    onClearScope={() => setScope('all')}
                    busy={remote.pending}
                    end={
                      filtersAvailable ? (
                        <CommandChip
                          label="Filters"
                          icon={<Icon name="filter" size={13} />}
                          count={Object.keys(filters).length}
                          aria-expanded={filtersOpen}
                          onClick={() => setFiltersOpen((o) => !o)}
                        />
                      ) : null
                    }
                  >
                    <Command.Input
                      value={text}
                      onValueChange={onType}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && scope !== 'all' && text === '') {
                          e.preventDefault();
                          setScope('all');
                        }
                      }}
                      placeholder={placeholder}
                      aria-describedby="keystone-prefixes"
                      data-tour="keystone-input"
                    />
                  </CommandInputRow>
                  <p id="keystone-prefixes" className="sr-only">
                    Start with {chips.map((p) => `${p.char} for ${p.label.toLowerCase()}`).join(', ')}.
                  </p>
                  {scope === 'all' && !typed && !listing ? (
                    <div className="keystone__chips" aria-hidden="true">
                      {chips.map((p) => (
                        <button
                          key={p.char}
                          type="button"
                          tabIndex={-1}
                          className="keystone__chip"
                          onClick={() => {
                            setScope(p.scope);
                            setText('');
                          }}
                        >
                          <kbd>{p.char}</kbd>
                          {p.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {filtersAvailable && filtersOpen ? (
                    <div className="ap-cmd__filterbar">
                      <SearchFilters value={filters} onChange={setFilters} />
                    </div>
                  ) : null}
                  <Command.List
                    className="ap-cmd__list"
                    onPointerMove={() => {
                      moved.current = true;
                    }}
                  >
                    <Command.Empty className="ap-cmd__empty">
                      {remote.pending ? (
                        <CommandNote kind="loading">Searching…</CommandNote>
                      ) : (
                        <CommandNote kind="none">
                          {coreAway
                            ? 'Nothing here matches, and NVX Ancile’s core is away, so messages and sources were not searched.'
                            : 'Nothing matches. Try fewer words, or ? to ask about NVX Ancile.'}
                        </CommandNote>
                      )}
                    </Command.Empty>

                    {answersShown ? (
                      <Command.Group heading={SECTION_LABEL.answer}>
                        {triggered ? (
                          <Row
                            item={{
                              ...triggered,
                              key: `trigger ${triggered.key}`,
                              meta: 'Your trigger word',
                            }}
                            onChoose={() => choose(triggered)}
                          />
                        ) : null}
                        {chainRow ? (
                          <ChainRow item={chainRow} views={kcmd.chainSteps(query)} onChoose={choose} />
                        ) : null}
                        {plan?.question
                          ? [
                              <AnswerRow
                                key="question"
                                item={{
                                  key: 'plan question',
                                  section: 'answer',
                                  title: plan.question.prompt,
                                  icon: 'question',
                                  fixed: true,
                                }}
                                onChoose={() => undefined}
                                hint="Choose one below"
                              />,
                              ...plan.question.choices.map((c, i) => {
                                const it = kcmd.planItem(c.plan, `plan choice ${i}`);
                                return (
                                  <Row
                                    key={it.key}
                                    item={{ ...it, title: c.label, meta: c.kind }}
                                    onChoose={choose}
                                  />
                                );
                              }),
                            ]
                          : planFirst
                            ? planRow()
                            : null}
                        {toolAnswers.map((a, i) => {
                          const it = toolItem(a, i);
                          return (
                            <AnswerRow
                              key={it.key}
                              item={it}
                              onChoose={choose}
                              detail={a.detail}
                              swatches={a.swatches}
                              hint={
                                a.action
                                  ? `Enter: ${a.action.label.toLowerCase()}`
                                  : a.copy !== undefined
                                    ? 'Enter copies'
                                    : undefined
                              }
                            />
                          );
                        })}
                        {stopTimers.map((t) => (
                          <AnswerRow
                            key={`timer ${t.id}`}
                            item={{
                              key: `timer ${t.id}`,
                              section: 'answer',
                              title: t.title,
                              icon: 'clock',
                              fixed: true,
                              run: t.stop,
                            }}
                            onChoose={choose}
                            detail={t.detail}
                            hint="Enter stops it"
                          />
                        ))}
                        {/* The Answer row is first (the model decides, with tools); guide passages and the rest are rows below it. */}
                        {askRows.map((it) => (
                          <AnswerRow
                            key={it.key}
                            item={it}
                            onChoose={choose}
                            detail={it.meta}
                            hint={it.state ?? 'Enter answers'}
                          />
                        ))}
                        {plan && !plan.question && !planFirst ? planRow() : null}
                        {/* 25 Nov: "the guide has no answer" sat above the Answer row and did nothing on Enter; it shows only when nothing else can answer. */}
                        {guideAnswer && (guideAnswer.kind === 'answer' || askRows.length === 0) ? (
                          <GuideAnswerRows
                            answer={guideAnswer}
                            onOpen={(url, id) => {
                              close();
                              // The citation's section is the link's hash: the guide opens there ("article#section").
                              const section = url.split('#')[1];
                              useUi.getState().setHelp(true, section ? `${id}#${section}` : id);
                            }}
                          />
                        ) : null}
                      </Command.Group>
                    ) : null}

                    {empty && nowList.length > 0 ? (
                      <Command.Group heading={SECTION_LABEL.now}>
                        {nowList.map((r) => (
                          <Row
                            key={r.key}
                            item={nowRun[r.key] ? { ...r, run: nowRun[r.key] } : r}
                            onChoose={choose}
                            claim={r.claim}
                          />
                        ))}
                      </Command.Group>
                    ) : null}

                    {empty && recent.length > 0 ? (
                      <Command.Group heading="Recent">
                        {recent.map(([key, u]) => {
                          const [kind, id] = key.split(':') as [Use['kind'], string];
                          const cmd =
                            kind === 'command'
                              ? verbs.find((c) => c.id === id && c.when !== false)
                              : undefined;
                          if (kind === 'command' && (!cmd || cmd.disabled)) return null;
                          // Now already lists the last three threads.
                          if (kind === 'thread' && nowList.some((r) => r.key === `thread ${id} now`))
                            return null;
                          return (
                            <Command.Item
                              key={`recent-${key}`}
                              value={`recent ${key} ${u.label}`}
                              onSelect={() =>
                                run(
                                  () => {
                                    if (cmd) cmd.run();
                                    else if (kind === 'thread')
                                      void navigate({ to: '/t/$threadId', params: { threadId: id } });
                                    else void navigate({ to: '/n/$notebookId', params: { notebookId: id } });
                                  },
                                  { key, label: u.label, kind },
                                )
                              }
                            >
                              <Icon
                                name={cmd?.icon ?? (kind === 'thread' ? 'thread' : 'notebook')}
                                size={15}
                              />
                              <span className="ap-cmd__label">{u.label}</span>
                              <span className="mute ap-cmd__meta">
                                {kind === 'command' ? 'Command' : kind === 'thread' ? 'Thread' : 'Notebook'}
                              </span>
                            </Command.Item>
                          );
                        })}
                      </Command.Group>
                    ) : null}

                    {empty && nowList.length === 0 && recent.length === 0 ? (
                      <Command.Group heading="Start here">
                        {commandItems
                          .filter((c) => !c.disabled)
                          .slice(0, 6)
                          .map((c) => (
                            <Command.Item
                              key={`start-${c.key}`}
                              value={`start ${c.title}`}
                              onSelect={() => choose(c)}
                            >
                              <Icon name={c.icon} size={15} />
                              <span className="ap-cmd__label" title={c.title}>
                                {c.title}
                              </span>
                              {c.binding ? <Kbd keys={keysFor(c.binding) ?? ''} binding={c.binding} /> : null}
                            </Command.Item>
                          ))}
                      </Command.Group>
                    ) : null}

                    {scope === 'models' ? (
                      <>
                        {realThread && answerFlows.length ? (
                          <Command.Group heading="Flows">
                            {answerFlows
                              .filter(
                                (f) =>
                                  !typed ||
                                  match(query, { title: `Answer with ${f.name}`, words: 'flow' }).score > 0,
                              )
                              .map((f) => {
                                const now = answering?.flow?.id === f.id;
                                const off = answering?.paused?.id === f.id;
                                return (
                                  <Command.Item
                                    key={f.id}
                                    value={`flow answer with ${f.name}`}
                                    onSelect={() =>
                                      run(() =>
                                        // The flow this thread set aside is turned back on by following it again.
                                        threadId
                                          ? void setThreadFlow(threadId, { flow_id: off ? null : f.id })
                                          : undefined,
                                      )
                                    }
                                  >
                                    <Icon name="tree" size={15} />
                                    <span className="ap-cmd__label">Answer with {f.name}</span>
                                    <span className="mute ap-cmd__meta">
                                      {[flowSource(f, answerNotebook), off ? 'paused here' : '']
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                    {now ? <span className="ap-cmd__current">Current</span> : null}
                                  </Command.Item>
                                );
                              })}
                          </Command.Group>
                        ) : null}
                        {modelRows.sections.map((sec) => {
                          const items = rank(sec.items.map(modelItem), {
                            query,
                            notebookId: null,
                            counts,
                            scoped: true,
                          }).sections.flatMap((s) => s.items);
                          if (!items.length && !sec.older) return null;
                          return (
                            <Command.Group
                              key={sec.key}
                              heading={<CommandHeading label={sec.heading} count={items.length} />}
                            >
                              {items.map((it, i, list) => rowOf(it, i, list))}
                              {sec.older ? (
                                <Command.Item
                                  value={`models older ${sec.kind}`}
                                  onSelect={() => setOlderOpen((o) => new Set(o).add(sec.kind))}
                                >
                                  <span className="ap-cmd__swatch" />
                                  <span className="ap-cmd__label">
                                    Older <span className="mute">({sec.older})</span>
                                  </span>
                                </Command.Item>
                              ) : null}
                            </Command.Group>
                          );
                        })}
                        {/* Claude Code that cannot answer is an action here, never a model. */}
                        {ccSetup ? (
                          <Command.Group heading="Claude Code">
                            <Command.Item
                              value={`model set up claude code ${ccSetup}`}
                              onSelect={() => run(() => navigate(settingsAt('models', 'claudeAccount')))}
                            >
                              <Icon name="terminal" size={15} />
                              <span className="ap-cmd__label">{SET_UP_CLAUDE_CODE}</span>
                              <span className="mute ap-cmd__meta">{ccSetup}</span>
                            </Command.Item>
                          </Command.Group>
                        ) : null}
                      </>
                    ) : null}

                    {(typed || listing || (scoped && LISTS_UNTYPED.has(scope))) && scope !== 'models' ? (
                      <>
                        {ranking.top.length ? (
                          <Command.Group heading="Top matches">
                            {ranking.top.map((it, i, list) => rowOf(it, i, list))}
                          </Command.Group>
                        ) : null}
                        {ranking.sections.map((s) =>
                          s.section === 'answer' ? null : (
                            <Command.Group
                              key={s.section}
                              heading={
                                <CommandHeading label={SECTION_LABEL[s.section]} count={s.items.length} />
                              }
                            >
                              {s.items.map((it, i, list) => rowOf(it, i, list))}
                            </Command.Group>
                          ),
                        )}
                      </>
                    ) : null}

                    {scope === 'ask' && !typed ? (
                      <Command.Group heading="Guide">
                        <Command.Item
                          value="help open guide"
                          onSelect={() => run(() => useUi.getState().setHelp(true))}
                        >
                          <Icon name="book" size={15} />
                          <span className="ap-cmd__label">Open the guide</span>
                        </Command.Item>
                      </Command.Group>
                    ) : null}
                  </Command.List>
                  <PaletteFoot
                    statuses={statusesFor({
                      slow: remote.slow,
                      away: remote.away,
                      privateHere,
                      retry: remote.retry,
                    })}
                    hints={hintsFor({
                      highlighted,
                      moves: countNow !== 1,
                      scope: chip?.label,
                      emptyBox: text === '',
                    })}
                  />
                </Command>
              )}
            </CommandPanel>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {/* KP1 (Pro): outside the palette, which closes when "Your commands" is chosen. */}
      <UserCommandsHost
        actions={chainActions.map((a) => ({ id: a.id, label: a.label, destructive: !!a.destructive }))}
        flows={(flows.data ?? []).map((f) => ({ id: f.id, name: f.name }))}
        notebooks={(notebooks.data ?? []).map((n) => ({ id: n.id, title: n.title }))}
        notebookId={thread?.notebookId ?? null}
      />
    </>
  );
}
