import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Box3, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createBodyCustomizer, DEFAULT_BODY_COLOR, DEFAULT_TIRE_COLOR, normalizeTireColor, shellTravelFor} from '../src/customizeBody.mjs';

const directory = new URL('../public/model/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'));
const bytes = await readFile(new URL(manifest.glb, directory));
const {scene} = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
const parts = new Map(manifest.parts.map(part => [part.id, {object: scene.getObjectByName(part.id)}]));
const mesh = id => parts.get(id).object;
const cover = mesh('part-0327');
const housing = mesh('part-0324');
const originalCover = cover.geometry.getAttribute('position').array.slice();
const originalCoverIndices = cover.geometry.getIndex().array.slice();
const originalHousing = housing.geometry.getAttribute('position').array.slice();
const paintedIds = ['part-0320', 'part-0324', 'part-0327'];
const originalMaterials = paintedIds.map(id => mesh(id).material);
const measure = () => new Box3().setFromObject(scene).getSize(new Vector3()).multiplyScalar(1000);
const near = (actual, expected, tolerance = .02) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
const body = createBodyCustomizer(parts);

test('mirrors each complete right tread mesh, retaining outward normals and wheel symmetry', () => {
  body.apply();
  for (const [rightId, leftId] of [['part-0001', 'part-0330'], ['part-0332', 'part-0331']]) {
    const right = mesh(rightId).geometry;
    const left = mesh(leftId).getObjectByName(`${leftId}-tread`).geometry;
    const r = right.getAttribute('position');
    const l = left.getAttribute('position');
    assert.equal(r.count, l.count);
    for (let i = 0; i < r.count; i++) {
      assert.equal(l.getX(i), r.getX(i));
      assert.equal(l.getY(i), r.getY(i));
      near(l.getZ(i) + r.getZ(i), -.040, 1e-8);
      assert.equal(l.getZ(i), Math.fround(-.04 - r.getZ(i)));
      assert.equal(left.getAttribute('normal').getZ(i), -right.getAttribute('normal').getZ(i));
    }
    for (let i = 0; i < right.index.count; i += 3) {
      assert.equal(left.index.getX(i), right.index.getX(i));
      assert.equal(left.index.getX(i + 1), right.index.getX(i + 2));
      assert.equal(left.index.getX(i + 2), right.index.getX(i + 1));
    }
  }
});

test('resizing actual CAD preserves the studs, adjusts outer dimensions and matches the OEM tire hubs', () => {
  const stockPcb = mesh('part-0002').position.clone();
  const wheel = mesh('part-0329').geometry.getAttribute('position');
  const originalWheel = wheel.array.slice();
  for (const [length, width, diameter] of [[101, 104.75, 34], [141, 136.75, 32], [101, 104.75, 36], [119, 123.75, 35.5]]) {
    body.apply({bodyLength: length, bodyWidth: width, wheelDiameter: diameter}, '#ed7435');
    for (const [id, {object}] of parts) object.position.copy(body.offsetFor(id));
    const box = measure();
    near(box.x, length);
    near(box.z, width);
    near(mesh('part-0001').geometry.boundingBox.getSize(new Vector3()).y * 1000, diameter);
    assert.ok(stockPcb.equals(mesh('part-0002').position));
    const adjusted = cover.geometry.getAttribute('position').array;
    for (let i = 0; i < adjusted.length; i += 3) {
      if (originalCover[i + 1] < .032) continue;
      assert.deepEqual(adjusted.slice(i, i + 3), originalCover.slice(i, i + 3));
    }
    for (let i = 0; i < wheel.count; i++) {
      if (Math.hypot(originalWheel[i * 3] - .015, originalWheel[i * 3 + 1] - .006) > .012) continue;
      assert.equal(wheel.getX(i), originalWheel[i * 3]);
      assert.equal(wheel.getY(i), originalWheel[i * 3 + 1]);
    }
  }
  assert.equal(mesh('part-0001').material.color.getHexString(), 'ed7435');
  assert.equal(mesh('part-0331').getObjectByName('part-0331-tread').material.color.getHexString(), 'ed7435');
  assert.equal(normalizeTireColor('#ED7435'), '#ed7435');
  assert.equal(normalizeTireColor('banana'), DEFAULT_TIRE_COLOR);
});

