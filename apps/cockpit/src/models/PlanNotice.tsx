/**
 * ------------------------------------------------------------------
 *  Title    |  "Your plan can answer this"
 *  Ref      |  docs/claude-code.md (Plan or key) · roadmap MD3 (GR12)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When a thread's model bills an Anthropic API key per
 *           |  use and the same Claude line is ready on your Claude
 *           |  plan, say so once and let the person choose.
 *  How      |  One line above the composer with two buttons: "Use my
 *           |  plan" switches this thread to the matching Claude Code
 *           |  model through the picker's own chooseModel; "Keep the
 *           |  API key" dismisses. Either answer is remembered for the
 *           |  thread (state/ui.ts planNoticeDone), so it never comes
 *           |  back for that thread.
 *  Note     |  Nothing is ever switched automatically.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useModels } from '../lib/data';
import { chooseModel, useCurrentModel } from '../lib/models';
import { useUi } from '../state/ui';
import { RANK } from '../thread/track';
import { TrackItem } from '../thread/trackStore';
import { Icon } from '../ui/Icon';
import { billingWords, planTwinOf } from './billing';
import '../styles/cclive.css';

export function PlanNotice({ threadId }: { threadId: string }) {
  const done = useUi((s) => !!s.planNoticeDone[threadId]);
  const dismiss = useUi((s) => s.dismissPlanNotice);
  const models = useModels().data ?? [];
  const current = useCurrentModel(threadId);
  const twin = done ? null : planTwinOf(current, models);
  const body =
    twin && current && twin.billing ? (
      <div className="cc-notice" data-kind="plan_choice" role="status">
        <Icon name="key" size={14} className="cc-notice__icon" />
        <div className="cc-notice__text">
          <p>
            <strong>{current.name} bills your Anthropic API key per use.</strong> {billingWords(twin.billing)}{' '}
            can answer this as Claude Code, which uses its own tools instead of this notebook's.
          </p>
        </div>
        <div className="cc-notice__acts">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              dismiss(threadId);
              void chooseModel(twin, threadId);
            }}
          >
            Use my plan
          </Button>
          <Button type="button" variant="quiet" size="sm" onClick={() => dismiss(threadId)}>
            Keep the API key
          </Button>
        </div>
      </div>
    ) : null;
  // An offer, never a stop: a pill.
  return (
    <TrackItem
      id="plan"
      n={
        body
          ? {
              tier: 'pill',
              rank: RANK.plan,
              icon: 'key',
              label: 'Your plan can answer this',
              tone: 'calm',
              body,
            }
          : null
      }
    />
  );
}
