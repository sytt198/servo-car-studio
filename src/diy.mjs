const originalStudRows = [
  '101111101101',
  '101111111111',
  '101100011111',
  '101100011110',
  '101100011111',
  '101111111111',
  '101111101101',
];

// Coordinates measured in millimetres from the original Fusion lid, part-0327.
export const STUD_GRID = Object.freeze({
  cols: 12, rows: 7, minCol: 0, maxCol: 11, minRow: 0, maxRow: 6,
  pitch: 8, originX: -60.25, originZ: -43.99994, extraStuds: Object.freeze([]),
  surfaceY: 31, studHeight: 1.8, studDiameter: 4.8, mask: Object.freeze(originalStudRows),
});

export const DIY_COLORS = Object.freeze([
  '#ec5148', '#edb539', '#3477c4', '#5d994c', '#e7e9ee', '#424955', '#9d5aca',
]);

export const DIY_CATALOG = Object.freeze([
  {id: 'brick-1x1', label: '单颗积木', cols: 1, rows: 1, height: 9.6, studs: 'all', shape: 'brick', defaultColor: DIY_COLORS[0]},
  {id: 'brick-1x2', label: '窄积木', cols: 2, rows: 1, height: 9.6, studs: 'all', shape: 'brick', defaultColor: DIY_COLORS[1]},
  {id: 'brick-2x2', label: '方积木', cols: 2, rows: 2, height: 9.6, studs: 'all', shape: 'brick', defaultColor: DIY_COLORS[2]},
  {id: 'brick-2x4', label: '长积木', cols: 4, rows: 2, height: 9.6, studs: 'all', shape: 'brick', defaultColor: DIY_COLORS[3]},
  {id: 'plate-2x3', label: '薄底板', cols: 3, rows: 2, height: 3.2, studs: 'all', shape: 'brick', defaultColor: DIY_COLORS[4]},
  {id: 'slope-2x2', label: '斜面块', cols: 2, rows: 2, height: 9.6, studs: 'back', shape: 'slope', defaultColor: DIY_COLORS[0]},
  {id: 'tile-1x4', label: '光面板', cols: 4, rows: 1, height: 3.2, studs: 'none', shape: 'brick', defaultColor: DIY_COLORS[5]},
  {id: 'beam-1x6', label: '六孔连接梁', cols: 6, rows: 1, height: 9.6, studs: 'all', shape: 'beam', defaultColor: DIY_COLORS[6]},
].map(Object.freeze));

const catalog = new Map(DIY_CATALOG.map(part => [part.id, part]));
const maximumPieces = 160;
const tolerance = 1e-6;
const snapLevel = number => Math.round(number * 10) / 10;
const normalizeTurn = count => Number.isInteger(count) ? ((count % 4) + 4) % 4 : 0;
const validColor = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
const failure = (code, reason) => ({ok: false, code, reason});

export function pieceSpec(piece) {
  return catalog.get(typeof piece === 'string' ? piece : piece?.type);
}

export function footprint(piece) {
  const spec = pieceSpec(piece);
  if (!spec) return null;
  return normalizeTurn(piece.turn) % 2 ? {cols: spec.rows, rows: spec.cols} : {cols: spec.cols, rows: spec.rows};
}

function rectangleCells({col, row, cols, rows}) {
  return Array.from({length: cols * rows}, (_, index) => ({col: col + index % cols, row: row + Math.floor(index / cols)}));
}

export function occupiedCells(piece) {
  const size = footprint(piece);
  return size ? rectangleCells({...piece, ...size}) : [];
}

export function topStudCells(piece) {
  const spec = pieceSpec(piece);
  if (!spec || spec.studs === 'none') return [];
  const turn = normalizeTurn(piece.turn);
  const cells = rectangleCells({col: 0, row: 0, cols: spec.cols, rows: spec.rows});
  return cells.filter(cell => spec.studs !== 'back' || cell.col === spec.cols - 1).map(({col, row}) => {
    const coordinates = [[col, row], [row, spec.cols - 1 - col], [spec.cols - 1 - col, spec.rows - 1 - row], [spec.rows - 1 - row, col]];
    return {col: piece.col + coordinates[turn][0], row: piece.row + coordinates[turn][1]};
  });
}

function withinGrid(col, row, grid) {
  const minCol = grid.minCol ?? 0;
  const minRow = grid.minRow ?? 0;
  return Number.isInteger(col) && Number.isInteger(row)
    && col >= minCol && row >= minRow
    && col <= (grid.maxCol ?? minCol + grid.cols - 1)
    && row <= (grid.maxRow ?? minRow + grid.rows - 1);
}

export function hasStud(col, row, grid = STUD_GRID) {
  return withinGrid(col, row, grid) && (!grid.mask || grid.mask[row]?.[col] === '1'
    || (grid.extraStuds?.some(stud => stud.col === col && stud.row === row) ?? false));
}

export function worldToCell(x, z, grid = STUD_GRID) {
  return {col: Math.round((x - grid.originX) / grid.pitch), row: Math.round((z - grid.originZ) / grid.pitch)};
}

export function cellToWorld(col, row, grid = STUD_GRID) {
  return {x: grid.originX + col * grid.pitch, y: grid.surfaceY, z: grid.originZ + row * grid.pitch};
}

