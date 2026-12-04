import {ShapeUtils, Vector2} from 'three';

// The Fusion lid has planar caps at Y=28 and 31 mm. Boundary vertices are
// duplicated by the CAD mesh at face transitions, so identify them by position.
const levels = [.028, .031];
const pointKey = (positions, index) => {
  const offset = index * 3;
  return Math.round(positions[offset] * 1e8) + '/' + Math.round(positions[offset + 2] * 1e8);
};
const pointAt = (positions, index) => new Vector2(positions[index * 3], positions[index * 3 + 2]);

function readContours(positions, edges, representatives) {
  const loops = [];
  while (edges.size) {
    const first = edges.keys().next().value;
    let current = first;
    const loop = [];
    do {
      loop.push(representatives.get(current));
      const next = edges.get(current).keys().next().value;
      edges.delete(current);
      current = next;
    } while (current !== first);
    loops.push(loop);
  }
  return loops.sort((a, b) => {
    const area = loop => Math.abs(ShapeUtils.area(loop.map(index => pointAt(positions, index))));
    return area(b) - area(a);
  });
}

export function prepareLid(geometry, positions) {
  const originalIndices = geometry.getIndex().array.slice();
  const sideIndices = [];
  const levelsData = levels.map(() => ({edges: new Map(), representatives: new Map()}));
  for (let i = 0; i < originalIndices.length; i += 3) {
    const triangle = originalIndices.subarray(i, i + 3);
    const face = levels.findIndex(y => triangle.every(index => Math.abs(positions[index * 3 + 1] - y) < 1e-7));
    if (face < 0) {
      sideIndices.push(...triangle);
      continue;
    }
    const {edges, representatives} = levelsData[face];
    for (let j = 0; j < 3; j++) {
      const fromIndex = triangle[j];
      const from = pointKey(positions, fromIndex);
      const to = pointKey(positions, triangle[(j + 1) % 3]);
      representatives.set(from, fromIndex);
      const opposite = edges.get(to);
      if (opposite?.delete(from)) {
        if (!opposite.size) edges.delete(to);
      } else {
        if (!edges.has(from)) edges.set(from, new Set());
        edges.get(from).add(to);
      }
    }
  }

  const caps = levelsData.map(({edges, representatives}, index) => {
    const [outline, ...holes] = readContours(positions, edges, representatives);
    return {outline, holes, facingUp: index === 1, vertices: [outline, ...holes].flat()};
  });
  const outlineKeys = new Set(caps.flatMap(({outline}) => outline.map(index => pointKey(positions, index))));
  const rim = [];
  const target = geometry.getAttribute('position').array;
  for (let i = 0; i < positions.length / 3; i++) {
    if (outlineKeys.has(pointKey(positions, i))) rim.push(i * 3);
  }

  return (travelX, travelZ, shellX, shellZ) => {
    for (const i of rim) {
      target[i] = shellX(positions[i], travelX);
      target[i + 2] = shellZ(positions[i + 2], travelZ);
    }
    let indices = originalIndices;
    if (travelX || travelZ) {
      indices = [...sideIndices];
      for (const {outline, holes, facingUp, vertices} of caps) {
        const toPoints = loop => loop.map(index => pointAt(target, index));
        const points = toPoints(vertices);
        const triangles = ShapeUtils.triangulateShape(toPoints(outline), holes.map(toPoints));
        for (const [a, b, c] of triangles) {
          const [p, q, r] = [points[a], points[b], points[c]];
          // CCW in XZ points down in Three.js.
          const ccw = (q.x - p.x) * (r.y - p.y) > (q.y - p.y) * (r.x - p.x);
          if (ccw === facingUp) indices.push(vertices[a], vertices[c], vertices[b]);
          else indices.push(vertices[a], vertices[b], vertices[c]);
        }
      }
    }
    const index = geometry.getIndex();
    if (index.count === indices.length) {
      index.array.set(indices);
      index.needsUpdate = true;
    } else geometry.setIndex(Array.from(indices));
  };
}
