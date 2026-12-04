import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {Box3, Vector3} from 'three';
import {DIY_CATALOG, STUD_GRID, cellToWorld, hasStud, movePiece, normalizePieces, occupiedCells, piecePose, placePiece, removePiece, topLevel, topStudCells, worldToCell} from '../src/diy.mjs';
import {createDiyMesh} from '../src/diyMeshes.mjs';
import {createRoofGrid} from '../src/roofGrid.mjs';

const unit = (col, row, overrides = {}) => ({type: 'brick-1x1', col, row, ...overrides});

test('the stud mask and grid coordinates match the tessellated Fusion cover', () => {
  const file = readFileSync(new URL('../public/model/servo-car.glb', import.meta.url));
  const jsonLength = file.readUInt32LE(12);
  const document = JSON.parse(file.toString('utf8', 20, 20 + jsonLength));
  const binaryOffset = 20 + jsonLength + 8;
  const lid = document.nodes.find(node => node.name === 'part-0327');
  const centers = new Map();
  for (const primitive of document.meshes[lid.mesh].primitives) {
    const accessor = document.accessors[primitive.attributes.POSITION];
    const view = document.bufferViews[accessor.bufferView];
    const start = binaryOffset + (accessor.byteOffset ?? 0) + (view.byteOffset ?? 0);
    for (let index = 0; index < accessor.count; index++) {
      const offset = start + index * (view.byteStride ?? 12);
      const y = file.readFloatLE(offset + 4) * 1000;
      if (y < STUD_GRID.surfaceY + STUD_GRID.studHeight - .01) continue;
      const x = file.readFloatLE(offset) * 1000;
      const z = file.readFloatLE(offset + 8) * 1000;
      const {col, row} = worldToCell(x, z);
      assert.ok(hasStud(col, row));
      const key = `${col},${row}`;
      const vertices = centers.get(key) ?? new Map();
      vertices.set(`${x},${z}`, [x, z]);
      centers.set(key, vertices);
    }
  }
  assert.equal(centers.size, 63);
  assert.equal(STUD_GRID.mask.join('').split('1').length - 1, centers.size);
  for (const [key, vertices] of centers) {
    const [col, row] = key.split(',').map(Number);
    const expected = cellToWorld(col, row);
    for (const [x, z] of vertices.values()) {
      assert.ok(Math.abs(Math.hypot(x - expected.x, z - expected.z) - STUD_GRID.studDiameter / 2) < .01);
    }
  }
});

test('base pieces require an original stud and reject overhang and Mosaico collision', () => {
  assert.equal(placePiece([], unit(1, 0)).code, 'unsupported');
  assert.equal(placePiece([], unit(12, 0)).code, 'outside');
  const reserved = [{col: 7, row: 0, cols: 3, rows: 7, height: 67.2}];
  assert.equal(placePiece([], unit(8, 2), {reserved}).code, 'reserved');
  assert.ok(placePiece([], unit(10, 2), {reserved}).ok);
  assert.ok(placePiece([], {type: 'brick-1x2', col: 1, row: 0}).ok);
});

test('extending the roof adds studs on the same 8 mm lattice and leaves the stock holes open', () => {
  assert.equal(createRoofGrid(0, 0), STUD_GRID);
  assert.equal(createRoofGrid(20, 16, false), STUD_GRID);
  const grid = createRoofGrid(19.5, 16);
  assert.deepEqual([grid.minCol, grid.maxCol, grid.minRow, grid.maxRow], [-2, 13, -2, 8]);
  assert.deepEqual([grid.cols, grid.rows, grid.extraStuds.length], [16, 11, 92]);
  for (let row = 0; row < STUD_GRID.rows; row++) {
    for (let col = 0; col < STUD_GRID.cols; col++) {
      assert.equal(hasStud(col, row, grid), hasStud(col, row));
      assert.deepEqual(cellToWorld(col, row, grid), cellToWorld(col, row));
    }
  }
  for (const cell of grid.extraStuds) {
    assert.ok(hasStud(cell.col, cell.row, grid));
    assert.ok(!hasStud(cell.col, cell.row));
    const {x, z} = cellToWorld(cell.col, cell.row, grid);
    assert.deepEqual(worldToCell(x, z, grid), cell);
  }
});

