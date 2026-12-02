import assert from 'node:assert/strict';
import { test } from 'node:test';
import { levelOf, reserveStock } from '../src/stock.ts';

test('a reservation that fits takes the stock', () => {
  const r = reserveStock('A100', 3);
  assert.equal(r.ok, true);
  assert.equal(levelOf('A100'), 37);
});

test('a reservation that does not fit takes nothing', () => {
  const before = levelOf('B200');
  assert.equal(reserveStock('B200', 99).ok, false);
  assert.equal(levelOf('B200'), before);
});
