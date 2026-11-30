/**
 * The registry check (CX1 section 6): no action without a home, no menu item that is not in the registry.
 * Every live kind's menu is built from its screen's bindings with stubs; the ids it binds must be exactly
 * the live actions the registry gives that kind, and a planned action must never be drawn.
 */
import { actionsFor, FACTS, LIVE_KINDS, type ObjectKind, ROWS_MAX } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { approvalTarget } from '../src/menus/bindings/approval';
import { branchNodeTarget } from '../src/menus/bindings/branchNode';
import { flowNodeTarget, flowTarget } from '../src/menus/bindings/flow';
import { memoryTarget } from '../src/menus/bindings/memory';
import { messageTarget } from '../src/menus/bindings/message';
import { modelTarget } from '../src/menus/bindings/model';
import {
  artifactTarget,
  barTarget,
  citationTarget,
  fileTarget,
  imageTarget,
  runTarget,
  spaceTarget,
} from '../src/menus/bindings/more';
import { noteTarget } from '../src/menus/bindings/note';
import { notebookTarget } from '../src/menus/bindings/notebook';
import { notificationTarget } from '../src/menus/bindings/notification';
import { selectionTarget } from '../src/menus/bindings/selection';
import { sourceTarget } from '../src/menus/bindings/source';
import { stepTarget } from '../src/menus/bindings/step';
import { threadTarget } from '../src/menus/bindings/thread';
import { buildMenu, flatten, type MenuTarget } from '../src/menus/model';
import { isIconName } from '../src/ui/Icon';

const fn = () => {};
const nb = { id: 'nb_1', title: 'Gauges', sources: 3, updatedAt: '', pinned: false };

/** One target per live kind, with every handler a screen can give, so every action it has is bound. */
const TARGETS: Record<string, () => MenuTarget> = {
  thread: () =>
    threadTarget(
      {
        id: 'thr_1',
        title: 'T',
        notebookId: 'nb_1',
        updatedAt: '',
        branches: 1,
        waiting: true,
        fromClaudeCode: true,
      },
      { notebooks: [nb], active: false, setRenaming: fn, go: fn },
    ),
  notebook: () =>
    notebookTarget(nb, {
      open: fn,
      newThread: fn,
      rename: fn,
      remove: fn,
      removeAll: fn,
      folders: ['/work/gauges'],
      excludeFolder: fn,
      projectFolder: 'gauges',
    }),
  message: () =>
    messageTarget({
      id: 'm_1',
      role: 'assistant',
      answering: false,
      demo: false,
      runId: 'run_1',
      developer: true,
      cloudBlocked: false,
      run: fn,
      copyForms: [{ id: 'markdown', label: 'Copy as Markdown' }],
      copyAs: fn,
      models: [{ label: 'Opus', run: fn }],
      compareWithStandard: fn,
      exportThread: fn,
      quote: fn,
      copyId: fn,
      copyRunId: fn,
      copyJson: fn,
    }),
  selection: () =>
    selectionTarget({
      messageId: 'm_1',
      threadId: 'thr_1',
      text: 'Words',
      box: { left: 0, top: 0, right: 1, bottom: 1 },
      range: null,
      via: 'menu',
      at: { x: 1, y: 1 },
    }),
  source: () =>
    sourceTarget(
      {
        id: 's_1',
        title: 'S',
        kind: 'file',
        status: 'failed',
        detail: '',
        contextLevel: 'full',
        tags: [],
        uri: 'https://x.test/a',
        versions: 2,
      },
      { notebookId: 'nb_1', rename: fn, editDetails: fn },
    ),
  notification: () => notificationTarget({ id: 'n_1', read: false, open: fn, markRead: fn, settings: fn }),
  note: () => noteTarget({ id: 'n_1', pinned: false, content_md: 'x' }, 'nb_1', fn),
  memory: () => memoryTarget({ id: 'k', text: 't', editable: true, edit: fn, pickFile: fn, forget: fn }),
  model: () =>
    modelTarget({
      id: 'mod_1',
      off: false,
      offline: false,
      custom: true,
      tier: 'balanced',
      tierOverridden: true,
      openrouter: true,
      busy: false,
      edit: fn,
      providers: fn,
      setTier: fn,
      toggle: fn,
      remove: fn,
    }),
  flow: () => flowTarget({ id: 'f_1', active: false, block: false, open: fn, use: fn, remove: fn }),
  flowNode: () =>
    flowNodeTarget({
      id: 'n1',
      disabled: false,
      input: false,
      edit: fn,
      bypass: fn,
      copy: fn,
      duplicate: fn,
      remove: fn,
    }),
  run: () =>
    runTarget(
      {
        id: 'run:r1',
        kind: 'run',
        title: 'Fact-check',
        detail: null,
        state: 'waiting',
        started_at: null,
        updated_at: null,
        finished_at: null,
        thread_id: 'thr_1',
        thread_title: 'T',
        message_id: null,
        run_kind: null,
        run_status: null,
        progress: null,
        session_id: null,
        project: null,
        held: null,
      },
      { go: fn },
    ),
  approval: () =>
    approvalTarget({
      id: 'apr_1',
      critical: false,
      editing: false,
      paused: null,
      approveOnce: fn,
      deny: fn,
      remember: fn,
      askWhy: fn,
      container: null,
    }),
  file: () => fileTarget({ path: '/work/a.ts', open: fn }),
  citation: () =>
    citationTarget({
      n: 1,
      live: true,
      changed: true,
      kept: true,
      open: fn,
      openCurrent: fn,
      seeChanges: fn,
    }) as MenuTarget,
  image: () => imageTarget({ src: '/a.png', open: fn, copy: fn, save: fn }),
  artifact: () => artifactTarget({ key: 'a', open: fn, copy: fn, save: fn }),
  branchNode: () =>
    branchNodeTarget({
      id: 'n',
      answering: false,
      here: false,
      branches: [{ id: 'b1', name: 'Main' }],
      jump: fn,
      branch: fn,
      compare: fn,
      rename: fn,
      remove: fn,
    }),
  step: () =>
    stepTarget({
      id: 'call_1',
      hasResult: true,
      threadId: 'thr_1',
      notebookId: 'nb_1',
      copy: fn,
      runAgain: fn,
      saveSource: fn,
    }),
  bar: () => barTarget({ openSettings: fn }),
  space: () => spaceTarget({ newThread: fn, openSettings: fn }),
};

