import * as THREE from 'three';
import {piecePose, pieceSpec, STUD_GRID} from './diy.mjs';

const millimeters = .001;
const undersideDepth = 2;
const wallThickness = 1.1;

function addMesh(parent, geometry, material, name, x = 0, y = 0, z = 0) {
  geometry.scale(millimeters, millimeters, millimeters);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(x * millimeters, y * millimeters, z * millimeters);
  parent.add(mesh);
}

function addBox(parent, material, name, width, height, depth, x, y, z) {
  addMesh(parent, new THREE.BoxGeometry(width, height, depth), material, name, x, y, z);
}

function addSkirt(parent, material, width, depth) {
  const rimX = (width - wallThickness) / 2;
  const rimZ = (depth - wallThickness) / 2;
  for (const side of [-1, 1]) {
    addBox(parent, material, '积木侧壁', wallThickness, undersideDepth, depth, side * rimX, undersideDepth / 2, 0);
    addBox(parent, material, '积木端壁', width - 2 * wallThickness, undersideDepth, wallThickness, 0, undersideDepth / 2, side * rimZ);
  }
}

function addShapedBody(parent, material, spec, width, depth, pitch) {
  const profile = new THREE.Shape();
  profile.moveTo(-width / 2, undersideDepth);
  profile.lineTo(width / 2, undersideDepth);
  profile.lineTo(width / 2, spec.height);
  if (spec.shape === 'slope') {
    profile.lineTo(0, spec.height);
    profile.lineTo(-width / 2, 3.2);
  } else {
    profile.lineTo(-width / 2, spec.height);
    for (let col = 0; col < spec.cols; col++) {
      const opening = new THREE.Path();
      opening.absarc((col - (spec.cols - 1) / 2) * pitch, 5.7, 2.4, 0, Math.PI * 2, true);
      profile.holes.push(opening);
    }
  }
  profile.closePath();
  const geometry = new THREE.ExtrudeGeometry(profile, {depth, bevelEnabled: false, curveSegments: 12});
  addMesh(parent, geometry, material, '积木主体', 0, 0, -depth / 2);
}

export function createDiyMesh(piece, grid = STUD_GRID) {
  const spec = pieceSpec(piece);
  if (!spec) return null;
  const {pitch, studDiameter, studHeight} = grid;
  const width = spec.cols * pitch - .24;
  const depth = spec.rows * pitch - .24;
  const pose = piecePose(piece, grid);
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({color: piece.color ?? spec.defaultColor, roughness: .43, metalness: 0});
  group.name = `DIY ${spec.label} ${piece.id ?? ''}`.trim();
  group.position.set(pose.x * millimeters, pose.y * millimeters, pose.z * millimeters);
  group.rotation.y = pose.angle;
  group.userData = {diyId: piece.id, diyType: spec.id};

  addSkirt(group, material, width, depth);
  if (spec.shape === 'brick') {
    addBox(group, material, '积木主体', width, spec.height - undersideDepth, depth, 0, (spec.height + undersideDepth) / 2, 0);
  } else {
    addShapedBody(group, material, spec, width, depth, pitch);
  }
  if (spec.studs === 'none') return group;

  const firstCol = spec.studs === 'back' ? spec.cols - 1 : 0;
  const radius = studDiameter / 2;
  for (let col = firstCol; col < spec.cols; col++) {
    for (let row = 0; row < spec.rows; row++) {
      const x = (col - (spec.cols - 1) / 2) * pitch;
      const z = (row - (spec.rows - 1) / 2) * pitch;
      const cylinder = new THREE.CylinderGeometry(radius * .97, radius, studHeight, 20);
      addMesh(group, cylinder, material, '积木凸点', x, spec.height + studHeight / 2, z);
    }
  }
  return group;
}
