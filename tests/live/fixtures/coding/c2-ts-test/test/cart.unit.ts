import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discountPercent, itemCount, subtotalCents, totalCents } from '../src/cart.ts';

const line = (qty: number, unitCents = 100) => ({ sku: 'X', unitCents, qty });

test('items are counted across lines', () => {
  assert.equal(itemCount([line(2), line(3)]), 5);
});

test('the subtotal is units times price', () => {
  assert.equal(subtotalCents([line(2, 250), line(1, 100)]), 600);
});

test('no discount under 10 items', () => {
  assert.equal(discountPercent(9), 0);
});

test('10% off from 10 items', () => {
  assert.equal(discountPercent(10), 10);
  assert.equal(totalCents([line(10)]), 900);
});

test('15% off from 20 items', () => {
  assert.equal(discountPercent(20), 15);
  assert.equal(totalCents([line(20)]), 1700);
});

test('15% off above 20 items', () => {
  assert.equal(discountPercent(25), 15);
});
