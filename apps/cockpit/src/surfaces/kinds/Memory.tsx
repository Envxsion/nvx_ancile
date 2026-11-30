/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: memory ("remember this?")
 *  Ref      |  roadmap DI1, GU1, M2 · DI3f
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show one line a model offered for memory, where it
 *           |  would apply and why, and let the person keep it: only
 *           |  their press writes memory, and only through the memory
 *           |  module (a commit, with Undo).
 *  How      |  The line is editable before Keep (Edit shows it in a
 *           |  box; what is kept is what the box holds). Keep, Edit
 *           |  and Not now. If the new line would replace one already
 *           |  kept, nothing is written: both are shown side by side
 *           |  and the person says which stays. An offer made after
 *           |  outside content carries the outside mark in the frame's
 *           |  provenance line; a private notebook's line stays in it,
 *           |  and the card says so. Once kept the card says where and
 *           |  offers Undo. The model's words are only text nodes.
 *  Note     |  A second press while one is on its way does nothing.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { MemoryCard, Surface } from '@nvx/contracts';
import { useState } from 'react';
import type { LastingClient } from '../lasting/api';
import { useLasting } from '../lasting/useLasting';

export function Memory({ surface, client }: { surface: Surface; client: LastingClient }) {
  const L = useLasting(surface.id, client);
  const card = L.card?.kind === 'memory' ? L.card : null;
  const [editing, setEditing] = useState(false);
  const [line, setLine] = useState<string | null>(null);

  if (!card)
    return L.error ? (
      <p className="sf__state sf__state--bad" role="alert">
        {L.error}
      </p>
    ) : (
      <div className="sf__wait" aria-hidden="true" />
    );

  const open = card.state === 'ready' || card.state === 'declined' || card.state === 'undone';
  const working = L.busy !== null;
  const set = (c: MemoryCard) => {
    L.setCard(c);
    setEditing(false);
    setLine(null);
  };
  const kept = line === null ? {} : { line };

  return (
    <div className="sf-lasting" data-kind="memory" data-state={card.state}>
      <p className="sf__ask">Remember this?</p>

      {card.state === 'conflict' && card.conflict ? (
        <div className="sf-diff" role="group" aria-label="Two lines that disagree">
          <div className="sf-diff__side">
            <p className="sf__note sf-diff__label" data-text="meta">
              Already kept
            </p>
            <p className="sf-lasting__line">{card.conflict.old}</p>
          </div>
          <div className="sf-diff__side">
            <p className="sf__note sf-diff__label" data-text="meta">
              New
            </p>
            <p className="sf-lasting__line">{card.conflict.new}</p>
          </div>
        </div>
      ) : editing && open ? (
        <div className="sf-lasting__edit">
          <label className="sf-field__label" htmlFor={`${surface.id}-line`}>
            The line to keep
          </label>
          <textarea
            id={`${surface.id}-line`}
            className="sf-input sf-input--long"
            rows={2}
            defaultValue={card.line}
            onChange={(e) => setLine(e.target.value)}
          />
        </div>
      ) : (
        <p className="sf-lasting__line">{card.line}</p>
      )}

      {card.why && card.state !== 'conflict' ? <p className="sf__note">{card.why}</p> : null}

      <p className="sf__note" data-text="meta">
        {card.state === 'done' && card.kept
          ? `Kept in ${card.target}.`
          : `Applies to ${card.target}.${card.scope_note ? ` ${card.scope_note}` : ''}`}
      </p>

      {card.state === 'conflict' ? (
        <p className="sf__state" role="status">
          This disagrees with a line you already keep. Nothing has been written. Which stays?
        </p>
      ) : card.state === 'done' ? (
        <p className="sf__state" role="status">
          {card.note ?? 'Kept.'}
        </p>
      ) : card.state === 'undone' ? (
        <p className="sf__state" role="status">
          Taken back. The memory file is as it was.
        </p>
      ) : card.state === 'declined' ? (
        <p className="sf__state" role="status">
          {card.note ?? 'Not now.'}
        </p>
      ) : card.note ? (
        <p className="sf__state" role="status">
          {card.note}
        </p>
      ) : null}

      <div className="sf__row">
        {card.state === 'conflict' ? (
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              busy={L.busy === 'new'}
              disabled={working}
              onClick={() => L.run('new', () => client.choose(surface.id, 'new'), set)}
            >
              Use the new line
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              busy={L.busy === 'old'}
              disabled={working}
              onClick={() => L.run('old', () => client.choose(surface.id, 'old'), set)}
            >
              Keep the old line
            </Button>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              disabled={working}
              onClick={() =>
                L.run(
                  'decline',
                  () => client.decline(surface.id),
                  (c) => L.setCard(c),
                )
              }
            >
              Not now
            </Button>
          </>
        ) : open ? (
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              busy={L.busy === 'keep'}
              disabled={working || (line !== null && line.trim() === '')}
              onClick={() => L.run('keep', () => client.keep(surface.id, kept), set)}
            >
              Keep
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={working}
              aria-pressed={editing}
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? 'Done editing' : 'Edit'}
            </Button>
            {card.state === 'ready' ? (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                disabled={working}
                onClick={() =>
                  L.run(
                    'decline',
                    () => client.decline(surface.id),
                    (c) => L.setCard(c),
                  )
                }
              >
                Not now
              </Button>
            ) : null}
          </>
        ) : card.state === 'done' && card.kept?.commit ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            busy={L.busy === 'undo'}
            disabled={working}
            onClick={() => L.run('undo', () => client.memoryUndo(surface.id), set)}
          >
            Undo
          </Button>
        ) : null}
      </div>
      {L.error ? (
        <p className="sf__state sf__state--bad" role="alert">
          {L.error}
        </p>
      ) : null}
    </div>
  );
}
