/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the inputs family
 *  Ref      |  UO1a · contracts/families.ts (aperture.inputs)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every field form in every state the contract declares:
 *           |  rest, hover, focus, disabled, invalid (error), empty,
 *           |  hard text, every form and size, and search.
 *  How      |  One board per state, each field with its label and,
 *           |  when invalid, the line that says what to fix.
 * ------------------------------------------------------------------
 */

import { Input, SearchField, Select, TextArea } from '@nvx/aperture';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { inputs } from '../contracts/families';
import { Board, dataStatesNa, Group } from './familyBoard';

type Mode = 'rest' | 'disabled' | 'invalid' | 'empty' | 'hard' | 'forms' | 'search';

const field: CSSProperties = { display: 'grid', gap: 5, minWidth: 0, flex: '1 1 200px' };
const lab: CSSProperties = { fontSize: 'var(--t-small)', fontWeight: 600, color: 'var(--ink)' };
const bad: CSSProperties = { fontSize: 'var(--t-small)', color: 'var(--fail)' };

function Field({
  id,
  label,
  children,
  error,
}: {
  id: string;
  label: string;
  children: ReactNode;
  error?: string;
}) {
  return (
    <div style={field}>
      <label htmlFor={id} style={lab}>
        {label}
      </label>
      {children}
      {error ? (
        <span id={`${id}-err`} style={bad}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

function Search({ c }: { c: StoryCtx }) {
  const [q, setQ] = useState(c.hard ? c.str.label : 'memory');
  return (
    <SearchField
      aria-label="Search sources"
      placeholder="Search sources"
      value={q}
      onChange={(e) => setQ(e.target.value)}
      onClear={() => setQ('')}
      count={q ? 12 : undefined}
    />
  );
}

function Inputs({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const off = mode === 'disabled';
  const invalid = mode === 'invalid';
  const empty = mode === 'empty';
  const text = mode === 'hard' ? c.str.title : 'Research notes';
  const err = (s: string) => (invalid ? s : undefined);
  return (
    <Board label="Fields">
      <Group title="Text">
        <Field
          id="f-name"
          label="Notebook name"
          error={err('Give the notebook a name of 1 to 80 characters.')}
        >
          <Input
            id="f-name"
            data-demo="text"
            disabled={off}
            invalid={invalid}
            aria-describedby={invalid ? 'f-name-err' : undefined}
            placeholder="Name this notebook"
            defaultValue={empty ? undefined : text}
          />
        </Field>
        <Field id="f-max" label="Most tokens" error={err('Use a whole number from 1 to 200,000.')}>
          <Input
            id="f-max"
            type="number"
            disabled={off}
            invalid={invalid}
            aria-describedby={invalid ? 'f-max-err' : undefined}
            placeholder="4000"
            defaultValue={empty ? undefined : invalid ? -3 : 4000}
          />
        </Field>
      </Group>
      <Group title="Choice and long text">
        <Field id="f-model" label="Model">
          <Select id="f-model" disabled={off} invalid={invalid} defaultValue="haiku">
            <option value="haiku">Haiku</option>
            <option value="sonnet">{mode === 'hard' ? c.str.label : 'Sonnet'}</option>
          </Select>
        </Field>
        <Field id="f-notes" label="Notes" error={err('Notes can be 2,000 characters at most.')}>
          <TextArea
            id="f-notes"
            rows={3}
            disabled={off}
            invalid={invalid}
            aria-describedby={invalid ? 'f-notes-err' : undefined}
            placeholder="What this notebook is for"
            defaultValue={empty ? undefined : mode === 'hard' ? c.str.paragraph : 'Sources on soil carbon.'}
          />
        </Field>
      </Group>
      {mode === 'forms' || mode === 'search' ? (
        <>
          <Group title="Search">
            <div style={{ ...field, flexBasis: '100%' }}>
              <Search c={c} />
            </div>
          </Group>
          <Group title="Small and mono">
            <Field id="f-sm" label="Filter">
              <Input id="f-sm" size="sm" defaultValue="today" />
            </Field>
            <Field id="f-key" label="Key name">
              <Input id="f-key" mono defaultValue="ANTHROPIC_API_KEY" />
            </Field>
          </Group>
          <Group title="Read only">
            <Field id="f-ro" label="Folder">
              <Input id="f-ro" readOnly defaultValue="C:/Users/notes" />
            </Field>
          </Group>
        </>
      ) : null}
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <Inputs c={c} mode={mode} />,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.inputs',
  title: 'Fields',
  minTile: [240, 240],
  maturity: 'draft',
  contract: inputs,
  meta: { layer: 2, intent: 'write', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A field never waits: the form around it shows that something is loading.'),
    empty: state('empty'),
    error: state('invalid'),

    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: '[data-demo="text"]' }]),
    focus: state('rest', [{ do: 'focus', target: '[data-demo="text"]' }]),
    disabled: state('disabled'),
    hardText: state('hard'),
    forms: state('forms'),
    search: state('search'),
  },
});
