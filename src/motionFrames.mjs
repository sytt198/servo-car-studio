export function describeMotionStep({left, right, ms}) {
  if (!left && !right) return {image: 'stop', label: ms ? '停车等待' : '停止'};
  if (left === right) return left > 0
    ? {image: 'forward', label: '直线前进'}
    : {image: 'reverse', label: '直线倒车'};
  const turn = right > left ? 'left' : 'right';
  const side = turn === 'left' ? '左' : '右';
  if (left === -right) return {image: turn, label: `原地${side}转`};
  if (!left || !right) return {image: `pivot-${turn}`, label: `单轮${side}转`};
  if (left * right < 0) return {image: turn, label: `差速${side}转`};
  return left < 0
    ? {image: `reverse-arc-${turn}`, label: `倒车${side}转`}
    : {image: `arc-${turn}`, label: `行进中${side}转`};
}

export function currentMotionStep(segments, elapsed) {
  const index = segments.findIndex(step => elapsed >= step.start && elapsed < step.end);
  return index < 0 ? Math.max(0, segments.length - 1) : index;
}
