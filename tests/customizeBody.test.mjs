import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Box3, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createBodyCustomizer, DEFAULT_TIRE_COLOR, normalizeTireColor} from '../src/customizeBody.mjs';

const directory = new URL('../public/model/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'));
const bytes = await readFile(new URL(manifest.glb, directory));
const {scene} = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
const parts = new Map(manifest.parts.map(part => [part.id, {object: scene.getObjectByName(part.id)}]));
const mesh = id => parts.get(id).object;
const cover = mesh('part-0327');
const originalCover = cover.geometry.getAttribute('position').array.slice();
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
