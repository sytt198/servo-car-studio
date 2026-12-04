import {bodyParameters} from './customizeBody.mjs';

export const base = import.meta.env?.BASE_URL ?? './';
export const routes = ['structure', 'motion', 'export'];
export function getValues(manifest, supplied = {}) {
  const result = {};
  for (const adjustment of [...bodyParameters, ...(manifest?.adjustments ?? []).filter(item => item.kind !== 'radial')]) {
    const next = supplied?.[adjustment.id] ?? (adjustment.id === 'wheelDiameter' ? supplied?.tireDiameter : undefined);
    result[adjustment.id] = typeof next === 'number' && Number.isFinite(next) && next >= adjustment.min && next <= adjustment.max
      ? next : adjustment.default;
  }
  return result;
}
export function adjustmentDelta(adjustment, values) {
  return (values[adjustment.id] ?? adjustment.default) - adjustment.default;
}
export const tireColors = [
  ['石墨黑', '#25272b'], ['钴蓝', '#2556c9'], ['橙红', '#bb452d'],
  ['松绿', '#228166'], ['砂白', '#d9d1bd'],
];
export function normalizeAppearance(input) {
  const color = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  return {
    tireColor: color(input?.tireColor),
    bodyColor: color(input?.bodyColor),
    expandStuds: input?.expandStuds !== false,
    mosaico: input?.mosaico === true,
  };
}
export function saveFile(name, data, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([data], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export function readDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem('sophimotion-servo-car-v1'));
    return [1, 2].includes(draft?.version) ? draft : {};
  } catch {
    return {};
  }
}
export function storeDraft(draft) {
  try { localStorage.setItem('sophimotion-servo-car-v1', JSON.stringify(draft)); }
  catch { /* The workspace still works when persistence is unavailable. */ }
}
