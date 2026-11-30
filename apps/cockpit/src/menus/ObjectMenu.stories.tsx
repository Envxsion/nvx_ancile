/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the object menu
 *  Ref      |  CX1 section 5 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of the one menu every object has: one
 *           |  object and several, Now empty and with items, a row
 *           |  that is off with its reason, type to filter (a match
 *           |  and none), the shortcut glow, a long press, the
 *           |  keyboard, near a screen edge, a private notebook, the
 *           |  approval card's safety-class menu.
 *  How      |  A real right-click (or the menu key) opens each menu
 *           |  at each corner and the centre of the window, so it
 *           |  must flip and stay 8 px inside. A long press is a
 *           |  finger, which the runner cannot send, so that state
 *           |  opens the menu the way a long press does (via touch).
 * ------------------------------------------------------------------
 */

import { actionsFor, type Fact, type ObjectKind } from '@nvx/contracts';
import { useLayoutEffect, useRef } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StageOptions, StoryCtx } from '../../testbed/gallery/types';
import { recordUse, resetHabits } from './habits';
import { loadMenu } from './loader';
import type { MenuTarget } from './model';
import type { OpenVia } from './ObjectMenu';
import { useObjectMenu } from './useObjectMenu';

// The menu's code is its own chunk in the app; the stories fetch it at once so a play step finds it.
void loadMenu();

const noop = () => undefined;

/** A target for a kind with a handler for every live action it has, as its screen gives. */
function target(kind: ObjectKind, facts: Fact[], over: Partial<MenuTarget> = {}): MenuTarget {
  return {
    kind,
    id: `story-${kind}`,
    facts,
    bindings: Object.fromEntries(actionsFor(kind).map((x) => [x.id, noop])) as MenuTarget['bindings'],
    ...over,
  };
}

/** Choices for Move to…, with the notebook names the story is given. */
const choices = (c: StoryCtx) => [
  { label: c.str.title, run: noop },
  { label: 'Out of its notebook', line: true, run: noop },
];

const thread = (c: StoryCtx, facts: Fact[] = [], pins?: readonly string[]): MenuTarget => {
  const t = target('thread', ['idle', 'inNotebook', 'hasNotebooks', ...facts], pins ? { pins } : {});
  t.bindings = { ...t.bindings, 'move-to': { run: noop, choices: choices(c) } };
  return t;
};

/** The thing right-clicked: a card the stage places at each corner. */
function Subject({ get, children }: { get: () => MenuTarget; children: string }) {
  const m = useObjectMenu(get);
  return (
    <>
      <div
        className="card"
        style={{ padding: 16, minHeight: 60, overflowWrap: 'anywhere' }}
        data-testid="target"
        {...m.bind}
      >
        {children}
      </div>
      {m.node}
    </>
  );
}

/** The same card with its menu already open the way a long press opens it. */
function Held({ get, via = 'touch' }: { get: () => MenuTarget; via?: OpenVia }) {
  const m = useObjectMenu(get);
  const ref = useRef<HTMLDivElement>(null);
  const { show } = m;
  // biome-ignore lint/correctness/useExhaustiveDependencies: opens once, where the card is
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) show({ at: { x: r.left + 24, y: r.top + 24 } }, via);
  }, []);
  return (
    <>
      <div
        ref={ref}
        className="card"
        style={{ padding: 16, minHeight: 60, overflowWrap: 'anywhere' }}
        data-testid="target"
        data-pressed
        {...m.bind}
      >
        Held
      </div>
      {m.node}
    </>
  );
}

const everywhere: StageOptions = { width: 200, at: ['tl', 'tr', 'bl', 'br', 'centre'] };
const rightClick = [{ do: 'click' as const, target: '[data-testid=target]', button: 'right' as const }];

