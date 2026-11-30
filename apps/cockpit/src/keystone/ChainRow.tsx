/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the preview of a chain
 *  Ref      |  K4a · item 2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Before a chain runs, say every step and the rung that
 *           |  decides it, so Enter starts nothing you have not read.
 *  How      |  One answer row. Its first line is the chain; under it
 *           |  each step on its own line with who decides it, what it
 *           |  asks, and whether it has an Undo.
 *  Note     |  A step that asks (a second Enter, a hold, a typed name)
 *           |  says so here, and the chain will pause there.
 * ------------------------------------------------------------------
 */

import { Command } from 'cmdk';
import { Icon } from '../ui/Icon';
import type { StepView } from './steps';
import type { KItem } from './types';
import { undoWords } from './useRun';

export function ChainRow({
  item,
  views,
  onChoose,
}: {
  item: KItem;
  views: readonly StepView[];
  onChoose: (item: KItem) => void;
}) {
  return (
    <Command.Item
      value={item.key}
      disabled={!!item.disabled}
      className="keystone__answer"
      onSelect={() => onChoose(item)}
    >
      <Icon name={item.icon} size={15} />
      <span className="ap-cmd__stack">
        <span className="keystone__answer-title" dir="auto">
          {item.title}
        </span>
        {views.map((v) => (
          <span key={`${v.index}-${v.words}`} className="mute keystone__answer-detail" dir="auto">
            {v.index + 1}. Decided by {v.rungWords}
            {v.asks !== 'none' ? '; the chain pauses here' : ''}
            {undoWords(v.undo) ? `. ${undoWords(v.undo)}` : ''}
          </span>
        ))}
      </span>
      <span className="mute ap-cmd__meta">{item.disabled ?? 'Enter starts it'}</span>
    </Command.Item>
  );
}
