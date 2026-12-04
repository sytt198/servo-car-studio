import {Vector3} from 'three';
import {resizeTread} from './geometry.mjs';
import {prepareLid} from './lidGeometry.mjs';

export const DEFAULT_TIRE_COLOR = '#4b515a';
export const DEFAULT_BODY_COLOR = '#a0a0a0';
export const bodyParameters = [
  {id: 'bodyLength', label: '整车外廓长度', unit: 'mm', min: 101, max: 141, default: 101, step: 1,
    note: '含车轮与前端电路板。调整长度时前后轮和相应支架一起移动。'},
  {id: 'bodyWidth', label: '整车外廓宽度', unit: 'mm', min: 104.75, max: 136.75, default: 104.75, step: 1,
    note: '左右对称展开，原上盖凸点的 8 mm 间距不变。'},
  {id: 'wheelDiameter', label: '轮胎外径', unit: 'mm', min: 32, max: 36, default: 34, step: 0.25,
    note: '四轮同步调整带纹理的外圈，保持轮毂与轴孔。'},
];

const [lengthParameter, widthParameter, diameterParameter] = bodyParameters;
const paintedPartIds = ['part-0320', 'part-0324', 'part-0327'];
const symmetryZ = -.020;
const nativePcbMinX = -.06899309;
const leftPairs = [
  {right: 'part-0329', left: 'part-0330', ring: 'part-0001', x: 15, z: 21.53706},
  {right: 'part-0328', left: 'part-0331', ring: 'part-0332', x: -49.00004, z: 23.3},
];
const movingParts = new Map([
  ['part-0322', [-1, 1]], ['part-0323', [-1, 1]],
  ['part-0325', [1, 1]], ['part-0326', [1, -1]],
]);
for (const {right, left, ring, x} of leftPairs) {
  const sign = Math.sign(x);
  movingParts.set(right, [sign, 1]);
  movingParts.set(left, [sign, -1]);
  movingParts.set(ring, [sign, 1]);
}

const normalizeHex = value => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) ? value.toLowerCase() : null;
export const normalizeTireColor = value => normalizeHex(value) ?? DEFAULT_TIRE_COLOR;

function bodyTravel(length, width, diameter) {
  const radius = diameter / 2000;
  const rear = leftPairs[0].x / 1000 + radius;
  const front = leftPairs[1].x / 1000 - radius;
  // The fixed PCB projects past the front wheel at small sizes.
  const axleTravel = length === lengthParameter.default && diameter === diameterParameter.default ? 0
    : Math.min(length / 1000 - rear + nativePcbMinX, (length / 1000 - (rear - front)) / 2);
  // The case must not shorten into its stock roof studs if the axles move inward.
  return {axleTravel, lengthTravel: Math.max(0, axleTravel), widthTravel: (width - widthParameter.default) / 2000};
}

export function shellTravelFor(values = {}) {
  const {lengthTravel, widthTravel} = bodyTravel(
    values.bodyLength ?? lengthParameter.default,
    values.bodyWidth ?? widthParameter.default,
    values.wheelDiameter ?? diameterParameter.default,
  );
  return {lengthTravel, widthTravel};
}

function restGeometry(geometry) {
  return {
    geometry,
    position: geometry.getAttribute('position').array.slice(),
    normal: geometry.getAttribute('normal')?.array.slice(),
  };
}

function updateGeometry({geometry, normal}, unchanged) {
  geometry.getAttribute('position').needsUpdate = true;
  if (unchanged && normal) {
    const attr = geometry.getAttribute('normal');
    attr.array.set(normal);
    attr.needsUpdate = true;
  } else geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

export function mirrorWheelGeometry(source) {
  const result = source.clone();
  const position = result.getAttribute('position');
  const normal = result.getAttribute('normal');
  const tangent = result.getAttribute('tangent');
  for (let i = 0; i < position.count; i++) {
    position.setZ(i, 2 * symmetryZ - position.getZ(i));
    if (normal) normal.setZ(i, -normal.getZ(i));
    if (tangent) tangent.setXYZW(i, tangent.getX(i), tangent.getY(i), -tangent.getZ(i), -tangent.getW(i));
  }
  const index = result.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const second = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, second);
    }
  } else {
    const triangles = [];
    for (let i = 0; i < position.count; i += 3) triangles.push(i, i + 2, i + 1);
    result.setIndex(triangles);
  }
  result.computeBoundingBox();
  result.computeBoundingSphere();
  return result;
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const band = (value, from, to) => clamp((value - from) / (to - from), 0, 1) * 2 - 1;
const shellX = (x, travel) => x + travel * band(x, -.044, -.0065);
const shellZ = (z, travel) => z + travel * band(z, -.032, -.008);

