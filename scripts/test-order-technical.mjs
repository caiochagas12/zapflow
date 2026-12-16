import assert from 'node:assert/strict';
import { decodeSpecification, withSpecification } from '../server/order-technical-data.mjs';

assert.equal(decodeSpecification('  gravação a laser  '), 'gravação a laser');
assert.equal(decodeSpecification('x'.repeat(5000)).length, 4000);
assert.equal(decodeSpecification({ private: true }), '');
const previous = JSON.stringify({ composition: [{ product_id: 'p1', quantity: 2 }], personalizationRequired: true });
const saved = JSON.parse(withSpecification(previous, '  Azul marinho  '));
assert.deepEqual(saved.composition, [{ product_id: 'p1', quantity: 2 }]);
assert.equal(saved.personalizationRequired, true);
assert.equal(saved.specification, '  Azul marinho  ');
assert.equal(JSON.parse(withSpecification('[]', 'Acabamento fosco')).composition.length, 0);
console.log('Order technical isolated checks passed.');
