/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the lists family
 *  Ref      |  UO1d · contracts/barsListsTables.ts (aperture.lists)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Rows in every state the contract declares: rest, hover,
 *           |  press, focus, selected, active, disabled, loading, empty,
 *           |  error, hard text, quiet actions and the arrival.
 *  How      |  Live lists; hover, press and focus come from the real input.
 * ------------------------------------------------------------------
 */

import { IconButton, List, ListRow } from '@nvx/aperture';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { lists as contract } from '../contracts/barsListsTables';
import { Board, dataStatesNa, Group } from './familyBoard';
import { Icon } from './Icon';

type Mode = 'dense' | 'rest' | 'selected' | 'active' | 'disabled' | 'hard' | 'loading' | 'empty' | 'error';

function ListsBoard({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const none = () => undefined;
  if (mode === 'loading' || mode === 'empty' || mode === 'error')
    return (
      <Board label="Lists">
        <Group title="Runs" column>
          <List
            label="Runs"
            loading={mode === 'loading'}
            empty={mode === 'empty' ? 'No runs yet. Start one from a thread.' : undefined}
            error={
              mode === 'error'
                ? 'Could not load runs. Check that Core is running, then try again.'
                : undefined
            }
          />
        </Group>
      </Board>
    );
  if (mode === 'dense')
    return (
      <Board label="Lists">
        <Group title="Sidebar" column>
          <div style={{ minWidth: 0, width: '100%' }} data-demo="list">
            <List label="Threads" bare>
              <ListRow
                dense
                active
                title="Plan the launch week"
                onSelect={none}
                body={
                  <>
                    <Icon name="thread" size={14} />
                    <span className="ap-row__title">Plan the launch week</span>
                    <span className="ap-row__meta">3 min</span>
                  </>
                }
              />
              <ListRow
                dense
                lead={<Icon name="thread" size={14} />}
                title="Notes from the call"
                onSelect={none}
              />
              <ListRow dense lead={<Icon name="thread" size={14} />} title={c.str.title} onSelect={none} />
            </List>
          </div>
        </Group>
      </Board>
    );
  const act = (
    <IconButton size="sm" label="More for this row">
      <Icon name="more" size={14} />
    </IconButton>
  );
  const lead = <Icon name="file" size={14} />;
  return (
    <Board label="Lists">
      <Group title="Notebooks" column>
        <div style={{ minWidth: 0, width: '100%' }} data-demo="list">
          <List label="Notebooks" typeahead>
            <ListRow lead={lead} title="Research" meta="3 threads" onSelect={none} actions={act} />
            <ListRow
              lead={lead}
              title={mode === 'hard' ? c.str.title : 'Draft chapters'}
              meta={mode === 'hard' ? c.str.label : '2 threads'}
              selected={mode === 'selected'}
              active={mode === 'active'}
              onSelect={none}
              actions={act}
            />
            <ListRow
              lead={lead}
              title="Archive"
              meta="12 threads"
              disabled={mode === 'disabled'}
              onSelect={none}
              actions={act}
            />
            <ListRow lead={lead} title="Scratch" meta="1 thread" onSelect={none} actions={act} />
          </List>
        </div>
      </Group>
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <ListsBoard c={c} mode={mode} />,
  ...(play ? { play } : {}),
});
const main = '[data-demo="list"] .ap-row:nth-child(1) .ap-row__main';

export default defineStories({
  id: 'aperture.lists',
  title: 'Lists',
  minTile: [240, 240],
  maturity: 'draft',
  contract,
  meta: { layer: 2, intent: 'read', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: main }]),
    press: state('rest', [{ do: 'hold', target: main }]),
    focus: state('rest', [{ do: 'focus', target: main }]),
    selected: state('selected'),
    disabled: state('disabled'),
    loading: state('loading'),
    empty: state('empty'),
    error: state('error'),
    hardText: state('hard'),
    active: state('active'),
    actions: state('rest', [
      { do: 'focus', target: '[data-demo="list"] .ap-row:nth-child(1) .ap-row__actions button' },
    ]),
    arrive: state('rest'),
    dense: state('dense'),
  },
});