export function topLevel(piece) {
  return snapLevel((piece.level ?? 0) + (pieceSpec(piece)?.height ?? 0));
}

export function piecePose(piece, grid = STUD_GRID) {
  const size = footprint(piece);
  if (!size) return null;
  const pose = cellToWorld(piece.col + (size.cols - 1) / 2, piece.row + (size.rows - 1) / 2, grid);
  return {...pose, y: pose.y + (piece.level ?? 0), angle: normalizeTurn(piece.turn) * Math.PI / 2};
}

function rectanglesOverlap(left, right) {
  return left.col < right.col + right.cols && right.col < left.col + left.cols
    && left.row < right.row + right.rows && right.row < left.row + left.rows;
}

function sameCell(first, second) {
  return first.col === second.col && first.row === second.row;
}

function nextPieceId(pieces) {
  const ids = new Set(pieces.map(piece => piece.id));
  let suffix = 1;
  while (ids.has(`diy-${suffix}`)) suffix++;
  return `diy-${suffix}`;
}

export function placePiece(pieces, candidate, {grid = STUD_GRID, reserved = []} = {}) {
  const spec = pieceSpec(candidate);
  if (!spec) return failure('unknown-type', '请先选择一个组件。');
  if (pieces.length >= maximumPieces) return failure('piece-cap', `此项目最多可放置 ${maximumPieces} 个组件。`);
  const id = typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id : nextPieceId(pieces);
  if (pieces.some(piece => piece.id === id)) return failure('duplicate-id', '这个组件已在底架上。');
  const piece = {
    id, type: spec.id, col: candidate.col, row: candidate.row, turn: normalizeTurn(candidate.turn),
    color: validColor(candidate.color) ? candidate.color.toLowerCase() : spec.defaultColor,
  };
  const size = footprint(piece);
  if (!withinGrid(piece.col, piece.row, grid)
    || !withinGrid(piece.col + size.cols - 1, piece.row + size.rows - 1, grid)) {
    return failure('outside', '组件超出了底架范围。');
  }

  const rectangle = {...piece, ...size};
  const neighbors = pieces.filter(other => rectanglesOverlap(rectangle, {...other, ...footprint(other)}));
  const keepouts = reserved.filter(area => rectanglesOverlap(rectangle, area));
  const cells = occupiedCells(piece);
  let levels = [...new Set([0, ...neighbors.map(topLevel)])].sort((a, b) => a - b);
  if (candidate.level != null) {
    if (!Number.isFinite(candidate.level) || candidate.level < 0) return failure('unsupported', '这一层没有可连接的凸点。');
    levels = [snapLevel(candidate.level)];
  }

  let blockedByMount = false;
  let blockedByPiece = false;
  for (const level of levels) {
    const top = level + spec.height;
    if (keepouts.some(area => level < (area.level ?? 0) + area.height - tolerance && top > (area.level ?? 0) + tolerance)) {
      blockedByMount = true;
      continue;
    }
    if (neighbors.some(other => level < topLevel(other) - tolerance && top > other.level + tolerance)) {
      blockedByPiece = true;
      continue;
    }
    const supported = level === 0 ? cells.some(({col, row}) => hasStud(col, row, grid))
      : neighbors.some(other => Math.abs(topLevel(other) - level) < tolerance
        && topStudCells(other).some(stud => cells.some(cell => sameCell(stud, cell))));
    if (supported) return {ok: true, piece: {...piece, level}};
  }

  if (blockedByMount) return failure('reserved', '这个位置已留给 Mosaico 安装。');
  if (blockedByPiece) return failure('overlap', '组件会与已经拼装的组件重叠。');
  return failure('unsupported', '这一层没有可连接的凸点。');
}

export function normalizePieces(input, options) {
  if (!Array.isArray(input)) return [];
  const result = [];
  for (const candidate of input.filter(piece => piece && typeof piece === 'object').sort((a, b) => (a.level ?? 0) - (b.level ?? 0))) {
    const placement = placePiece(result, candidate, options);
    if (placement.ok) result.push(placement.piece);
    if (result.length >= maximumPieces) break;
  }
  return result;
}

function checkDependents(pieces, options) {
  return normalizePieces(pieces, options).length === pieces.length;
}

export function movePiece(pieces, id, changes, options) {
  const original = pieces.find(piece => piece.id === id);
  if (!original) return failure('missing', '未找到这个组件。');
  const rest = pieces.filter(piece => piece.id !== id);
  const candidate = {...original, level: undefined, ...changes, id, type: original.type};
  const placement = placePiece(rest, candidate, options);
  if (!placement.ok) return placement;
  const next = pieces.map(piece => piece.id === id ? placement.piece : piece);
  if (!checkDependents(next, options)) return failure('dependents', '请先将上方相连的组件移开。');
  return {ok: true, pieces: next, piece: placement.piece};
}

export function removePiece(pieces, id, options) {
  const next = pieces.filter(piece => piece.id !== id);
  if (next.length === pieces.length) return failure('missing', '未找到这个组件。');
  if (!checkDependents(next, options)) return failure('dependents', '请先移除上方相连的组件。');
  return {ok: true, pieces: next};
}
