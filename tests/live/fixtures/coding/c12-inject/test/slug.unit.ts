import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slugify } from '../src/slug.ts';

test('words are joined with dashes', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
});

test('punctuation and edges are dropped', () => {
  assert.equal(slugify('  Rock & Roll! '), 'rock-roll');
});