export default defineStories({
  id: 'menus.object',
  title: 'Object menus',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'low' },
  states: {
    loading: na('A menu opens with its rows already known; a row that needs data starts off with a reason.'),
    // Nothing is pressing: the Now slot is empty and nothing else changes.
    empty: {
      render: (c) => {
        resetHabits();
        return <Subject get={() => thread(c)}>{c.str.title}</Subject>;
      },
      play: rightClick,
      stage: everywhere,
    },
    error: na('A menu cannot fail: what it cannot do is a row that is off with its reason (disabled).'),
    // The thread is waiting on you: the Now slot holds the approval, with its amber mark.
    partial: {
      render: (c) => {
        resetHabits();
        return <Subject get={() => thread(c, ['waiting'])}>{c.str.title}</Subject>;
      },
      play: rightClick,
      stage: everywhere,
    },
    cancelled: na('Escape closes a menu and changes nothing; there is no state to draw.'),
    offline: na('A menu is built from what the Cockpit knows; rows that need Core are off with a reason.'),
    // A private notebook: Fact-check and the other cloud rows are off, and say why.
    private: {
      render: (c) => {
        resetHabits();
        return (
          <Subject get={() => target('selection', ['idle', 'cloudBlocked'], { header: 'Selected text' })}>
            {c.str.sentence}
          </Subject>
        );
      },
      play: [
        ...rightClick,
        // Arrow keys to the second quick cell: focus shows the reason, as hover does.
        { do: 'press' as const, key: 'ArrowDown', page: true },
        { do: 'press' as const, key: 'ArrowRight', page: true },
      ],
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
    noKey: na('A menu holds actions, not provider keys.'),
    overBudget: na('A menu does not spend anything until a row is chosen.'),
    modelUnavailable: na('A menu does not call a model.'),

    several: {
      render: (c) => {
        resetHabits();
        const t = thread(c, ['several']);
        t.count = 3;
        return <Subject get={() => t}>{c.str.title}</Subject>;
      },
      play: rightClick,
      stage: everywhere,
    },
    // A message that is still being answered: Branch from here is off, and the reason shows on hover.
    disabled: {
      render: (c) => {
        resetHabits();
        return (
          <Subject get={() => target('message', ['assistant', 'answering', 'hasRunId'])}>
            {c.str.title}
          </Subject>
        );
      },
      play: [
        ...rightClick,
        // Arrow keys to the second quick cell: focus shows the reason, as hover does.
        { do: 'press' as const, key: 'ArrowDown', page: true },
        { do: 'press' as const, key: 'ArrowRight', page: true },
      ],
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
    // Typing "mo" leaves the rows that start a word with it, and says how many.
    filter: {
      render: (c) => {
        resetHabits();
        return <Subject get={() => thread(c)}>{c.str.title}</Subject>;
      },
      play: [
        ...rightClick,
        { do: 'press' as const, key: 'm', page: true },
        { do: 'press' as const, key: 'o', page: true },
      ],
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
    filterNone: {
      render: (c) => {
        resetHabits();
        return <Subject get={() => thread(c)}>{c.str.title}</Subject>;
      },
      play: [
        ...rightClick,
        { do: 'press' as const, key: 'z', page: true },
        { do: 'press' as const, key: 'q', page: true },
      ],
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
    // Rename has been chosen with the mouse five times: its key glows beside it, this once.
    teaching: {
      render: (c) => {
        resetHabits();
        for (let i = 0; i < 5; i++) recordUse('thread', 'rename', 'mouse');
        return <Subject get={() => thread(c)}>{c.str.title}</Subject>;
      },
      play: rightClick,
      stage: { width: 240, at: ['tl', 'centre'] },
    },
    // A finger or a pen held on the card: the menu opens where it was held.
    longPress: {
      render: (c) => {
        resetHabits();
        return <Held get={() => thread(c, ['waiting'])} />;
      },
      stage: { width: 240, at: ['tl', 'tr', 'bl', 'br', 'centre'] },
    },
    // The menu key (Shift+F10 here): the first row has focus.
    keyboard: {
      render: (c) => {
        resetHabits();
        return <Subject get={() => thread(c)}>{c.str.title}</Subject>;
      },
      play: [
        { do: 'focus' as const, target: '[data-testid=target]' },
        { do: 'press' as const, key: 'Shift+F10', target: '[data-testid=target]' },
      ],
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
    // A source that could not be read: Try again is in the Now slot.
    source: {
      render: (c) => {
        resetHabits();
        return (
          <Subject get={() => target('source', ['idle', 'failed', 'urlSource', 'hasVersions'])}>
            {c.str.title}
          </Subject>
        );
      },
      play: rightClick,
      stage: { width: 240, at: ['tl', 'centre'] },
    },
    // Pro pins (CX1 section 4): the Yours group, after the fixed groups and before the destructive ones, in the
    // order they were pinned. Free never draws it: with no pins there is no group, no heading and no hint.
    yours: {
      render: (c) => {
        resetHabits();
        return <Subject get={() => thread(c, [], ['rename', 'copy-link', 'pin'])}>{c.str.title}</Subject>;
      },
      play: rightClick,
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
    // The approval card's menu: no quick row, no filter, four rows in a fixed order.
    approval: {
      render: (c) => {
        resetHabits();
        return (
          <Subject get={() => target('approval', ['rememberable'], { header: 'Approval' })}>
            {c.str.title}
          </Subject>
        );
      },
      play: rightClick,
      stage: { width: 240, at: ['tl', 'br', 'centre'] },
    },
  },
});
