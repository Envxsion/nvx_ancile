/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the model chip and its menu
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The chip in the composer that says who answers the next
 *           |  message (thread/WhoAnswers.tsx), and the picker it
 *           |  stands for (engines/ModelMenu.tsx) with every reason a
 *           |  model cannot be chosen: it needs a key, you are signed
 *           |  out, credit is out, it is not pulled, it is switched
 *           |  off, or the notebook is private.
 *  How      |  The chip is a tile state. The menu is a stage: opened
 *           |  with a real click at each corner of the window, where
 *           |  it must flip and stay on screen.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { models as demoModels } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { Hue, ModelView } from '../lib/types';
import { useUi } from '../state/ui';
import { WhoAnswers } from '../thread/WhoAnswers';
import { Icon } from '../ui/Icon';
import type { ModelEntry, ModelGroup } from './api';
import { ModelMenu } from './ModelMenu';

const model = (c: StoryCtx): ModelView => {
  const base = demoModels[0] as ModelView;
  return { ...base, name: c.hard ? c.str.model : base.name };
};

function chip(c: StoryCtx, o: { model?: ModelView | undefined; pick?: { label: string; hue: Hue } } = {}) {
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  // The chip asks for the licence (the Free edition), which the story now declares.
  c.api('GET', '/license/details', { build: 'free', status: { tier: 'free' } });
  return (
    <div style={{ padding: 8 }}>
      <WhoAnswers
        threadId="thr_gallery"
        notebookId={null}
        synced={false}
        model={o.model}
        {...(o.pick ? { pick: o.pick } : {})}
      />
    </div>
  );
}

const HUES: Hue[] = ['coral', 'amber', 'jade', 'cyan', 'azure', 'magenta'];

const entry = (c: StoryCtx, i: number, over: Partial<ModelEntry> = {}): ModelEntry => ({
  id: `provider/model-${i}`,
  name: i === 1 && c.hard ? c.str.model : `Model ${i + 1}`,
  hue: HUES[i % HUES.length] as Hue,
  kind: 'cloud',
  badge: 'Key',
  badgeTitle: 'Billed to your API key',
  note: null,
  group: 'Anthropic',
  disabled: null,
  current: i === 0,
  ...over,
});

const REASONS = {
  key: 'Needs an API key. Add one in Settings → Models.',
  signedOut: 'Signed out of Claude Code. Sign in from its settings.',
  credit: 'Out of credit on this provider.',
  pulled: 'Not pulled yet. Pull it in Ollama first.',
  off: 'Switched off in Settings → Models.',
  private: 'This notebook is private: local models only.',
};
type Reason = keyof typeof REASONS;

/** The picker's groups. `blocked` greys the cloud models, one reason after another. */
function groups(c: StoryCtx, blocked: Reason[] = []): ModelGroup[] {
  const cloud = c.list({ normal: 4, hard: 14 }, (i) =>
    entry(
      c,
      i + 1,
      blocked.length ? { disabled: REASONS[blocked[i % blocked.length] as Reason], current: false } : {},
    ),
  );
  return [
    {
      kind: 'claude_code',
      label: 'Claude Code models',
      note: 'Runs as Claude Code, with its own tools and session.',
      items: [
        entry(c, 0, { kind: 'claude_code', badge: 'Plan', badgeTitle: 'Included in your Claude plan' }),
      ],
    },
    {
      kind: 'cloud',
      label: 'Cloud models',
      note: "Runs through NVX Ancile, with your notebook's tools, memory and sources.",
      items: cloud,
    },
    {
      kind: 'local',
      label: 'Local models',
      note: null,
      items: [
        entry(c, 40, {
          kind: 'local',
          badge: 'Local',
          badgeTitle: 'Runs on this computer',
          group: undefined,
        }),
      ],
    },
  ];
}

const trigger = (
  <button type="button" className="composer__model" aria-label="Change who answers">
    <Icon name="model" size={12} />
    <span>Model</span>
  </button>
);

const menu = (c: StoryCtx, blocked: Reason[] = []) => (
  <ModelMenu
    trigger={trigger}
    groups={groups(c, blocked)}
    onPick={() => undefined}
    label="Model for the next message"
  />
);

const open = [{ do: 'click' as const, target: 'button.composer__model' }];
const corners = { width: 160, at: ['tl', 'tr', 'bl', 'br', 'centre'] as const };

export default defineStories({
  id: 'engines.model-chip',
  title: 'Model chip and menu',
  minTile: [240, 48],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na(
      'The chip draws the model its parent resolved; while the lineup loads the parent passes none, which is the empty state.',
    ),
    empty: (c) => chip(c),
    error: na(
      'The chip cannot fail: it names a model or says to choose one. A lineup that did not load reads as the empty state.',
    ),
    partial: (c) =>
      chip(c, { model: model(c), pick: { label: c.hard ? c.str.model : 'GPT-5.5', hue: 'jade' } }),
    cancelled: na(
      'Choosing a model is one click that applies at once; the chip has nothing in flight to cancel.',
    ),
    offline: na('The chip shows what the Cockpit already knows; Core being down does not change it.'),
    private: { render: (c) => menu(c, ['private']), play: open, stage: { ...corners, at: ['tl', 'br'] } },
    noKey: { render: (c) => menu(c, ['key']), play: open, stage: { ...corners, at: ['tl', 'br'] } },
    overBudget: na('Spend limits are shown in the status bar and the receipt, not on the chip.'),
    modelUnavailable: {
      render: (c) => menu(c, ['signedOut', 'credit', 'pulled', 'off']),
      play: open,
      stage: { ...corners },
    },

    named: (c) => chip(c, { model: model(c) }),
  },
});
