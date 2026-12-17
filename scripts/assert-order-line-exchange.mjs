import assert from 'node:assert/strict';
import { calculateOrderLineExchange } from '../server/order-lines.mjs';

assert.deepEqual(calculateOrderLineExchange(1000, 300, 500, 1000), { newTotalCents: 1200, amountDueCents: 200, creditCents: 0 });
assert.deepEqual(calculateOrderLineExchange(1000, 500, 300, 1000), { newTotalCents: 800, amountDueCents: 0, creditCents: 200 });
assert.deepEqual(calculateOrderLineExchange(1000, 400, 400, 700), { newTotalCents: 1000, amountDueCents: 300, creditCents: 0 });
assert.deepEqual(calculateOrderLineExchange(1000, 400, 700, 500), { newTotalCents: 1300, amountDueCents: 800, creditCents: 0 });

for (const values of [[-1, 0, 0, 0], [1.5, 0, 0, 0], [Number.MAX_SAFE_INTEGER + 1, 0, 0, 0]]) {
  assert.throws(() => calculateOrderLineExchange(...values), RangeError);
}
