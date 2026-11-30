import {ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, Path, Shape} from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

const meter = .001;

// The board is upright, facing the car front (-X). Dimensions are in mm.
// Prior educational CAD used an 18 x 60 x 60 mm envelope.
// The reserved columns cover the carrier and the entire board above it.
export const MOSAICO_SLOT = Object.freeze({col: 7, row: 0, cols: 3, rows: 7, height: 67.2});
export const MOSAICO_POSITION_MM = Object.freeze([3.75, 31, -19.99994]);

export function createMosaico() {
  const root = new Group();
  root.name = 'ESP-Mosaico (reference assembly)';
  root.userData.reference = 'Nominal 18 × 60 × 60 mm enclosure with concept stud carrier';

  const carrier = new MeshStandardMaterial({color: '#36566b', roughness: .61});
  const enclosure = new MeshStandardMaterial({color: '#252d38', roughness: .66});
  const rim = new MeshStandardMaterial({color: '#111a22', roughness: .42});
  const active = new MeshStandardMaterial({
    color: '#16475b',
    emissive: '#0b2533',
    emissiveIntensity: .65,
    roughness: .22,
    metalness: .08,
  });

  function box(name, material, size, center, radius) {
    const geometry = new RoundedBoxGeometry(...size.map(value => value * meter), 2, radius * meter);
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(...center.map(value => value * meter));
    root.add(mesh);
    return mesh;
  }

  // The carrier clears the factory studs and uses two full rows of stud sockets.
  box('Stud carrier', carrier, [23.4, 5.2, 55.2], [0, 4.6, 0], .7);
  const ring = new Shape();
  ring.absarc(0, 0, 3.6 * meter, 0, Math.PI * 2, false);
  const opening = new Path();
  opening.absarc(0, 0, 2.55 * meter, 0, Math.PI * 2, true);
  ring.holes.push(opening);
  const socket = new ExtrudeGeometry(ring, {depth: 2.2 * meter, bevelEnabled: false, curveSegments: 12});
  socket.rotateX(-Math.PI / 2);
  for (const x of [0, 8]) {
    for (let z = -24; z <= 24; z += 8) {
      const foot = new Mesh(socket, carrier);
      foot.name = 'Stud socket';
      foot.position.set(x * meter, 0, z * meter);
      root.add(foot);
    }
  }
  for (const z of [-26.4, 26.4]) {
    box('Carrier side clip', carrier, [18.6, 6.4, 2.2], [0, 8, z], .45);
  }
  box('Nominal enclosure', enclosure, [17.2, 60, 60], [.4, 37.2, 0], 1.7);
  box('Front display glass', rim, [.8, 52, 52], [-8.6, 37.2, 0], .32);
  // The square active area is derived from the published 2.16-inch diagonal.
  const displayWidth = 2.16 * 25.4 / Math.SQRT2;
  box('Touch display area', active, [.15, displayWidth, displayWidth], [-8.94, 37.2, 0], .07);
  return root;
}
