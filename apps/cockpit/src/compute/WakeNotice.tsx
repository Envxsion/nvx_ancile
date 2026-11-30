/**
 * ------------------------------------------------------------------
 *  Title    |  "Wake now" above the composer
 *  Ref      |  roadmap CM3 · DESIGN.md §7.3 · compute/wake.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Opening a thread whose model runs on a sleeping node
 *           |  offers "Wake now (about 2 min, about $0.02 until idle)",
 *           |  so the node starts while you type instead of after you
 *           |  send. It never wakes by itself: only the click does.
 *  How      |  One line, drawn only when the thread's model is on a
 *           |  node that is asleep, waking or failed to wake. Near the
 *           |  monthly GPU cap the line says so and the button reads
 *           |  "Wake anyway". Once woken the line says how long the idle
 *           |  rule leaves it alone before your first message. A machine
 *           |  with no MAC address says to turn it on by hand.
 *  Note     |  New always-visible words: the line is the feature, and it
 *           |  appears only for a sleeping node a thread is about to use.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useState } from 'react';
import { useCurrentModel } from '../lib/models';
import { RANK } from '../thread/track';
import { TrackItem } from '../thread/trackStore';
import { Icon } from '../ui/Icon';
import { useWakeLines, type WakeLine, wakeNode, wakeWords } from './wake';
import '../styles/wake.css';

/** What the line says and offers, from Core's numbers. Pure, so the gallery draws every state. */
export function wakeView(line: WakeLine): {
  text: string;
  button: string | null;
  kind: 'asleep' | 'waking' | 'failed' | 'near-cap' | 'manual';
  anyway: boolean;
} {
  if (line.state === 'waking')
    return {
      kind: 'waking',
      text: `${line.name} is waking. The idle rule waits ${line.grace_minutes} min for your first message.`,
      button: null,
      anyway: false,
    };
  if (!line.can_wake)
    return {
      kind: 'manual',
      text: `${line.name} is off. Turn it on by hand, or add its MAC address in Settings → Models.`,
      button: null,
      anyway: false,
    };
  if (line.state === 'failed' && line.failure)
    return {
      kind: 'failed',
      text: `${line.failure.title} ${line.failure.hint}`,
      button: 'Try again',
      anyway: false,
    };
  if (line.cap?.near) {
    return {
      kind: 'near-cap',
      text: line.cap.over
        ? `The monthly GPU cap is reached: $${line.cap.spent_usd.toFixed(2)} of $${line.cap.cap_usd.toFixed(2)}.`
        : `Near the monthly GPU cap: $${line.cap.spent_usd.toFixed(2)} of $${line.cap.cap_usd.toFixed(2)} spent.`,
      button: `Wake anyway${wakeWords(line)}`,
      anyway: true,
    };
  }
  return {
    kind: 'asleep',
    text: `${line.name} is asleep.`,
    button: `Wake now${wakeWords(line)}`,
    anyway: false,
  };
}

export function WakeLineView({
  line,
  pending,
  onWake,
}: {
  line: WakeLine;
  pending: boolean;
  onWake: (anyway: boolean) => void;
}) {
  const v = wakeView(line);
  return (
    <div className="wake-line" role="status" data-kind={v.kind} data-pending={pending || undefined}>
      <Icon name="node" size={14} className="wake-line__icon" />
      <span className="wake-line__text">{v.text}</span>
      {v.button ? (
        <Button
          type="button"
          variant="quiet"
          size="sm"
          className="wake-line__act"
          data-primary={v.kind === 'asleep' || undefined}
          disabled={pending}
          onClick={() => onWake(v.anyway)}
        >
          {pending ? 'Waking…' : v.button}
        </Button>
      ) : null}
    </div>
  );
}

/** The pill's few words for a node's state; the line itself says the rest. */
export function wakeLabel(line: WakeLine): string {
  const v = wakeView(line);
  switch (v.kind) {
    case 'waking':
      return `${line.name} is waking`;
    case 'manual':
      return `${line.name} is off`;
    case 'failed':
      return `${line.name} did not wake`;
    case 'near-cap':
      return 'Near the GPU cap';
    default:
      return `${line.name} is asleep`;
  }
}

export function WakeNotice({ threadId }: { threadId: string }) {
  const model = useCurrentModel(threadId);
  const lines = useWakeLines(threadId, model?.id);
  const [pending, setPending] = useState<string | null>(null);
  const line = lines.data?.[0];
  const kind = line ? wakeView(line).kind : 'asleep';
  // The node does not wake by itself and a send still goes: a pill, warm when it failed or the cap is near.
  return (
    <TrackItem
      id="wake"
      n={
        line
          ? {
              tier: 'pill',
              rank: RANK.wake,
              icon: 'node',
              label: wakeLabel(line),
              tone: kind === 'failed' || kind === 'near-cap' ? 'warn' : 'calm',
              body: (
                <WakeLineView
                  line={line}
                  pending={pending === line.node_id}
                  onWake={(anyway) => {
                    setPending(line.node_id);
                    void wakeNode(line, threadId, anyway).finally(() => {
                      setPending(null);
                      void lines.refetch();
                    });
                  }}
                />
              ),
            }
          : null
      }
    />
  );
}
