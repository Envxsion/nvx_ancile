/**
 * ------------------------------------------------------------------
 *  Title    |  The component families: controls, inputs, toggles, tabs
 *  Ref      |  UO1a (§3 States, §8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each family's behaviour that a look cannot show: the
 *           |  keyboard (arrows, Home, End), disabled, busy and
 *           |  invalid, and the classes each form puts on the element
 *           |  (the stylesheets key on them).
 *  How      |  Render the Aperture components bare in jsdom and drive
 *           |  them with real events.
 * ------------------------------------------------------------------
 */

import {
  Button,
  buttonClass,
  Checkbox,
  IconButton,
  Input,
  inputClass,
  RadioGroup,
  SearchField,
  Segmented,
  Select,
  Switch,
  Tabs,
  TextArea,
  tabClass,
  tabsClass,
} from '@nvx/aperture';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { read, stripComments, topRules } from './tokenCss';

const A = '../../../packages/aperture/src/';

describe('controls (Button, IconButton)', () => {
  it('is a button of type button by default, in the secondary form', () => {
    render(<Button>Start node</Button>);
    const b = screen.getByRole('button', { name: 'Start node' });
    expect(b.getAttribute('type')).toBe('button');
    expect(b.className).toBe('ap-btn ap-btn--secondary');
  });

  it('puts each form, size and the block on the element', () => {
    render(
      <>
        <Button variant="primary" size="sm" block className="mine">
          Send message
        </Button>
        <IconButton label="Close" size="xs">
          x
        </IconButton>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Send message' }).className).toBe(
      'ap-btn ap-btn--primary ap-btn--sm ap-btn--block mine',
    );
    expect(screen.getByRole('button', { name: 'Close' }).className).toBe(
      'ap-btn ap-btn--bar ap-btn--xs ap-btn--icon',
    );
    expect(buttonClass({ variant: 'link-danger' })).toBe('ap-btn ap-btn--link ap-btn--link-danger');
  });

  it('busy keeps the label, says so to a screen reader and ignores the click', () => {
    const onClick = vi.fn();
    render(
      <Button busy onClick={onClick}>
        Saving
      </Button>,
    );
    const b = screen.getByRole('button', { name: 'Saving' });
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b.hasAttribute('data-busy')).toBe(true);
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('a legacy data-busy counts as busy too', () => {
    render(<Button data-busy="">Working</Button>);
    expect(screen.getByRole('button').getAttribute('aria-busy')).toBe('true');
  });

  it('disabled never fires', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Delete
      </Button>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('the menu form says it opens a menu and draws a chevron', () => {
    render(<Button menu>Sort</Button>);
    const b = screen.getByRole('button', { name: 'Sort' });
    expect(b.getAttribute('aria-haspopup')).toBe('menu');
    expect(b.querySelector('.ap-btn__chev')).not.toBeNull();
  });
});

describe('inputs (Input, TextArea, Select, SearchField)', () => {
  it('invalid sets aria-invalid, which the look reads', () => {
    render(<Input aria-label="Name" invalid />);
    const i = screen.getByRole('textbox', { name: 'Name' });
    expect(i.getAttribute('aria-invalid')).toBe('true');
    expect(i.className).toBe('ap-input');
  });

  it('a number field uses tabular figures; size and mono are classes', () => {
    render(<Input type="number" aria-label="Count" size="sm" mono />);
    expect(screen.getByRole('spinbutton').className).toBe(
      'ap-input ap-input--sm ap-input--mono ap-input--number',
    );
    expect(inputClass({ size: 'sm' })).toBe('ap-input ap-input--sm');
  });

  it('a text area and a select keep their native element', () => {
    render(
      <>
        <TextArea aria-label="Notes" disabled />
        <Select aria-label="Model" defaultValue="b">
          <option value="a">A</option>
          <option value="b">B</option>
        </Select>
      </>,
    );
    const t = screen.getByRole('textbox', { name: 'Notes' }) as HTMLTextAreaElement;
    expect(t.tagName).toBe('TEXTAREA');
    expect(t.disabled).toBe(true);
    const s = screen.getByRole('combobox', { name: 'Model' }) as HTMLSelectElement;
    expect(s.className).toContain('ap-input--select');
    expect(s.value).toBe('b');
  });

  it('search shows clear only with a query, and clears', () => {
    const onClear = vi.fn();
    const { rerender } = render(
      <SearchField aria-label="Find" value="" onChange={() => {}} onClear={onClear} />,
    );
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    rerender(<SearchField aria-label="Find" value="memo" onChange={() => {}} onClear={onClear} count={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.getByText('3')).toBeTruthy();
  });
});

function Seg() {
  const [v, setV] = useState<'a' | 'b' | 'c'>('a');
  return (
    <Segmented
      label="View"
      value={v}
      onChange={setV}
      options={[
        { value: 'a', label: 'Day' },
        { value: 'b', label: 'Night', disabled: true },
        { value: 'c', label: 'Auto' },
      ]}
    />
  );
}

describe('toggles (Switch, Checkbox, RadioGroup, Segmented)', () => {
  it('a switch hands back the next value; on is aria-checked', () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} label="Sync" />);
    const s = screen.getByRole('switch', { name: 'Sync' });
    expect(s.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(s);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('a disabled switch does not change', () => {
    const onChange = vi.fn();
    render(<Switch checked onChange={onChange} label="Sync" disabled />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a checkbox can be mixed, and turns on from mixed', () => {
    const onChange = vi.fn();
    render(
      <Checkbox checked="mixed" onChange={onChange}>
        Every source
      </Checkbox>,
    );
    const c = screen.getByRole('checkbox', { name: 'Every source' });
    expect(c.getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(c);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('the arrow keys move a segmented choice and its focus, skipping what cannot be chosen', () => {
    render(<Seg />);
    const day = screen.getByRole('radio', { name: 'Day' });
    day.focus();
    fireEvent.keyDown(day, { key: 'ArrowRight' });
    const auto = screen.getByRole('radio', { name: 'Auto' });
    expect(auto.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(auto);
    fireEvent.keyDown(auto, { key: 'Home' });
    expect(screen.getByRole('radio', { name: 'Day' }).getAttribute('aria-checked')).toBe('true');
    // Only the choice is in the tab order.
    expect(screen.getByRole('radio', { name: 'Auto' }).tabIndex).toBe(-1);
  });

  it('a radio group moves with End and names its options', () => {
    const onChange = vi.fn();
    render(
      <RadioGroup
        label="Keep"
        value="mine"
        onChange={onChange}
        options={[
          { value: 'mine', label: 'Mine', hint: 'The version you wrote' },
          { value: 'theirs', label: 'Theirs' },
        ]}
      />,
    );
    const mine = screen.getByRole('radio', { name: /Mine/ });
    fireEvent.keyDown(mine, { key: 'End' });
    expect(onChange).toHaveBeenCalledWith('theirs');
    expect(screen.getByRole('radiogroup', { name: 'Keep' })).toBeTruthy();
  });
});

describe('tabs', () => {
  const tabs = [
    { id: 'files', label: 'Files' },
    { id: 'inbox', label: 'Inbox', count: 2 },
    { id: 'history', label: 'History' },
  ] as const;

  function T({ form }: { form?: 'top' | 'side' | 'pills' }) {
    const [v, setV] = useState<(typeof tabs)[number]['id']>('files');
    return (
      <Tabs
        form={form}
        label="Memory"
        value={v}
        onChange={setV}
        tabs={[...tabs]}
        panelId={(id) => `panel-${id}`}
      />
    );
  }

  it('top tabs move with left and right, and the choice follows focus', () => {
    render(<T />);
    const files = screen.getByRole('tab', { name: 'Files' });
    expect(files.getAttribute('aria-controls')).toBe('panel-files');
    fireEvent.keyDown(files, { key: 'ArrowLeft' });
    const history = screen.getByRole('tab', { name: 'History' });
    expect(history.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(history);
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('horizontal');
  });

  it('side tabs move with up and down', () => {
    render(<T form="side" />);
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('vertical');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Files' }), { key: 'ArrowDown' });
    expect(screen.getByRole('tab', { name: /Inbox/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('gives a Radix list the same classes', () => {
    expect(tabsClass('pills', 'x')).toBe('ap-tabs ap-tabs--pills x');
    expect(tabClass()).toBe('ap-tab');
  });
});

describe('the family sheets', () => {
  const sheets = ['button.css', 'input.css', 'toggle.css', 'tabs.css'];

  it.each(sheets)('%s uses tokens only: no literal colour', (f) => {
    const css = stripComments(read(A + f));
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\(\s*[0-9]/);
  });

  it.each(sheets)('%s has top-level rules only', (f) => {
    const css = stripComments(read(A + f));
    expect(css).not.toMatch(/@layer\b/);
    for (const r of topRules(css)) expect(r.body, r.prelude).not.toMatch(/[^-\w]\.[\w-]+[^{}]*\{/);
  });

  it.each(sheets)('%s draws focus inside the box', (f) => {
    const css = stripComments(read(A + f));
    const focus = topRules(css).filter(
      (r) => r.prelude.includes(':focus-visible') && /outline:/.test(r.body),
    );
    expect(focus.length, f).toBeGreaterThan(0);
    for (const r of focus.filter((x) => /outline-offset/.test(x.body)))
      expect(r.body, r.prelude).toMatch(
        /outline-offset:\s*calc\(var\(--focus-w\) \* -1\)|outline-offset:\s*2px/,
      );
  });

  it('on is ink, never the signal: no switch, check or radio fills with violet', () => {
    const css = stripComments(read(`${A}toggle.css`));
    for (const r of topRules(css).filter((x) => /aria-checked='true'|:checked/.test(x.prelude)))
      expect(r.body, r.prelude).not.toMatch(/var\(--signal/);
  });
});
