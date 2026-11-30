/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: tags
 *  Ref      |  W2 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The tag panel (one thread, a selection of many),
 *           |  the chips under a thread's title, a full set of 20,
 *           |  tags in a long language, and the panel when the list
 *           |  of tags in use cannot be read.
 * ------------------------------------------------------------------
 */

import { coreDown } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ThreadTags } from '../threadinfo/ThreadDetails';
import { TagPanel } from './TagPanel';

const noop = () => undefined;
const inuse = (c: StoryCtx) =>
  c.api('GET', '/tags', {
    items: c.list({ normal: 4, hard: 30 }, (i) => ({
      tag: c.hard ? `${c.str.unbroken}${i}` : (['energy', 'tides', 'kite plans', 'draft'][i % 4] ?? 'tag'),
      count: 9 - (i % 9),
    })),
  });
const panel = (node: React.ReactNode) => (
  <div
    className="threaddetails m-glass-thick"
    style={{ position: 'static', width: '100%', maxHeight: 'none' }}
  >
    {node}
  </div>
);
const tags = (c: StoryCtx, n: number) =>
  c.list(n, (i) => ({ tag: c.hard ? `${c.str.unbroken}${i}` : `topic ${i + 1}` }));

export default defineStories({
  id: 'tags.panel',
  title: 'Tags',
  minTile: [300, 640],
  maturity: 'draft',
  meta: { layer: 3, intent: 'write', attention: 'low' },
  states: {
    loading: na('Tags in use load in the background; the box works without them.'),
    empty: (c) => {
      inuse(c);
      return panel(<TagPanel threads={1} have={[]} onAdd={noop} onRemove={noop} />);
    },
    error: (c) => {
      c.api('GET', '/tags', coreDown);
      return panel(<TagPanel threads={1} have={tags(c, 2)} onAdd={noop} onRemove={noop} />);
    },
    partial: (c) => {
      inuse(c);
      return panel(<TagPanel threads={1} have={tags(c, 3)} onAdd={noop} onRemove={noop} />);
    },
    cancelled: na(
      'Tags change at once and Undo is on the notice; a staged selection is dropped by closing the panel.',
    ),
    offline: (c) => {
      c.api('GET', '/tags', coreDown);
      return panel(<TagPanel threads={1} have={[]} onAdd={noop} onRemove={noop} />);
    },
    private: na('Tags are your own words on your own threads; a private notebook changes nothing here.'),
    noKey: na('Tagging calls no model.'),
    overBudget: na('Tagging calls no model.'),
    modelUnavailable: na('Tagging calls no model.'),
    twentyTags: (c) => {
      inuse(c);
      return panel(
        <TagPanel
          threads={1}
          have={tags(c, 20)}
          onAdd={noop}
          onRemove={noop}
          note="A thread can carry 20 tags, and this would give it 21. Take some off first."
        />,
      );
    },
    selection: (c) => {
      inuse(c);
      return panel(
        <TagPanel
          staged
          threads={c.hard ? 480 : 12}
          have={c.list(3, (i) => ({
            tag: c.hard ? `${c.str.unbroken}${i}` : (['energy', 'tides', 'draft'][i] ?? 't'),
            count: 12 - i * 4,
          }))}
          onAdd={noop}
          onRemove={noop}
        />,
      );
    },
    chips: (c) => (
      <div className="thread__head" style={{ flexWrap: 'wrap' }}>
        <ThreadTags
          tags={c.list({ normal: 4, hard: 20 }, (i) =>
            c.hard ? `${c.str.unbroken}${i}` : (['energy', 'tides', 'kite plans', 'draft'][i % 4] ?? 'tag'),
          )}
        />
      </div>
    ),
  },
});