test('expansion clears the rounded corners by at least the stud radius', () => {
  const grid = createRoofGrid(8.05, 5);
  assert.ok(hasStud(-1, 0, grid));
  assert.ok(hasStud(0, -1, grid));
  assert.equal(hasStud(-1, -1, grid), false);
  for (const {col, row} of grid.extraStuds) {
    const {x, z} = cellToWorld(col, row, grid);
    const fromArcX = Math.max(0, Math.abs(x + 16) - (43 + 8.05));
    const fromArcZ = Math.max(0, Math.abs(z + 20) - (26 + 5));
    assert.ok(4 - Math.hypot(fromArcX, fromArcZ) >= STUD_GRID.studDiameter / 2 + .35 - 1e-6);
  }
});

test('expanded negative coordinates support stacking and keep saved positions stable', () => {
  const grid = createRoofGrid(19.5, 16);
  const options = {grid};
  const stock = placePiece([], unit(3, 1)).piece;
  const lower = placePiece([stock], {type: 'brick-2x4', col: -2, row: -2}, options).piece;
  const upper = placePiece([stock, lower], unit(-2, -2), options).piece;
  assert.equal(upper.level, 9.6);
  assert.deepEqual(normalizePieces([upper, lower, stock], options), [lower, stock, upper]);
  assert.deepEqual(normalizePieces([lower, stock, upper]), [stock]);
  assert.deepEqual(piecePose(stock, grid), piecePose(stock));
  assert.equal(placePiece([], {type: 'brick-2x4', col: 12, row: -2}, options).code, 'outside');
});

test('parts stack at their actual heights using compatible top studs', () => {
  const plate = placePiece([], {type: 'plate-2x3', col: 2, row: 0}).piece;
  assert.equal(topLevel(plate), 3.2);
  const brick = placePiece([plate], unit(2, 0)).piece;
  assert.equal(brick.level, 3.2);
  assert.equal(topLevel(brick), 12.8);
  assert.equal(placePiece([plate], unit(2, 0, {level: 0})).code, 'overlap');
  assert.equal(placePiece([plate], unit(2, 0, {level: 4})).code, 'unsupported');

  const slope = placePiece([], {type: 'slope-2x2', col: 2, row: 0, turn: 1}).piece;
  assert.deepEqual(topStudCells(slope), [{col: 2, row: 0}, {col: 3, row: 0}]);
  assert.ok(placePiece([slope], unit(2, 0)).ok);
  assert.equal(placePiece([slope], unit(2, 1, {level: 9.6})).code, 'unsupported');
  const tile = placePiece([], {type: 'tile-1x4', col: 2, row: 0}).piece;
  assert.equal(placePiece([tile], unit(2, 0, {level: 3.2})).code, 'unsupported');
});

test('moving and removing pieces preserves support, IDs, and persisted assemblies', () => {
  const lower = placePiece([], unit(2, 0)).piece;
  const upper = placePiece([lower], unit(2, 0, {color: '#1A2B3C'})).piece;
  const pieces = [lower, upper];
  assert.equal(upper.color, '#1a2b3c');
  assert.deepEqual(normalizePieces(pieces.toReversed()), pieces);
  assert.equal(removePiece(pieces, lower.id).code, 'dependents');
  assert.equal(movePiece(pieces, lower.id, {col: 3}).code, 'dependents');
  const moved = movePiece(pieces, upper.id, {col: 3});
  assert.ok(moved.ok);
  assert.equal(moved.piece.level, 0);
  assert.equal(moved.piece.id, upper.id);
  assert.deepEqual(removePiece(pieces, upper.id).pieces, [lower]);
});

test('each mesh uses the stud pitch, layer height, and rotation used by placement', () => {
  for (const {id, cols, rows, height, studs} of DIY_CATALOG) {
    const piece = {id: 'piece', type: id, col: 2, row: 0, level: 3.2, turn: 1};
    const pose = piecePose(piece);
    const mesh = createDiyMesh(piece);
    const box = new Box3().setFromObject(mesh);
    const size = box.getSize(new Vector3()).multiplyScalar(1000);
    assert.equal(mesh.userData.diyId, piece.id);
    assert.equal(occupiedCells(piece).length, cols * rows);
    assert.ok(Math.abs(size.x - (rows * STUD_GRID.pitch - .24)) < .001);
    assert.ok(Math.abs(size.z - (cols * STUD_GRID.pitch - .24)) < .001);
    assert.ok(Math.abs(size.y - height - (studs === 'none' ? 0 : STUD_GRID.studHeight)) < .001);
    assert.ok(Math.abs(box.min.y * 1000 - pose.y) < .001);
  }
});
