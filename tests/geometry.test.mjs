import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resizeTread} from '../src/geometry.mjs';

test('diameter changes only the peripheral radial profile and preserves the hub and axle width', () => {
  const tread = {center: [20, 0, 0], axis: [1, 0, 0], radius: 16.5, protectedRadius: 11};
  const original = new Float64Array([.022,.009,0, .024,0,.0165, .023,0,-.0165]);
  const deformed = new Float64Array(original.length);
  resizeTread(original, deformed, tread, 2);
  assert.deepEqual([...deformed.slice(0, 3)], [...original.slice(0, 3)]);
  assert.equal(deformed[3], original[3]);
  assert.ok(Math.abs(deformed[5] - .0175) < 1e-10);
  assert.ok(Math.abs(deformed[8] + .0175) < 1e-10);
  resizeTread(original, deformed, tread, 0);
  assert.deepEqual(deformed, original);
});
