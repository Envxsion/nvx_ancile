/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: compose, drawn
 *  Ref      |  roadmap DI1, GU1 (CMP1) · spec DI3 §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the card a model laid out, from the checked tree,
 *           |  with the blocks in `surfaces/a2ui/blocks`, and give
 *           |  its buttons their two results.
 *  How      |  The card keeps the person's values (ticks, toggles,
 *           |  notes) in a store of its own, saved on this computer.
 *           |  A button that sends writes them as the model's next
 *           |  message (the hidden structured answer, with the mark
 *           |  the thread leaves out); a button that acts hands its
 *           |  registry action to the host, which asks the permission
 *           |  gate on the real arguments. Nothing on a card runs
 *           |  except through one of those two.
 * ------------------------------------------------------------------
 */

import type { ComposeBlock, ComposeSpec, Surface } from '@nvx/contracts';
import { Fragment, type ReactNode, useMemo } from 'react';
import { useAnswer, useThreadId } from '../../lib/threadContext';
import { BLOCKS } from '../a2ui/blocks';
import { composeAnswerText } from '../a2ui/blocks/answer';
import { createKeep } from '../a2ui/blocks/keep';
import type { BlockEnv } from '../a2ui/blocks/types';

export function Compose({
  surface,
  spec,
  busy = false,
  onAct,
  send,
}: {
  surface: Pick<Surface, 'id' | 'spec' | 'private' | 'tainted'>;
  spec: ComposeSpec;
  busy?: boolean;
  onAct(blockId: string, registryAction: string): void;
  /** How the hidden answer goes: the next message in the thread by default (a test hands its own). */
  send?: (text: string) => void;
}) {
  const threadId = useThreadId();
  const answer = useAnswer();
  const keep = useMemo(() => createKeep(surface.id), [surface.id]);
  const env = useMemo<BlockEnv>(() => {
    const e: BlockEnv = {
      surfaceId: surface.id,
      keep,
      isPrivate: surface.private,
      busy,
      canSend: send !== undefined || threadId !== null,
      send(label) {
        const text = composeAnswerText(surface, label, keep);
        if (send) return send(text);
        if (threadId)
          void import('../../lib/turns').then((m) =>
            m.sendMessage({ threadId, parentId: answer?.messageId ?? null, text }),
          );
      },
      act: onAct,
      render: (blocks) => draw(blocks, e),
    };
    return e;
  }, [surface, keep, busy, onAct, send, threadId, answer?.messageId]);

  return (
    <div className="cb" data-private={surface.private ? '' : undefined}>
      {spec.title ? <h3 className="cb__title">{spec.title}</h3> : null}
      {env.render(spec.blocks)}
    </div>
  );
}

function draw(blocks: ComposeBlock[] | undefined, env: BlockEnv): ReactNode {
  return (blocks ?? []).map((b, i) => {
    const C = BLOCKS[b.type];
    return C ? (
      <Fragment key={b.id ?? `${b.type}${i}`}>
        <C b={b} env={env} kids={draw(b.children, env)} />
      </Fragment>
    ) : null;
  });
}
