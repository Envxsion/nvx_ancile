/**
 * Actions on a finished tool step (row CH8): the step's menu, Copy output, Run again, Save output as a
 * source, and "Allow this tool for this thread", which is declared and not built.
 */
import { actionsFor } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const addText = vi.fn(async () => ({ id: 'src_1' }));
vi.mock('../src/lib/notebooks', () => ({
  addText: (...a: unknown[]) => (addText as never as (...x: unknown[]) => unknown)(...a),
}));
const copyText = vi.fn();
vi.mock('../src/menus/help', () => ({ copyText: (...a: unknown[]) => copyText(...a) }));

import {
  copyOutput,
  outputTitle,
  REPEAT_ARGS_MAX,
  repeatRequest,
  runAgain,
  saveOutputAsSource,
} from '../src/lib/stepActions';
import { stepTarget } from '../src/menus/bindings/step';
import { buildMenu, flatten } from '../src/menus/model';

const noop = () => {};
const ctx = (over: Partial<Parameters<typeof stepTarget>[0]> = {}) => ({
  id: 'call_1',
  hasResult: true,
  threadId: 'thr_1',
  notebookId: 'nb_1',
  copy: noop,
  runAgain: noop,
  saveSource: noop,
  ...over,
});

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  addText.mockClear();
  copyText.mockClear();
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => vi.unstubAllGlobals());

describe('the step menu', () => {
  it('offers the three live actions, with Allow for this thread declared and never drawn', () => {
    const labels = flatten(buildMenu(stepTarget(ctx()))).map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining(['Copy output', 'Run again', 'Save output as a source']));
    expect(labels).not.toContain('Allow this tool for this thread');
    const planned = actionsFor('step', { planned: true }).find((x) => x.id === 'allow-tool-for-thread');
    expect(planned?.planned).toBe(true);
    expect(planned?.risk).toBe('privileged');
    // Not bound either: nothing in this menu can make a grant.
    expect(Object.keys(stepTarget(ctx()).bindings)).not.toContain('allow-tool-for-thread');
  });

  it('puts the three in the quick row', () => {
    const m = buildMenu(stepTarget(ctx()));
    expect(m.quick.map((i) => i.action)).toEqual([
      'copy-step-output',
      'run-again',
      'save-step-output-as-source',
    ]);
  });

  it('hides output actions while there is no output, and keeps Run again', () => {
    const labels = flatten(buildMenu(stepTarget(ctx({ hasResult: false })))).map((i) => i.label);
    expect(labels).toContain('Run again');
    expect(labels).not.toContain('Copy output');
    expect(labels).not.toContain('Save output as a source');
  });

  it('shows Save as a source disabled, with the reason, outside a notebook', () => {
    const item = flatten(buildMenu(stepTarget(ctx({ notebookId: null })))).find(
      (i) => i.action === 'save-step-output-as-source',
    );
    expect(item?.disabled).toMatch(/notebook/i);
  });

  it('calls the handlers it was given', () => {
    const copy = vi.fn();
    const again = vi.fn();
    const save = vi.fn();
    const items = flatten(buildMenu(stepTarget(ctx({ copy, runAgain: again, saveSource: save }))));
    for (const a of ['copy-step-output', 'run-again', 'save-step-output-as-source'])
      items.find((i) => i.action === a)?.run();
    expect([copy, again, save].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });
});

describe('Run again', () => {
  it('writes the request in the thread box and runs nothing itself', () => {
    const seen: CustomEvent[] = [];
    const on = (e: Event) => seen.push(e as CustomEvent);
    window.addEventListener('ancile:composer-insert', on);
    runAgain('thr_1', 'fs_write', { path: '/work/a.txt', content: 'hi' });
    window.removeEventListener('ancile:composer-insert', on);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.detail.threadId).toBe('thr_1');
    expect(seen[0]?.detail.text).toContain('Run fs_write again with the same input');
    expect(seen[0]?.detail.text).toContain('"/work/a.txt"');
    // No call to Core: the agent's own call goes through permissions/decide when the person sends it.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does nothing without a thread', () => {
    const on = vi.fn();
    window.addEventListener('ancile:composer-insert', on);
    runAgain(null, 'fs_write', {});
    window.removeEventListener('ancile:composer-insert', on);
    expect(on).not.toHaveBeenCalled();
  });

  it('names the tool alone for an empty input, and leaves a very long input to the thread', () => {
    expect(repeatRequest('git_status', {})).toBe('Run git_status again.');
    const big = repeatRequest('fs_write', { content: 'x'.repeat(REPEAT_ARGS_MAX + 10) });
    expect(big).toBe('Run fs_write again with the same input as the step above.');
  });
});

describe('Copy output and Save output as a source', () => {
  it('copies the output through the shared copy helper', () => {
    copyOutput('result text');
    expect(copyText).toHaveBeenCalledWith('result text', 'the output');
  });

  it('saves through the existing text-source path, into the thread’s notebook', async () => {
    expect(await saveOutputAsSource('nb_1', 'mcp__github__list_issues', 'a list')).toBe(true);
    expect(addText).toHaveBeenCalledWith('nb_1', 'a list', 'Output of github list issues');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('saves nothing outside a notebook or without output', async () => {
    expect(await saveOutputAsSource(null, 'fs_read', 'x')).toBe(false);
    expect(await saveOutputAsSource('nb_1', 'fs_read', '   ')).toBe(false);
    expect(addText).not.toHaveBeenCalled();
  });

  it('titles the source by the tool, in one short line', () => {
    expect(outputTitle('fs_read')).toBe('Output of fs read');
    expect(outputTitle('').length).toBeGreaterThan(0);
  });
});
