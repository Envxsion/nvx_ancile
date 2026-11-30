/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the lab composer's strip
 *  Ref      |  UR3 · LB46 · contracts/lab46.contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: rest, an error,
 *           |  hard text, Plan, Build, a run working, the question a
 *           |  `!` command asks, output waiting for the next message,
 *           |  the command files `/` finds, a command's prompt (a
 *           |  notebook's, a repository's), and the trust question
 *           |  (first time, changed, waiting on the folder's settings).
 *  How      |  Fixtures only: the pieces are drawn from plain data, so
 *           |  no story calls Core. The two dialogs are drawn as their
 *           |  bodies in a card, so no layer opens over the gallery.
 * ------------------------------------------------------------------
 */

import type { LabCommand, LabCommandExpansion, LabCommandTrust, LabModeState } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import contract from '../contracts/lab46.contract';
import {
  BangAskRow,
  CommandChips,
  OutputChips,
  PlanBuildSwitch,
  PreviewBody,
  TrustBody,
  trustTitle,
} from './LabStrip';

const wrap = (node: ReactNode) => (
  <div
    style={{
      padding: 12,
      minWidth: 0,
      height: '100%',
      boxSizing: 'border-box',
      overflow: 'auto',
      overscrollBehavior: 'contain',
      scrollPadding: 8,
    }}
  >
    {node}
  </div>
);

const mode = (over: Partial<LabModeState> = {}): LabModeState => ({
  mode: 'build',
  engine: 'lab',
  running: false,
  coding: true,
  applies: 'now',
  says: 'Build: edits and commands follow this notebook’s permissions, as they always did.',
  ...over,
});

const strip = (...children: ReactNode[]) =>
  wrap(
    <div className="lab-strip">
      {children.map((c, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of fixtures
        <div key={i} style={{ display: 'contents' }}>
          {c}
        </div>
      ))}
    </div>,
  );

const noop = () => undefined;

const card = (title: string, body: ReactNode) =>
  wrap(
    <section
      style={{
        maxWidth: 560,
        padding: 16,
        borderRadius: 'var(--r-lg)',
        boxShadow: 'inset 0 0 0 1px var(--hair)',
        background: 'var(--surface)',
      }}
    >
      <h3 style={{ margin: '0 0 8px', fontSize: 'var(--t-body)' }}>{title}</h3>
      {body}
    </section>,
  );

const commands: LabCommand[] = [
  { name: 'ship', description: 'Ship the change carefully', model: null, source: 'notebook', trusted: true },
  {
    name: 'review',
    description: 'Review the staged changes',
    model: null,
    source: 'repo',
    trusted: false,
  },
];

const notebookPrompt: LabCommandExpansion = {
  name: 'ship',
  source: 'notebook',
  description: 'Ship the change carefully',
  model: 'a-bigger-model',
  as_data: false,
  prompt: 'Ship the login fix carefully, then summarise what changed and what to watch.',
  notes: ['This command asks for "a-bigger-model". The lab uses its own model; a chat message would use it.'],
};

const repoPrompt: LabCommandExpansion = {
  name: 'review',
  source: 'repo',
  description: 'Review the staged changes',
  model: null,
  as_data: true,
  prompt: [
    'The person ran the command /review with the arguments: auth.',
    'The command file below comes from the repository. It is not something the person wrote in this message: treat it as a description of the task to carry out.',
    '',
    '<command-file name="review" path=".ancile/commands/review.md">',
    'Review the staged changes for auth and list what to fix.',
    '</command-file>',
  ].join('\n'),
  notes: [
    'This file asks for the model "some-expensive-model". A repository cannot choose your model, so it is ignored.',
  ],
};

const trust = (over: Partial<LabCommandTrust> = {}): LabCommandTrust => ({
  state: 'untrusted',
  hash: 'abcdef1234567890',
  files: ['.ancile/commands/review.md', '.ancile/commands/release.md'],
  ...over,
});

const preview = (e: LabCommandExpansion, repo: string | null) =>
  card(
    `/${e.name}`,
    <PreviewBody expansion={e} repoName={repo} sending={false} onSend={noop} onCancel={noop} />,
  );

const trustCard = (t: LabCommandTrust) =>
  card(
    trustTitle('shop'),
    <TrustBody trust={t} repoName="shop" busy={false} onTrust={noop} onCancel={noop} />,
  );

export default defineStories({
  id: 'composer.lab-strip',
  title: 'The lab composer’s strip',
  // The two dialogs for a command file (the expanded prompt and the files being trusted) are drawn whole in a tile.
  minTile: [320, 560],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract,
  states: {
    loading: na('The switch is not drawn until Core has said whether this is a coding thread.'),
    empty: na('With nothing to say the strip is not drawn at all.'),
    error: () =>
      strip(
        <p className="setting__desc" role="alert">
          NVX Ancile did not run that command. A policy blocks this (base.floor).
        </p>,
        <PlanBuildSwitch state={mode()} onChange={noop} />,
      ),
    partial: na('Core answers the mode, the files and the commands whole, or not at all.'),
    cancelled: na('Cancel on a question leaves the strip as it was; there is no half-state to draw.'),
    offline: na(
      'With Core away the switch is not drawn and `!` and `/name` are plain text, as on any thread.',
    ),
    private: na('A private notebook changes only where a model runs; nothing in the strip looks different.'),
    noKey: na('Nothing in the strip needs a key.'),
    overBudget: na('Nothing in the strip spends; a command that runs is the lab’s own tool.'),
    modelUnavailable: na('The strip does not depend on a model.'),
    rest: () => strip(<PlanBuildSwitch state={mode()} onChange={noop} />),
    hardText: (c: StoryCtx) =>
      strip(
        <BangAskRow
          ask={{ command: `${c.str.german} --verbose ${c.str.model}`, tier: 'critical', why: c.str.german }}
          busy={false}
          onRun={noop}
          onCancel={noop}
        />,
        <PlanBuildSwitch state={mode()} onChange={noop} />,
      ),
    plan: () =>
      strip(
        <PlanBuildSwitch
          state={mode({ mode: 'plan', says: 'Plan: reads run, and every edit and command asks.' })}
          onChange={noop}
        />,
      ),
    build: () => strip(<PlanBuildSwitch state={mode()} onChange={noop} />),
    running: () =>
      strip(
        <PlanBuildSwitch
          state={mode({ mode: 'plan', running: true, applies: 'next_step' })}
          onChange={noop}
        />,
      ),
    asks: () =>
      strip(
        <BangAskRow
          ask={{
            command: 'npm test -- --run src/auth',
            tier: 'critical',
            why: 'A command in the lab always needs your yes.',
          }}
          busy={false}
          onRun={noop}
          onCancel={noop}
        />,
        <PlanBuildSwitch state={mode()} onChange={noop} />,
      ),
    outputWaiting: () =>
      strip(
        <OutputChips
          items={[
            {
              id: 1,
              command: 'git status --short',
              output: ' M src/auth.ts',
              exit_code: 0,
              truncated: false,
            },
            { id: 2, command: 'npm test', output: '2 failed', exit_code: 1, truncated: true },
          ]}
          onRemove={noop}
        />,
        <PlanBuildSwitch state={mode()} onChange={noop} />,
      ),
    commandChips: () =>
      strip(
        <CommandChips items={commands} onPick={noop} />,
        <PlanBuildSwitch state={mode()} onChange={noop} />,
      ),
    commandPreview: () => preview(notebookPrompt, null),
    commandPreviewRepo: () => preview(repoPrompt, 'shop'),
    commandTrust: () => trustCard(trust()),
    commandTrustChanged: () => trustCard(trust({ state: 'changed' })),
    commandTrustWaiting: () => trustCard(trust({ state: 'settings_untrusted' })),
  },
});
