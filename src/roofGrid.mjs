import {STUD_GRID, cellToWorld} from './diy.mjs';

// The native lid has 4 mm corner radii. Its four arcs translate rigidly when
// the case extends, so their centres move by the same per-side distances.
const cornerRadius = 4;
const stockCorners = {minX: -59, maxX: 27, minZ: -46, maxZ: 6};
const edgeClearance = .35;
const usableRadius = cornerRadius - STUD_GRID.studDiameter / 2 - edgeClearance;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createRoofGrid(lengthTravelMm, widthTravelMm, enabled = true) {
  if (!enabled) return STUD_GRID;
  const xTravel = Number.isFinite(lengthTravelMm) ? Math.max(0, lengthTravelMm) : 0;
  const zTravel = Number.isFinite(widthTravelMm) ? Math.max(0, widthTravelMm) : 0;
  const minX = stockCorners.minX - xTravel;
  const maxX = stockCorners.maxX + xTravel;
  const minZ = stockCorners.minZ - zTravel;
  const maxZ = stockCorners.maxZ + zTravel;
  const {originX, originZ, pitch} = STUD_GRID;
  const firstCol = Math.ceil((minX - usableRadius - originX) / pitch) + 0;
  const lastCol = Math.floor((maxX + usableRadius - originX) / pitch);
  const firstRow = Math.ceil((minZ - usableRadius - originZ) / pitch) + 0;
  const lastRow = Math.floor((maxZ + usableRadius - originZ) / pitch);
  const extraStuds = [];
  let {minCol, maxCol, minRow, maxRow} = STUD_GRID;

  for (let row = firstRow; row <= lastRow; row++) {
    for (let col = firstCol; col <= lastCol; col++) {
      if (row >= STUD_GRID.minRow && row <= STUD_GRID.maxRow
        && col >= STUD_GRID.minCol && col <= STUD_GRID.maxCol) continue;
      const {x, z} = cellToWorld(col, row);
      const dx = x - clamp(x, minX, maxX);
      const dz = z - clamp(z, minZ, maxZ);
      if (Math.hypot(dx, dz) > usableRadius) continue;
      extraStuds.push({col, row});
      minCol = Math.min(minCol, col);
      maxCol = Math.max(maxCol, col);
      minRow = Math.min(minRow, row);
      maxRow = Math.max(maxRow, row);
    }
  }

  if (!extraStuds.length) return STUD_GRID;
  return {...STUD_GRID, minCol, maxCol, minRow, maxRow, cols: maxCol - minCol + 1, rows: maxRow - minRow + 1, extraStuds};
}
