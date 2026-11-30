/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: automation events, actions and Test run
 *  Ref      |  DESIGN.md §13.6 (A3) · docs/testing.md, States gallery
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The event start, the webhook, the note line, the Test
 *           |  run result (with a step that would stop it), and the
 *           |  fields at a narrow width.
 *  How      |  Controlled harnesses; no network.
 * ------------------------------------------------------------------
 */

import type { AutomationTestRun } from '@nvx/contracts';
import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import {
  type ActionDraft,
  ActionFields,
  DEFAULT_EVENT,
  type EventDraft,
  EventFields,
  TestRunSteps,
} from './AutomationEventFields';

const books = [
  { id: 'nbk_1', title: 'Pumps' },
  { id: 'nbk_2', title: 'Clients' },
];

function Events({ start = DEFAULT_EVENT, width }: { start?: EventDraft; width?: number }) {
  const [v, setV] = useState(start);
  return (
    <div style={width ? { width } : undefined}>
      <EventFields value={v} onChange={setV} notebooks={books} />
    </div>
  );
}

function Action({ kind, start }: { kind: 'webhook' | 'append_note'; start: ActionDraft }) {
  const [v, setV] = useState(start);
  return <ActionFields kind={kind} value={v} onChange={setV} />;
}

const blank: ActionDraft = { url: '', body: '', noteTitle: '', noteText: '' };
const run: AutomationTestRun = {
  would_run: false,
  changed_nothing: true,
  sample: { event: 'source_added', notebook: 'Sample notebook', what: 'A source finished indexing.' },
  steps: [
    {
      ok: true,
      text: 'Starts when this happens: A source finished indexing. Tried here with a made-up event.',
    },
    { ok: true, text: 'Would send 12 characters to hooks.example: "got source_added".' },
    { ok: false, text: 'A notebook it uses no longer exists.' },
  ],
};

export default defineStories({
  id: 'ops.automation-events',
  title: 'Automation events and actions',
  minTile: [320, 300],
  maturity: 'draft',
  meta: { layer: 3, intent: 'write', attention: 'medium' },
  states: {
    loading: na('Test run shows a busy button; the fields load nothing.'),
    empty: { render: () => <Events /> },
    error: { render: () => <TestRunSteps out={run} /> },
    partial: {
      render: () => (
        <Action kind="append_note" start={{ ...blank, noteTitle: 'Log', noteText: 'A source arrived' }} />
      ),
    },
    cancelled: na('The dialog around it holds Cancel; nothing is saved from here.'),
    offline: na('Test run reads names only and works with Knowledge down.'),
    private: na('A private notebook is left out of an export, and the gate guards a webhook.'),
    noKey: na('None of these fields uses a provider key.'),
    overBudget: na('Test run spends nothing.'),
    modelUnavailable: na('No model is called.'),
    webhook: {
      render: () => (
        <Action kind="webhook" start={{ ...blank, url: 'https://hooks.example/x', body: 'got {{event}}' }} />
      ),
    },
    narrow: { render: () => <Events start={{ ...DEFAULT_EVENT, event: 'fact_check_failed' }} /> },
  },
});
