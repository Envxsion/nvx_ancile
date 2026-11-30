import type { Part } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { toSdkMessages } from '../../src/gateway/convert';

describe('parts → provider messages', () => {
  it('splits one assistant turn into assistant and tool messages in order', () => {
    const parts: Part[] = [
      { type: 'text', text: 'Reading it.' },
      { type: 'tool_call', call_id: 'c1', tool: 'fs_read', args: { path: 'a.md' } },
      { type: 'tool_result', call_id: 'c1', ok: true, result: { content: 'A' } },
      { type: 'reasoning', text: 'hidden' },
      { type: 'text', text: 'It says A.' },
    ];
    const out = toSdkMessages([
      { role: 'user', content: 'what is in a.md?' },
      { role: 'assistant', content: '', parts },
    ]);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(out[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: 'Reading it.' },
        { type: 'tool-call', toolCallId: 'c1', toolName: 'fs_read', input: { path: 'a.md' } },
      ],
    });
    // SC3a: a tool's result reaches the model as marked data (gateway/untrusted.ts), not as bare JSON.
    const result = (out[2] as { content: { output: { type: string; value: string } }[] }).content[0]?.output;
    expect(result?.type).toBe('text');
    expect(result?.value).toMatch(
      /^<untrusted kind="tool" origin="fs_read" id="([0-9a-f]{12})">\n\{"content":"A"\}\n<\/untrusted id="\1">/,
    );
    expect(out[2]).toMatchObject({
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'fs_read' }],
    });
    expect(out[3]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'It says A.' }] });
  });

  it('tells the model plainly when a call was declined', () => {
    const out = toSdkMessages([
      {
        role: 'assistant',
        content: '',
        parts: [
          { type: 'tool_call', call_id: 'c1', tool: 'fs_write', args: {} },
          { type: 'tool_result', call_id: 'c1', ok: false, result: 'declined', declined_reason: 'not now' },
        ],
      },
    ]);
    expect(out[1]).toMatchObject({
      role: 'tool',
      content: [{ output: { type: 'error-text', value: 'The user declined this call: not now' } }],
    });
  });

  it('gives a tool call that never got a result a plain one, which every provider would otherwise reject (PV4)', () => {
    const out = toSdkMessages([
      {
        role: 'assistant',
        content: '',
        parts: [
          { type: 'text', text: 'Let me check.' },
          { type: 'tool_call', call_id: 'c9', tool: 'x', args: {} },
        ],
      },
    ]);
    expect(out.map((m) => m.role)).toEqual(['assistant', 'tool']);
    expect(out[1]).toMatchObject({
      content: [
        { type: 'tool-result', toolCallId: 'c9', output: { value: 'No result was recorded for this call.' } },
      ],
    });
  });

  it('keeps plain-text messages as they are', () => {
    expect(
      toSdkMessages([
        { role: 'system', content: 's' },
        { role: 'user', content: 'u' },
        { role: 'assistant', content: 'a' },
      ]),
    ).toEqual([
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
      { role: 'assistant', content: [{ type: 'text', text: 'a' }] },
    ]);
  });
});
