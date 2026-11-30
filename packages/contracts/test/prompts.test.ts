/**
 * W3: the pure rules shared by Core, the Cockpit and Knowledge's tests: which names a prompt asks for, how a
 * value is put in, the command name a prompt gets in the composer, and what a model's answer to a
 * transformation is worth keeping.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CreatePersonaRequest,
  CreatePromptRequest,
  cleanResult,
  fillPrompt,
  outcomeOf,
  slashName,
  variablesOf,
} from '../src/prompts';

describe('variables', () => {
  it('reads each name once, in order, with or without spaces inside the braces', () => {
    expect(variablesOf('Hi {{ name }}, about {{topic}} and {{name}} and {{ _x1 }}.')).toEqual([
      'name',
      'topic',
      '_x1',
    ]);
  });
  it('ignores what is not a name: a number first, a dash, empty braces, one brace', () => {
    expect(variablesOf('{{1a}} {{a-b}} {{}} {x} {{ a b }}')).toEqual([]);
  });
  it('fills in one pass, so a value cannot rewrite the prompt', () => {
    expect(fillPrompt('A {{a}} B {{b}}', { a: '{{b}}', b: 'two' })).toEqual({
      text: 'A {{b}} B two',
      missing: [],
    });
  });
  it('names what is missing and leaves it as typed', () => {
    expect(fillPrompt('{{a}} {{b}} {{a}}', { a: ' ', c: 'x' })).toEqual({
      text: '{{a}} {{b}} {{a}}',
      missing: ['a', 'b'],
    });
  });
  it('does not take "constructor" or "toString" as a value that exists', () => {
    expect(fillPrompt('{{constructor}} {{toString}}', {}).missing).toEqual(['constructor', 'toString']);
  });
});

describe('the name after the slash', () => {
  it('is lower case words joined by hyphens, without accents or marks', () => {
    expect(slashName('Résumé: a Page!')).toBe('resume-a-page');
    expect(slashName('  --  ')).toBe('prompt');
    // A name that starts with a digit gets a letter first, so typing it in full is read as a command.
    expect(slashName('2024 notes')).toBe('p-2024-notes');
    expect(slashName('x'.repeat(100))).toHaveLength(40);
  });
});

describe('a transformation result', () => {
  it('removes closed thinking text, whatever the tag is called', () => {
    expect(cleanResult('<think>hmm</think>\n\nThe answer.')).toBe('The answer.');
    expect(cleanResult('<THINKING type="x">a\nb</THINKING>Done <reasoning>no</reasoning>now')).toBe(
      'Done now',
    );
  });
  it('removes a thinking block that was never closed, and one whose opening was cut off', () => {
    expect(cleanResult('Fine.<think>and then I')).toBe('Fine.');
    expect(cleanResult('planning it out</think>The summary.')).toBe('The summary.');
  });
  it('keeps the words around a tag it does not know', () => {
    expect(cleanResult('Use <b>bold</b> and <thinker>x</thinker>.')).toBe(
      'Use <b>bold</b> and <thinker>x</thinker>.',
    );
  });
  it('is kept only when something is left and the model did not stop on the length limit', () => {
    expect(outcomeOf('A summary.', 'stop')).toEqual({ keep: true, text: 'A summary.' });
    expect(outcomeOf('A summary.', undefined)).toEqual({ keep: true, text: 'A summary.' });
    expect(outcomeOf('A summary that is cut o', 'length')).toEqual({ keep: false, reason: 'length' });
    expect(outcomeOf('<think>only thoughts</think>  ', 'stop')).toEqual({ keep: false, reason: 'empty' });
    expect(outcomeOf('', 'stop')).toEqual({ keep: false, reason: 'empty' });
    expect(outcomeOf('x', 'content_filter')).toEqual({ keep: false, reason: 'refused' });
  });
});

/** The list Knowledge's tests read too (test_transformations.py): one rule, two implementations. */
describe('the shared list of answers and what is kept', () => {
  const file = join(import.meta.dirname, 'fixtures', 'transform-outcomes.json');
  const { cases } = JSON.parse(readFileSync(file, 'utf8')) as {
    cases: { name: string; raw: string; finish: string | null; keep?: string; skip?: string }[];
  };
  it('has cases', () => expect(cases.length).toBeGreaterThan(10));
  for (const c of cases)
    it(c.name, () => {
      expect(outcomeOf(c.raw, c.finish)).toEqual(
        c.keep !== undefined ? { keep: true, text: c.keep } : { keep: false, reason: c.skip },
      );
    });
});

describe('requests', () => {
  it('a persona prompt fits the thread persona line, so nothing is cut when it is chosen', () => {
    expect(CreatePersonaRequest.safeParse({ name: 'a', prompt: 'x'.repeat(1000) }).success).toBe(true);
    expect(CreatePersonaRequest.safeParse({ name: 'a', prompt: 'x'.repeat(1001) }).success).toBe(false);
  });
  it('a prompt asks for a name and a body and nothing else', () => {
    expect(CreatePromptRequest.safeParse({ name: ' ', body: 'x' }).success).toBe(false);
    expect(CreatePromptRequest.safeParse({ name: 'a', body: 'x', surprise: 1 }).success).toBe(false);
    expect(CreatePromptRequest.parse({ name: 'a', body: 'x' })).toMatchObject({
      kind: 'prompt',
      notebook_id: null,
      model: null,
      apply_to_new_sources: false,
    });
  });
});
