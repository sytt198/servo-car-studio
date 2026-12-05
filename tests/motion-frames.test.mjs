import assert from 'node:assert/strict';
import test from 'node:test';
import {compileMotion, timeline} from '../src/control.mjs';
import {currentMotionStep, describeMotionStep} from '../src/motionFrames.mjs';

test('step pictures follow the normalized commands including reverse turns and differentials', () => {
  for (const [left, right, image] of [
    [.4, .4, 'forward'], [-.4, -.4, 'reverse'], [-.6, -.2, 'reverse-arc-left'],
    [.6, .2, 'arc-right'], [-.3, .3, 'left'], [.3, -.3, 'right'],
    [0, .3, 'pivot-left'], [.2, 0, 'pivot-right'], [0, 0, 'stop'],
  ]) assert.equal(describeMotionStep({left, right, ms: 120}).image, image);
  assert.equal(describeMotionStep({left: 0, right: 0, ms: 0}).label, '停止');
  assert.equal(describeMotionStep({left: 0, right: 0, ms: 120}).label, '停车等待');
});

test('step images agree with the playback cursor at transitions and the compiled final stop', () => {
  const steps = timeline(compileMotion('drive(.2,.2,500)\nstop()\nwait(200)\nstop()'));
  for (const [elapsed, step] of [[0, 0], [499, 0], [500, 1], [699, 1], [700, 2]]) {
    assert.equal(currentMotionStep(steps, elapsed), step);
  }
});
