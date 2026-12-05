import assert from 'node:assert/strict';
import test from 'node:test';
import {compileMotion, defaultHardware, generateFirmware, validateHardware} from '../src/control.mjs';
import {readStationTransfer, STATION_ORIGIN, stationLink} from '../src/stationClient.mjs';

test('the station handoff restores the exact bounded plan and hardware on loopback only', () => {
  const plan = compileMotion('drive(0.15, 0.25)\nwait(300)\nstop()');
  const hardware = {...defaultHardware(), leftPin: 19, rightPin: 20};
  const url = new URL(stationLink(plan, hardware));
  assert.equal(url.origin, STATION_ORIGIN);
  assert.deepEqual(readStationTransfer(url.origin, url.hash), {plan, hardware});
  assert.equal(readStationTransfer('https://example.com', url.hash), null);
  assert.equal(readStationTransfer(url.origin, '#motion?transfer=%7B'), null);
});

test('S31 workshop GPIO validation reserves USB and boot pins and preserves the Arduino target guard', () => {
  const hardware = {...defaultHardware(), board: 'esp32s31', leftPin: 46, rightPin: 47};
  assert.equal(validateHardware(hardware), hardware);
  for (const leftPin of [19, 20, 29, 33, 34, 41, 61, 62]) {
    assert.throws(() => validateHardware({...hardware, leftPin}), /GPIO/);
  }
  assert.throws(() => generateFirmware(compileMotion('stop()'), hardware), /ESP-IDF/);
});