describe('every kind has a menu, and every action a home (CX1)', () => {
  it('covers every live kind', () => {
    expect(Object.keys(TARGETS).sort()).toEqual([...LIVE_KINDS].sort());
  });

  for (const kind of LIVE_KINDS) {
    it(`${kind}: binds exactly the live actions the registry gives it`, () => {
      const t = TARGETS[kind]?.();
      expect(t, kind).toBeDefined();
      const bound = Object.keys((t as MenuTarget).bindings).sort();
      const live = actionsFor(kind as ObjectKind)
        .map((x) => x.id)
        .sort();
      // No action without a home, and no menu item that is not in the registry.
      expect(bound).toEqual(live);
    });

    it(`${kind}: draws a menu of about twelve rows, no planned action, icons from the set`, () => {
      const base = (TARGETS[kind] as () => MenuTarget)();
      // Everything true at once, except what cannot be: a message is yours or a model's, never both.
      const facts = FACTS.filter(
        (f) => !['cloudBlocked', 'answering', 'several', 'demo', 'busy', 'user'].includes(f),
      );
      const m = buildMenu({ ...base, facts });
      expect(m.rows, kind).toBeLessThanOrEqual(ROWS_MAX);
      expect(m.quick.length).toBeLessThanOrEqual(4);
      const planned = new Set(
        actionsFor(kind as ObjectKind, { planned: true })
          .filter((x) => x.planned)
          .map((x) => x.id),
      );
      for (const i of flatten(m)) {
        expect(planned.has(i.action as never), `${kind}: ${i.action} is planned`).toBe(false);
        if (i.icon) expect(isIconName(i.icon), `${kind}: icon ${i.icon}`).toBe(true);
      }
    });
  }

  it('has a registry icon in the set for every action', () => {
    for (const kind of LIVE_KINDS)
      for (const x of actionsFor(kind)) expect(isIconName(x.icon), `${x.id}: ${x.icon}`).toBe(true);
  });
});
