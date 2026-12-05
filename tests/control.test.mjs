import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileMotion,
  defaultHardware,
  generateFirmware,
  mosaicoV4Hardware,
  motionAt,
  planText,
  serialDrive,
  timeline,
  validatePlan,
  xiaoC6Hardware,
} from '../src/control.mjs';

test('Chinese instructions build timed forward, left, stop, and reverse commands', () => {
  assert.deepEqual(compileMotion('以 35% 速度前进 1.5 秒，然后左转 600 毫秒，停 0.2 秒，再后退 1 秒，停止'), [
    { left: 0.35, right: 0.35, ms: 1500 },
    { left: -0.35, right: 0.35, ms: 600 },
    { left: 0, right: 0, ms: 200 },
    { left: -0.35, right: -0.35, ms: 1000 },
    { left: 0, right: 0, ms: 0 },
  ]);
});

test('an explicit teaching-code program round-trips through the editor without changing behavior', () => {
  const plan = compileMotion('// Classroom exercise\ndrive(0.45, 0.30); wait(1200)\nstop()\nwait(300)\ndrive(-0.25, -0.40, 700)');
  assert.deepEqual(compileMotion(planText(plan)), plan);
  assert.deepEqual(timeline(plan).map(({ start, end }) => [start, end]), [[0, 1200], [1200, 1500], [1500, 2200], [2200, 2200]]);
  assert.deepEqual(motionAt(plan, 1199), { left: 0.45, right: 0.30 });
  assert.deepEqual(motionAt(plan, 1200), { left: 0, right: 0 });
  assert.deepEqual(motionAt(plan, 1500), { left: -0.25, right: -0.40 });
  assert.deepEqual(motionAt(plan, 2200), { left: 0, right: 0 });
});

test('unrecognized input and excessive motion are rejected rather than partially applied', () => {
  assert.throws(() => compileMotion('前进 1 秒，然后避开红线'), /无法识别/);
  assert.throws(() => compileMotion('drive(0.4,0.4)'), /wait/);
  assert.throws(() => compileMotion('drive(1.01, 0); wait(100)'), /速度/);
  assert.throws(() => compileMotion('前进 50 秒'), /时长/);
  assert.throws(() => validatePlan(Array(5).fill({ left: 0.5, right: 0.5, ms: 10000 })), /总时长/);
  assert.throws(() => validatePlan([{ left: '0.1', right: 0, ms: 100 }]), /速度/);
  assert.throws(() => validatePlan([{ left: 1, right: 1, ms: 0 }]), /时长/);
  assert.throws(() => validatePlan([{ left: 0, right: 0, ms: 0 }, { left: 0.5, right: 0.5, ms: 100 }]), /结束/);
});

test('web and firmware use the same rounded signed wheel commands', () => {
  const plan = validatePlan([{ left: 0.375, right: -0.225, ms: 875 }]);
  assert.deepEqual(plan, [{ left: 0.38, right: -0.22, ms: 875 }, { left: 0, right: 0, ms: 0 }]);
  assert.equal(serialDrive(plan[0].left, plan[0].right), 'DRIVE 38 -22\n');
  assert.throws(() => serialDrive(Infinity, 2));
  assert.match(generateFirmware(plan, xiaoC6Hardware()), /\{38, -22, 875\}/);
});

test('firmware pins are blank by default, preset is sourced, and duplicate pins fail validation', () => {
  const plan = compileMotion('前进 1 秒');
  assert.match(generateFirmware(plan, defaultHardware()), /#error.*GPIO/);
  const hardware = xiaoC6Hardware();
  assert.equal(hardware.leftPin, 19);
  assert.equal(hardware.rightPin, 20);
  const source = generateFirmware(plan, hardware);
  assert.match(source, /READY SERVO-CAR\/1/);
  assert.match(source, /CONFIG_IDF_TARGET_ESP32C6/);
  assert.match(source, /lastSeen/);
  assert.match(source, /ledcAttach/);
  assert.doesNotMatch(source, /#error "Enter confirmed/);
  assert.throws(() => generateFirmware(plan, { ...hardware, leftPin: 20 }), /不同/);
  assert.throws(() => generateFirmware(plan, { ...hardware, leftNeutral: 1900 }), /中位/);
});

test('the December 5 V4 preset uses the J7 and J8 pins without replacing calibration', () => {
  const saved = {...defaultHardware(), board: 'esp32s31', leftPin: 4, rightPin: 5, leftNeutral: 1510, rightSpan: 170, rightSign: 1};
  assert.deepEqual(mosaicoV4Hardware(saved), {...saved, board: 'esp32c6', leftPin: 19, rightPin: 20});
  assert.equal(saved.leftPin, 4);
});
