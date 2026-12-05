import {validateHardware, validatePlan} from './control.mjs';

export const STATION_ORIGIN = 'http://127.0.0.1:5191';
export const STATION_HASH = '#motion?panel=station';

export function stationLink(plan, hardware) {
  const params = new URLSearchParams({panel: 'station', transfer: JSON.stringify({plan, hardware})});
  return STATION_ORIGIN + '/#motion?' + params.toString();
}

export function readStationTransfer(origin, hash) {
  if (origin !== STATION_ORIGIN || !hash.startsWith('#motion?')) return null;
  const payload = new URLSearchParams(hash.slice(8)).get('transfer');
  if (!payload || payload.length > 5000) return null;
  try {
    const {plan, hardware} = JSON.parse(payload);
    return {plan: validatePlan(plan), hardware: validateHardware(hardware)};
  } catch { return null; }
}
