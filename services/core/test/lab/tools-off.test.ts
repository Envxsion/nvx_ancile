/**
 * ------------------------------------------------------------------
 *  Title    |  The lab's engine never gets a subagent tool
 *  Ref      |  AE1 (Appendix E, question 2) · lab/tools-off.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A subagent's permission asks go to a session Core's
 *           |  bridge does not answer, so the run would wait until its
 *           |  deadline. Until Core runs subagents itself, every prompt
 *           |  hides the engine's `task` tool, and the map that does it
 *           |  can hold `false` and nothing else (a `true` becomes an
 *           |  allow rule that skips Core's bridge).
 *  How      |  The builder and its guard on their own, then the real
 *           |  engine client with a stubbed fetch: the body of every
 *           |  prompt is read and every value in `tools` must be false.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpEngine } from '../../src/lab/engine-client';
import { assertOnlyOff, LAB_TOOLS_OFF, toolsOff } from '../../src/lab/tools-off';

afterEach(() => vi.unstubAllGlobals());

describe('toolsOff', () => {
  it('builds a map of false and nothing else, for any names', () => {
    for (const names of [[], ['task'], ['task', 'webfetch', 'todowrite'], ['true', '__proto__x']]) {
      const map = toolsOff(...names);
      expect(Object.keys(map).sort()).toEqual([...new Set(names)].sort());
      for (const v of Object.values(map)) expect(v).toBe(false);
    }
  });

  it('cannot be changed after it is built', () => {
    const map = toolsOff('task') as Record<string, unknown>;
    expect(() => {
      map.task = true;
    }).toThrow();
    expect(map.task).toBe(false);
  });

  it('is what the lab sends: the subagent tool, off', () => {
    expect(LAB_TOOLS_OFF).toEqual({ task: false });
  });
});

describe('assertOnlyOff', () => {
  it('lets a map of false through unchanged', () => {
    expect(assertOnlyOff({ task: false })).toEqual({ task: false });
  });

  it('refuses a map that holds true, saying which tool, before anything is sent', () => {
    expect(() => assertOnlyOff({ task: false, edit: true })).toThrow(
      expect.objectContaining({ code: 'lab.tool_switch_on', context: { tool: 'edit' } }),
    );
  });

  it('refuses anything that is not exactly false', () => {
    for (const v of [true, 1, 'false', null, undefined, {}])
      expect(() => assertOnlyOff({ task: v })).toThrow();
  });
});

describe('the engine client', () => {
  function engine() {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init: RequestInit) => {
        sent.push({ url: String(url), body: JSON.parse(String(init.body ?? '{}')) });
        return new Response(null, { status: 204 });
      }),
    );
    return { engine: new HttpEngine('http://engine.test', 'pw'), sent };
  }

  it('hides the subagent tool on every prompt', async () => {
    const { engine: e, sent } = engine();
    await e.prompt('ses_1', '/ws/labs/thr_1', 'fix the bug');
    await e.prompt('ses_1', '/ws/labs/thr_1', 'and again');
    const prompts = sent.filter((s) => s.url.includes('/prompt_async'));
    expect(prompts).toHaveLength(2);
    for (const p of prompts) expect(p.body.tools).toEqual({ task: false });
  });

  it('never sends a tools map that holds true, whichever prompt it is', async () => {
    const { engine: e, sent } = engine();
    await e.prompt('ses_1', '/ws', 'a');
    await e.prompt('ses_2', '/ws', 'b');
    for (const s of sent) {
      const tools = (s.body.tools ?? {}) as Record<string, unknown>;
      for (const v of Object.values(tools)) expect(v).toBe(false);
    }
  });

  it('keeps the prompt itself as it was', async () => {
    const { engine: e, sent } = engine();
    await e.prompt('ses_1', '/ws', 'fix the bug');
    expect(sent[0]?.body.parts).toEqual([{ type: 'text', text: 'fix the bug' }]);
  });
});