function stretchShell(source, id, lengthTravel, widthTravel) {
  const {geometry, position} = source;
  const target = geometry.getAttribute('position').array;
  // The outer mounting zones translate rigidly. The spans between them take up the change in size.
  for (let i = 0; i < position.length; i += 3) {
    if (id !== 'part-0321') target[i] = shellX(position[i], lengthTravel);
    target[i + 2] = shellZ(position[i + 2], widthTravel);
  }
  updateGeometry(source, !lengthTravel && !widthTravel);
}

export function createBodyCustomizer(parts) {
  const adjustableWheels = [];
  let tireMaterial;
  for (const {right, left, ring, x, z} of leftPairs) {
    const rightWheel = parts.get(right)?.object;
    const leftWheel = parts.get(left)?.object;
    const rightRing = parts.get(ring)?.object;
    if (!rightWheel?.geometry || !leftWheel?.geometry || !rightRing?.geometry) continue;
    leftWheel.geometry.dispose();
    leftWheel.geometry = mirrorWheelGeometry(rightWheel.geometry);
    tireMaterial ??= rightRing.material.clone();
    rightRing.material = tireMaterial;
    const leftRing = rightRing.clone(false);
    leftRing.name = `${left}-tread`;
    leftRing.userData = {};
    leftRing.geometry = mirrorWheelGeometry(rightRing.geometry);
    leftWheel.add(leftRing);
    for (const [mesh, centerZ, radius] of [
      [rightWheel, z, 16.5], [rightRing, z, 17],
      [leftWheel, -40 - z, 16.5], [leftRing, -40 - z, 17],
    ]) adjustableWheels.push({...restGeometry(mesh.geometry), center: [x, 6, centerZ], axis: [0, 0, 1], radius, protectedRadius: 12});
  }

  // The source shares this paint material with wheels and internal parts.
  const bodyMaterials = new Map();
  for (const id of paintedPartIds) {
    const object = parts.get(id)?.object;
    const original = object?.material;
    if (!original?.color) continue;
    if (!bodyMaterials.has(original)) bodyMaterials.set(original, original.clone());
    object.material = bodyMaterials.get(original);
  }

  const shells = new Map();
  for (const id of ['part-0320', 'part-0321', 'part-0324']) {
    const geometry = parts.get(id)?.object.geometry;
    if (geometry) shells.set(id, restGeometry(geometry));
  }
  const lidGeometry = parts.get('part-0327')?.object.geometry;
  const lid = lidGeometry && restGeometry(lidGeometry);
  const stretchLid = lid && prepareLid(lid.geometry, lid.position);
  const offsets = new Map([...movingParts.keys(), 'part-0321'].map(id => [id, new Vector3()]));
  const zero = new Vector3();
  let lastDiameter, lastLength, lastWidth, lastTireColor, lastBodyColor;

  return {
    offsetFor: id => offsets.get(id) ?? zero,
    apply(values = {}, color, shellColor) {
      const diameter = values.wheelDiameter ?? diameterParameter.default;
      const length = values.bodyLength ?? lengthParameter.default;
      const width = values.bodyWidth ?? widthParameter.default;
      const tireColor = normalizeTireColor(color);
      if (tireColor !== lastTireColor) {
        tireMaterial?.color.set(tireColor);
        lastTireColor = tireColor;
      }
      const bodyColor = normalizeHex(shellColor);
      if (bodyColor !== lastBodyColor) {
        for (const [original, material] of bodyMaterials) {
          if (bodyColor) material.color.set(bodyColor);
          else material.color.copy(original.color);
        }
        lastBodyColor = bodyColor;
      }
      if (diameter !== lastDiameter) {
        const delta = diameter - diameterParameter.default;
        for (const wheel of adjustableWheels) {
          resizeTread(wheel.position, wheel.geometry.getAttribute('position').array, wheel, delta);
          updateGeometry(wheel, !delta);
        }
      }
      if (diameter !== lastDiameter || length !== lastLength || width !== lastWidth) {
        const {axleTravel, lengthTravel, widthTravel} = bodyTravel(length, width, diameter);
        for (const [id, [x, z]] of movingParts) offsets.get(id).set(x * axleTravel, 0, z * widthTravel);
        offsets.get('part-0321').set(-axleTravel, 0, 0);
        for (const [id, shell] of shells) stretchShell(shell, id, lengthTravel, widthTravel);
        if (stretchLid) {
          stretchLid(lengthTravel, widthTravel, shellX, shellZ);
          updateGeometry(lid, !lengthTravel && !widthTravel);
        }
      }
      lastLength = length;
      lastWidth = width;
      lastDiameter = diameter;
    },
  };
}