test('the stock corner seams stay closed and the lid faces keep their winding throughout resizing', () => {
  const pointsAt = (positions, y) => Array.from({length: positions.length / 3}, (_, index) => index * 3)
    .filter(index => Math.abs(positions[index + 1] - y) < 1e-6);
  const xzDistance = (a, i, b, j) => Math.hypot(a[i] - b[j], a[i + 2] - b[j + 2]);
  const housingTop = pointsAt(originalHousing, .028);
  const coverTop = pointsAt(originalCover, .031);
  const cornerSeams = pointsAt(originalCover, .028).flatMap(lower => {
    const wall = housingTop.find(index => xzDistance(originalHousing, index, originalCover, lower) < 1e-6);
    const upper = coverTop.find(index => xzDistance(originalCover, index, originalCover, lower) < 1e-7);
    return wall == null || upper == null ? [] : [{wall, lower, upper}];
  });
  assert.ok(cornerSeams.length >= 24, 'the original model must contain all four rounded seams');
  const fixedPoints = Array.from({length: originalCover.length / 3}, (_, index) => index * 3)
    .filter(index => !cornerSeams.some(({lower}) => xzDistance(originalCover, index, originalCover, lower) < 1e-7));

  for (const [bodyLength, bodyWidth, wheelDiameter] of [
    [101, 104.75, 34], [120, 104.75, 34], [101, 136.75, 34],
    [121, 118.75, 34], [141, 136.75, 32], [101, 104.75, 36], [101, 104.75, 34],
  ]) {
    body.apply({bodyLength, bodyWidth, wheelDiameter});
    const positions = cover.geometry.getAttribute('position').array;
    const shell = housing.geometry.getAttribute('position').array;
    for (const {wall, lower, upper} of cornerSeams) {
      near(xzDistance(shell, wall, positions, lower) * 1000, 0, .005);
      near(xzDistance(positions, lower, positions, upper) * 1000, 0, .005);
    }
    for (const i of fixedPoints) {
      assert.equal(positions[i], originalCover[i]);
      assert.equal(positions[i + 1], originalCover[i + 1]);
      assert.equal(positions[i + 2], originalCover[i + 2]);
    }
    const indices = cover.geometry.getIndex().array;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const y = positions[a + 1];
      if (y !== positions[b + 1] || y !== positions[c + 1] || ![.028, .031].some(level => Math.abs(y - level) < 1e-7)) continue;
      const area = (positions[b] - positions[a]) * (positions[c + 2] - positions[a + 2])
        - (positions[c] - positions[a]) * (positions[b + 2] - positions[a + 2]);
      assert.ok(area * (y > .03 ? -1 : 1) > 0, 'lid cap contains a flipped or degenerate triangle');
    }
  }
  assert.deepEqual(cover.geometry.getAttribute('position').array, originalCover);
  assert.deepEqual(cover.geometry.getIndex().array, originalCoverIndices);
});

test('the roof grid travel matches the actual lid edges for short and expanded cars', () => {
  assert.deepEqual(shellTravelFor(), {lengthTravel: 0, widthTravel: 0});
  for (const values of [
    {bodyLength: 101, bodyWidth: 104.75, wheelDiameter: 36},
    {bodyLength: 133, bodyWidth: 128.75, wheelDiameter: 33.25},
    {bodyLength: 141, bodyWidth: 136.75, wheelDiameter: 32},
  ]) {
    const {lengthTravel, widthTravel} = shellTravelFor(values);
    body.apply(values);
    const {min, max} = cover.geometry.boundingBox;
    near(min.x, -.063 - lengthTravel, 1e-7);
    near(max.x, .031 + lengthTravel, 1e-7);
    near(min.z, -.04999994 - widthTravel, 1e-7);
    near(max.z, .01 + widthTravel, 1e-7);
  }
});

test('the shell color is isolated from the tires, internal mechanism and source materials', () => {
  const interior = mesh('part-0321').material;
  const wheelHub = mesh('part-0329').material;
  const stockHex = originalMaterials.map(material => material.color.getHexString());
  assert.equal('#' + stockHex.at(-1), DEFAULT_BODY_COLOR);
  assert.equal(originalMaterials.at(-1), wheelHub);
  assert.equal(wheelHub, interior);

  body.apply({}, '#654321', '#123AbC');
  const paint = paintedIds.map(id => mesh(id).material);
  paint.forEach((material, index) => {
    assert.notEqual(material, originalMaterials[index]);
    assert.equal(material.color.getHexString(), '123abc');
  });
  assert.equal(wheelHub.color.getHexString(), stockHex.at(-1));
  assert.equal(interior.color.getHexString(), stockHex.at(-1));
  assert.equal(mesh('part-0001').material.color.getHexString(), '654321');

  body.apply({}, null, null);
  assert.deepEqual(paint.map(material => material.color.getHexString()), stockHex);
  assert.equal(mesh('part-0001').material.color.getHexString(), DEFAULT_TIRE_COLOR.slice(1));
});
