/**
 * AV1: what an approval is bound to. The hash is made from the canonical form of the arguments, so how they
 * were spelled on the wire does not matter and what they say does; a tool can name fields that are new on every
 * try; and the tool and action are part of the answer, so a call with no arguments cannot ride another tool's yes.
 */
import { describe, expect, it } from 'vitest';
import { approvedFor, bindingArgs, hashArgs } from '../../src/permissions/argsHash';

describe('the canonical form', () => {
  it('does not care about key order, at any depth', () => {
    const a = { title: 'Notes', body: { lines: ['one', 'two'], meta: { a: 1, b: 2 } } };
    const b = { body: { meta: { b: 2, a: 1 }, lines: ['one', 'two'] }, title: 'Notes' };
    expect(hashArgs(a)).toBe(hashArgs(b));
  });

  it('does not care how the JSON was spaced', () => {
    const tight = JSON.parse('{"title":"Notes","tags":["a","b"],"n":1}');
    const loose = JSON.parse('{\n  "n" : 1 ,\r\n  "tags" : [ "a" ,\n "b" ],\n\t"title"  :  "Notes"\n}');
    expect(hashArgs(tight)).toBe(hashArgs(loose));
  });

  it('changes when any value really changes', () => {
    const base = { title: 'Notes', body: 'Hello', n: 1, tags: ['a', 'b'], on: true };
    const same = hashArgs(base);
    for (const changed of [
      { ...base, title: 'Notes ' },
      { ...base, body: 'hello' },
      { ...base, n: 2 },
      { ...base, tags: ['b', 'a'] },
      { ...base, on: false },
      { ...base, extra: null },
      { title: 'Notes', body: 'Hello', n: 1, tags: ['a', 'b'] },
    ])
      expect(hashArgs(changed), JSON.stringify(changed)).not.toBe(same);
  });

  it('keeps the spaces and line endings inside a string: a draft’s text is its content', () => {
    expect(hashArgs({ body: 'a\nb' })).not.toBe(hashArgs({ body: 'a\r\nb' }));
    expect(hashArgs({ body: 'a b' })).not.toBe(hashArgs({ body: 'a  b' }));
    expect(hashArgs({ body: 'a' })).not.toBe(hashArgs({ body: 'a\n' }));
  });

  it('tells a missing argument from a null one, and no arguments from an empty object', () => {
    expect(hashArgs({ a: 1 })).not.toBe(hashArgs({ a: 1, b: null }));
    expect(hashArgs(undefined)).toBe(hashArgs(null));
    expect(hashArgs({})).not.toBe(hashArgs(null));
  });
});

describe('fields a tool says are new on every try', () => {
  const first = {
    to: 'a@example.com',
    body: 'Hi',
    requested_at: '2026-10-22T10:00:00Z',
    meta: { id: 'r1', k: 1 },
  };
  const retry = {
    to: 'a@example.com',
    body: 'Hi',
    requested_at: '2026-10-22T10:00:09Z',
    meta: { id: 'r2', k: 1 },
  };

  it('are left out, and nothing else is', () => {
    const volatile = ['requested_at', 'meta.id'];
    expect(hashArgs(first, volatile)).toBe(hashArgs(retry, volatile));
    expect(hashArgs({ ...retry, body: 'Hi!' }, volatile)).not.toBe(hashArgs(first, volatile));
    expect(hashArgs({ ...retry, meta: { id: 'r2', k: 2 } }, volatile)).not.toBe(hashArgs(first, volatile));
    expect(hashArgs({ ...retry, to: 'b@example.com' }, volatile)).not.toBe(hashArgs(first, volatile));
  });

  it('are only left out when the tool says so: by default a timestamp is content', () => {
    expect(hashArgs(first)).not.toBe(hashArgs(retry));
  });

  it('are left out of every element of a list on the way', () => {
    const a = {
      items: [
        { id: 'x1', text: 'one' },
        { id: 'x2', text: 'two' },
      ],
    };
    const b = {
      items: [
        { id: 'y1', text: 'one' },
        { id: 'y2', text: 'two' },
      ],
    };
    expect(hashArgs(a, ['items.id'])).toBe(hashArgs(b, ['items.id']));
    expect(hashArgs({ items: [{ id: 'y1', text: 'ONE' }] }, ['items.id'])).not.toBe(
      hashArgs({ items: [{ id: 'y1', text: 'one' }] }, ['items.id']),
    );
  });

  it('do nothing when they are not there, or when the arguments are not an object', () => {
    expect(hashArgs({ a: 1 }, ['nope', 'a.b.c'])).toBe(hashArgs({ a: 1 }));
    expect(hashArgs('text', ['a'])).toBe(hashArgs('text'));
    expect(hashArgs(null, ['a'])).toBe(hashArgs(null));
    expect(hashArgs({ a: 1 }, ['', '.', '..'])).toBe(hashArgs({ a: 1 }));
  });

  it('never change what was passed in', () => {
    const args = { a: 1, meta: { id: 'r1', k: 1 } };
    const before = structuredClone(args);
    bindingArgs(args, ['meta.id', 'a']);
    expect(args).toEqual(before);
  });

  it('a key called __proto__ is just a key', () => {
    const args = JSON.parse('{"__proto__": {"x": 1}, "a": 1}');
    expect(() => hashArgs(args, ['__proto__'])).not.toThrow();
    expect(hashArgs(args, ['__proto__'])).toBe(hashArgs({ a: 1 }));
  });
});

describe('approvedFor', () => {
  const args = { path: 'a.md', content: 'x' };
  const approval = { approved_args_hash: hashArgs(args), tool: 'fs_write', action: 'fs.write' };

  it('is true for the same arguments, however they are spelled', () => {
    expect(approvedFor(approval, args)).toBe(true);
    expect(approvedFor(approval, { content: 'x', path: 'a.md' })).toBe(true);
    expect(approvedFor(approval, { ...args, content: 'y' })).toBe(false);
  });

  it('needs the tool and the action to be the approval’s own when the call names them', () => {
    expect(approvedFor(approval, args, { tool: 'fs_write', action: 'fs.write' })).toBe(true);
    expect(approvedFor(approval, args, { tool: 'fs_delete', action: 'fs.write' })).toBe(false);
    expect(approvedFor(approval, args, { tool: 'fs_write', action: 'fs.delete' })).toBe(false);
  });

  it('a call with no arguments cannot ride another tool’s yes', () => {
    const yes = { approved_args_hash: hashArgs({}), tool: 'notes_list', action: 'notes.list' };
    expect(approvedFor(yes, {}, { tool: 'notes_list', action: 'notes.list' })).toBe(true);
    expect(approvedFor(yes, {}, { tool: 'notes_wipe', action: 'notes.wipe' })).toBe(false);
  });

  it('hashes by the tool’s volatile fields', () => {
    const volatile = ['at'];
    const yes = { approved_args_hash: hashArgs({ a: 1, at: 1 }, volatile), tool: 't', action: 't.do' };
    expect(approvedFor(yes, { a: 1, at: 2 }, { volatile })).toBe(true);
    expect(approvedFor(yes, { a: 1, at: 2 })).toBe(false);
  });

  it('an answer with no hash vouches for nothing', () => {
    expect(approvedFor({ approved_args_hash: null }, args)).toBe(false);
  });
});
