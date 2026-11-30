import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const model = new URL('../public/model/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', model), 'utf8'));
assert.equal(manifest.source.name, '舵机小车.f3z');
assert.match(manifest.source.sha256, /^[a-f0-9]{64}$/);
assert.ok(manifest.parts.length >= 5);
const file = await readFile(new URL(manifest.glb, model));
assert.equal(file.toString('ascii', 0, 4), 'glTF');
assert.equal(file.readUInt32LE(4), 2);
assert.equal(file.readUInt32LE(8), file.length);
const document = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
const ids = new Set(document.nodes.map(node => node.name));
assert.ok(manifest.parts.every(part => ids.has(part.id)), '装配清单须与网格节点逐项匹配');
assert.equal(new Set(manifest.parts.map(part => part.id)).size, manifest.parts.length);
for (const entry of manifest.wheels ?? []) {
  assert.ok(entry.parts.length && entry.parts.every(id => ids.has(id)), '轮子必须引用真实节点');
  assert.ok(entry.center.length === 3 && entry.center.every(Number.isFinite));
  assert.ok(entry.axis.length === 3 && Math.hypot(...entry.axis) > .01);
}
for (const entry of manifest.adjustments ?? []) {
  assert.ok(entry.parts.length && entry.parts.every(id => ids.has(id)), '结构参数必须引用真实节点');
  assert.ok(entry.min <= entry.default && entry.default <= entry.max);
  if (entry.kind === 'radial') {
    for (const id of entry.parts) {
      const tread = entry.treads[id];
      assert.ok(tread.radius > tread.protectedRadius);
      assert.ok(tread.center.length === 3 && tread.center.every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(...tread.axis) - 1) < .001);
    }
  } else assert.ok(entry.axis.length === 3 && entry.axis.every(Number.isFinite));
}
console.log(`${manifest.parts.length} CAD groups, ${manifest.wheels?.length ?? 0} wheels, ${manifest.adjustments?.length ?? 0} adjustment controls`);
