/**
 * ------------------------------------------------------------------
 *  Title    |  Model gone notice
 *  Ref      |  docs/errors.md (model.gone) · thread/model-gone-store.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Above the composer when a send, edit or regenerate named
 *           |  a model that is no longer there: says which, and offers a
 *           |  model picker right there to send it again.
 *  How      |  The picker lists the chat models that can answer now,
 *           |  preset to Core's suggestion (the thread's model, else the
 *           |  default route's first). "Send with this model" calls the
 *           |  stored resend; the notice clears when it is accepted.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Select } from '@nvx/aperture';
import { useState } from 'react';
import { useModels } from '../lib/data';
import { pickDefaultModel } from '../lib/defaultModel';
import { Icon } from '../ui/Icon';
import { clearModelGone, useModelGoneStore } from './model-gone-store';
import { RANK } from './track';
import { TrackItem } from './trackStore';
import '../styles/cclive.css';

export function ModelGoneNotice({ threadId }: { threadId: string }) {
  const gone = useModelGoneStore((s) => s.byThread[threadId]);
  const models = useModels();
  const [picked, setPicked] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  if (!gone) return <TrackItem id="model-gone" n={null} />;

  const ready = (models.data ?? []).filter((m) => m.chat !== false && (m.status ?? 'ready') === 'ready');
  const preset =
    gone.suggested && ready.some((m) => m.id === gone.suggested)
      ? gone.suggested
      : pickDefaultModel(ready)?.id;
  const pick = picked && ready.some((m) => m.id === picked) ? picked : (preset ?? '');

  const body = (
    <div className="cc-notice" data-kind="model_gone" role="alert">
      <Icon name="warn" size={14} className="cc-notice__icon" />
      <div className="cc-notice__text">
        <p>
          <strong>{gone.words?.heading ?? `${gone.modelId} is no longer available.`}</strong>{' '}
          {gone.words?.body ?? 'It was removed or renamed. Pick another model to send it again.'}
        </p>
      </div>
      <div className="cc-notice__acts">
        <label className="sr-only" htmlFor={`model-gone-${threadId}`}>
          Model
        </label>
        <Select
          id={`model-gone-${threadId}`}
          size="sm"
          value={pick}
          onChange={(e) => setPicked(e.target.value)}
        >
          {ready.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!pick || sending}
          onClick={() => {
            setSending(true);
            void gone
              .again(pick)
              .then((ok) => {
                if (ok) clearModelGone(threadId);
              })
              .finally(() => setSending(false));
          }}
        >
          Send with this model
        </Button>
        <IconButton type="button" size="xs" label="Dismiss" onClick={() => clearModelGone(threadId)}>
          <Icon name="close" size={11} />
        </IconButton>
      </div>
    </div>
  );
  // The turn cannot go until another model is picked: a blocker.
  return (
    <TrackItem
      id="model-gone"
      n={{
        tier: 'blocker',
        rank: RANK.modelGone,
        icon: 'warn',
        label: 'Model no longer available',
        tone: 'fail',
        body,
      }}
    />
  );
}
