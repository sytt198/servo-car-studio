import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createC6PreviewFetch} from '../src/c6Preview.mjs';

const send = (fetch, route, value) => fetch(route, {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify(value),
});

test('the hotspot preview enforces arm and disarms exactly at the moving watchdog deadline', async () => {
  let now = 0;
  const timers = new Map();
  const fetch = createC6PreviewFetch({
    now: () => now,
    schedule(fn, delay) {timers.set(fn, now + delay); return fn;},
    cancel(fn) {timers.delete(fn);},
  });
  assert.equal((await send(fetch, '/api/drive', {left: 35, right: 35})).status, 409);
  await send(fetch, '/api/arm', {armed: true});
  now = 1000;
  assert.equal((await (await fetch('/api/status')).json()).armed, true);
  await send(fetch, '/api/drive', {left: -35, right: 35});
  now = 1599;
  assert.equal((await (await fetch('/api/status')).json()).left_speed, -35);
  now = 1600;
  const [watchdog] = timers.keys();
  timers.delete(watchdog);
  watchdog();
  assert.equal(timers.size, 0);
  const stopped = await (await fetch('/api/status')).json();
  assert.deepEqual([stopped.armed, stopped.left_speed, stopped.right_speed], [false, 0, 0]);
});

test('calibration changes are kept locally and the simulated endpoints never forward other paths', async () => {
  const fetch = createC6PreviewFetch();
  await send(fetch, '/api/arm', {armed: true});
  const calibration = {left_neutral: 1518, right_neutral: 1500, left_invert: true, right_invert: true, max_delta: 320};
  const saved = await (await send(fetch, '/api/config', calibration)).json();
  assert.equal(saved.armed, false);
  for (const [key, value] of Object.entries(calibration)) assert.equal(saved[key], value);
  assert.equal((await send(fetch, 'http://192.168.4.1/api/stop', {})).status, 404);
  const malformed = await send(fetch, '/api/drive', {left: 101, right: 0});
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), {error: 'invalid drive'});
});
