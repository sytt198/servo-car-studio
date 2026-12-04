import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowsOutCardinal, Cube, HandGrabbing, Tray, ArrowClockwise, Trash, X} from '@phosphor-icons/react';
import {DIY_CATALOG, DIY_COLORS, STUD_GRID, hasStud, normalizePieces, occupiedCells, topLevel, placePiece, movePiece, removePiece} from './diy.mjs';
import {MOSAICO_SLOT} from './mosaico.mjs';

const kitById = new Map(DIY_CATALOG.map(model => [model.id, model]));
// The upright enclosure overhangs the carrier into the two neighbouring rows.
const mosaicoKeepouts = [
  MOSAICO_SLOT,
  ...[MOSAICO_SLOT.row - 1, MOSAICO_SLOT.row + MOSAICO_SLOT.rows].map(row => ({
    ...MOSAICO_SLOT, row, rows: 1, level: 7.2, height: MOSAICO_SLOT.height - 7.2,
  })),
];
const placementOptions = (enabled, grid) => ({grid, reserved: enabled ? mosaicoKeepouts : []});
const cellKey = ({row, col}) => row + ':' + col;
const dragType = 'application/x-servo-diy';
const palette = DIY_COLORS.map(item => typeof item === 'string' ? item : (item.hex ?? item.value));
const paletteNames = ['红色', '黄色', '蓝色', '绿色', '白色', '灰色', '紫色'];
const inSlot = ({row, col}) => col >= MOSAICO_SLOT.col && col < MOSAICO_SLOT.col + MOSAICO_SLOT.cols
  && row >= MOSAICO_SLOT.row && row < MOSAICO_SLOT.row + MOSAICO_SLOT.rows;

export function useDiy(saved, active, mosaico, viewer, grid = STUD_GRID) {
  const [pieces, setPieces] = useState(() => normalizePieces(saved, placementOptions(mosaico, grid)));
  const [placing, setPlacing] = useState(null);
  const [selected, setSelected] = useState(null);
  const [color, setColor] = useState(palette[0]);
  const [cursor, setCursor] = useState(null);
  const [message, setMessage] = useState('');
  const dragging = useRef(null);
  const picked = pieces.find(piece => piece.id === selected);
  const canAddMosaico = useMemo(() => mosaico || normalizePieces(pieces, placementOptions(true, grid)).length === pieces.length,
    [mosaico, pieces, grid]);
  const options = placementOptions(mosaico, grid);
  const sameCell = (before, after) => before?.col === after?.col && before?.row === after?.row && before?.level === after?.level;
  const hover = cell => setCursor(previous => sameCell(previous, cell) ? previous : cell);

  function canUseGrid(nextGrid) {
    return normalizePieces(pieces, placementOptions(mosaico, nextGrid)).length === pieces.length;
  }
  function restore(list, hasMosaico, nextGrid = grid) {
    setPieces(normalizePieces(list, placementOptions(hasMosaico, nextGrid)));
    setPlacing(null); setSelected(null); setCursor(null); setMessage('');
  }
  function choose(type) {
    setPlacing({type, turn: 0, color});
    setCursor(null);
    setMessage('选择凸点放置组件');
  }
  function editPiece(piece, changes) {
    const result = movePiece(pieces, piece.id, changes, options);
    if (result.ok) setPieces(result.pieces);
    setMessage(result.ok ? '已更新组件' : result.reason);
  }
  function changeColor(value) {
    setColor(value);
    if (placing) setPlacing({...placing, color: value});
    else if (picked) editPiece(picked, {color: value});
  }
  function move() {
    if (!picked) return;
    setPlacing(picked); setCursor(null); setMessage('选择移动到的凸点');
  }
  function rotate() {
    if (placing) setPlacing({...placing, turn: (placing.turn + 1) % 4});
    else if (picked) editPiece(picked, {turn: (picked.turn + 1) % 4});
  }
  function remove() {
    if (placing || !picked) return;
    const result = removePiece(pieces, picked.id, options);
    if (result.ok) {setPieces(result.pieces); setSelected(null);}
    setMessage(result.ok ? '已移除组件' : result.reason);
  }
  function cancel() {
    setPlacing(null); setCursor(null); setMessage('');
  }
  function evaluate(cell, source) {
    const location = {col: cell.col, row: cell.row, turn: source.turn, color: source.color, level: cell.level};
    if (source.id) return movePiece(pieces, source.id, location, options);
    return placePiece(pieces, {...source, ...location}, options);
  }
  function press(cell, source = placing) {
    if (!cell) {
      if (source) setMessage('把组件放到车顶凸点上');
      return;
    }
    if (!source) {
      const matching = pieces.filter(piece => occupiedCells(piece).some(pos => sameCell(pos, {row: cell.row, col: cell.col})));
      matching.sort((a, b) => topLevel(b) - topLevel(a));
      setSelected(cell.partId ?? matching[0]?.id ?? null);
      return;
    }
    const result = evaluate(cell, source);
    if (!result.ok) {setMessage(result.reason); return;}
    setPieces(result.pieces ?? [...pieces, result.piece]);
    setSelected(result.piece.id);
    setPlacing(null); setCursor(null); setMessage('组件已吸附');
  }
  function dragStart(event, source) {
    event.dataTransfer.setData(dragType, 'diy');
    event.dataTransfer.effectAllowed = source.id ? 'move' : 'copy';
    dragging.current = source;
    setPlacing(source);
  }
  function dragEnd() {
    dragging.current = null;
    setCursor(null);
  }
  const dropHandlers = {
    onDragOver(event) {
      if (!dragging.current) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = dragging.current.id ? 'move' : 'copy';
      hover(viewer.current?.pickDiy(event.clientX, event.clientY));
    },
    onDrop(event) {
      if (!dragging.current) return;
      event.preventDefault();
      press(viewer.current?.pickDiy(event.clientX, event.clientY), dragging.current);
      dragEnd();
    },
  };
  const gridCellHandlers = cell => ({
    onClick: () => press(cell),
    onMouseEnter: () => { if (placing) hover(cell); },
    onDragOver: event => { if (dragging.current) {event.preventDefault(); hover(cell);} },
    onDrop: event => {
      if (!dragging.current) return;
      event.preventDefault(); press(cell, dragging.current); dragEnd();
    },
  });

  useEffect(() => {
    if (!active) return;
    const keyboard = event => {
      if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (event.key === 'Escape') cancel();
      if (event.key.toLowerCase() === 'r') rotate();
      if (event.key === 'Delete') remove();
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  });
  const ghost = active && placing && cursor ? evaluate(cursor, placing).piece ?? null : null;
  return {
    pieces, grid, canUseGrid, canAddMosaico, mosaico, restore, choose, press, hover, placing, picked, message, color, changeColor,
    move, rotate, remove, cancel, dragStart, dragEnd, dropHandlers, gridCellHandlers,
    select(id) {cancel(); setSelected(id);},
    scene: {placing: !!placing, selected: selected ? 'diy-' + selected : null, moving: placing?.id ? 'diy-' + placing.id : null, ghost, press, hover},
  };
}

function StudPattern({cols, rows}) {
  return <span className="kit-icon" aria-hidden="true"><span style={{gridTemplateColumns: 'repeat(' + cols + ', 5px)'}}>{Array.from({length: cols * rows}, (_, index) => <i key={index}/>)}</span></span>;
}

export function DiyLibrary({diy}) {
  return <aside className="part-tree diy-library"><div className="rail-heading"><h2>组件库</h2><Tray size={19}/></div>
    <div className="diy-library-body"><p className="hint">拖到车顶，或点击组件后选择凸点。</p>
    {DIY_CATALOG.map(part => <button className={'kit-card ' + (diy.placing?.type === part.id && !diy.placing.id ? 'selected' : '')} type="button" key={part.id} draggable onDragStart={event => diy.dragStart(event, {type: part.id, turn: 0, color: diy.color})} onDragEnd={diy.dragEnd} onClick={() => diy.choose(part.id)}><StudPattern cols={part.cols} rows={part.rows}/><span><b>{part.label}</b><small>{part.cols} × {part.rows} 凸点</small></span><HandGrabbing size={16}/></button>)}
    <h3>组件颜色</h3><div className="tire-swatches">{palette.map((value, index) => <button type="button" key={value} aria-label={'组件' + (paletteNames[index] ?? value)} aria-pressed={(diy.placing?.color ?? diy.picked?.color ?? diy.color) === value} style={{'--swatch': value}} onClick={() => diy.changeColor(value)}/>)}</div></div>
  </aside>;
}

export function DiyInspector({diy}) {
  const focus = diy.placing ?? diy.picked;
  const {grid} = diy;
  const {cols, rows, minCol = 0, minRow = 0, extraStuds = []} = grid;
  const extra = new Set(extraStuds.map(cellKey));
  const filled = new Map();
  for (const piece of [...diy.pieces].sort((a, b) => topLevel(a) - topLevel(b))) {
    for (const cell of occupiedCells(piece)) filled.set(cellKey(cell), piece);
  }
  const onOriginalGrid = ({row, col}) => row >= 0 && row < STUD_GRID.rows && col >= 0 && col < STUD_GRID.cols;
  return <div className="diy-inspector">
    <div className="diy-block">
      <h3>凸点定位</h3>
      <p className="hint">{extra.size ? '青绿色标记的新增凸点也可以吸附组件。' : '可在三维视图放置，也可在这里选择行列。'}</p>
      <div className="stud-grid-scroll">
        <div className="stud-grid" style={{gridTemplateColumns: `repeat(${cols}, minmax(14px, 1fr))`}} aria-label="凸点定位板">
          {Array.from({length: cols * rows}, (_, index) => {
            const cell = {col: minCol + index % cols, row: minRow + Math.floor(index / cols)};
            const key = cellKey(cell);
            const piece = filled.get(key);
            const reserved = diy.mosaico && inSlot(cell);
            const stud = hasStud(cell.col, cell.row, grid);
            const added = extra.has(key);
            const label = onOriginalGrid(cell)
              ? `第 ${cell.row + 1} 行第 ${cell.col + 1} 列`
              : `扩展区第 ${cell.row - minRow + 1} 行第 ${cell.col - minCol + 1} 列`;
            const title = piece ? kitById.get(piece.type)?.label : added ? '新增凸点' : stud ? '定位凸点' : '没有凸点';
            const classes = [piece && piece.id === diy.picked?.id && 'selected', stud && 'has-stud', added && 'extra-stud'].filter(Boolean);
            return <button type="button" key={key} data-row={cell.row} data-col={cell.col} aria-label={label + (reserved ? ' Mosaico' : '')}
              title={title} className={classes.join(' ')} style={{'--cell': reserved ? '#346eb4' : piece?.color}}
              disabled={reserved} {...diy.gridCellHandlers(cell)}/>;
          })}
        </div>
      </div>
    </div>
    <div className="diy-block"><h3>{focus ? kitById.get(focus.type)?.label : '拼搭清单'}</h3><p className="hint">{focus ? (diy.placing ? '点击凸点放置' : '可移动、旋转或删除已选组件') : '选中一个已放置的组件进行编辑。'}</p>
    <div className="diy-actions">
      <button className="button" disabled={!focus} onClick={diy.rotate}><ArrowClockwise size={15}/>旋转</button>
      {diy.placing ? <button className="button" onClick={diy.cancel}><X size={15}/>取消</button> : <><button className="button" disabled={!diy.picked} onClick={diy.move}><ArrowsOutCardinal size={15}/>移动</button><button className="button icon" aria-label="删除组件" disabled={!diy.picked} onClick={diy.remove}><Trash size={15}/></button></>}
    </div>
    <div className="diy-pieces">{diy.pieces.map(piece => <button className={'diy-piece ' + (piece.id === diy.picked?.id ? 'selected' : '')} type="button" draggable key={piece.id} onClick={() => diy.select(piece.id)} onDragStart={event => diy.dragStart(event, piece)} onDragEnd={diy.dragEnd}><Cube color={piece.color} size={17}/><span>{kitById.get(piece.type)?.label}</span><small>{onOriginalGrid(piece) ? `${piece.row + 1}, ${piece.col + 1}` : '扩展区'} · {piece.level} mm</small></button>)}</div></div>
  </div>;
}
