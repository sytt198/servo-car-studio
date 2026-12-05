import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import test from 'node:test';
import {xiaoC6Hardware} from '../src/control.mjs';
import {createFlashStation, readFlashLayout, workshopSource} from '../scripts/flash-station.mjs';

test('the station emits bounded C constants and never stores raw program text in the firmware header', () => {
  const {target, source, header} = workshopSource('drive(0.38,-0.14); wait(200); stop() // C injection */', xiaoC6Hardware());
  assert.equal(target, 'esp32c6');
  assert.equal(source, 'drive(0.38, -0.14)\nwait(200)\nstop()');
  assert.match(header, /WORKSHOP_LEFT_GPIO 19/);
  assert.match(header, /WORKSHOP_RIGHT_GPIO 20/);
  assert.match(header, /\{38, -14, 200\}/);
  assert.doesNotMatch(header, /injection/);
  assert.throws(() => workshopSource('drive(2,0); wait(200)', xiaoC6Hardware()));
  assert.throws(() => workshopSource('stop()', {...xiaoC6Hardware(), leftPin: null}));
});

test('the flash layout uses the IDF-provided addresses and rejects chip mismatches and traversal', () => {
  const manifest = {
    extra_esptool_args: {chip: 'esp32s31', stub: false},
    flash_settings: {flash_size: '4MB', flash_mode: 'dio', flash_freq: '80m'},
    flash_files: {'0x10000': 'servo_workshop.bin', '0x2000': 'bootloader/bootloader.bin'},
  };
  const layout = readFlashLayout(manifest, 'esp32s31');
  assert.equal(layout.requiredFlash, 4 * 1024 * 1024);
  assert.deepEqual(layout.files.map(file => file.offset), ['0x2000', '0x10000']);
  assert.equal(layout.useStub, false);
  assert.throws(() => readFlashLayout(manifest, 'esp32c6'));
  assert.throws(() => readFlashLayout({...manifest, flash_files: {'0x0': '../secret.bin'}}, 'esp32s31'));
});

test('the station binds writing to the exact local origin, compiled build and selected USB device', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  let serial = 'board-one';
  let builds = 0;
  let flashes = 0;
  let finishBuild;
  const building = new Promise(resolve => {finishBuild = resolve;});
  server.on('request', createFlashStation(port, {
    detect: async () => ({version: 'ESP-IDF 6.1'}),
    enumerate: async () => [{path: 'COM7', label: 'ESP32', vid: 123, pid: 234, serial}],
    compile: async (_code, _tools, log) => {
      await building;
      builds++;
      log('build ok');
      return {};
    },
    flash: async () => {flashes++;},
    clean: async () => {},
  }));

  function call(route, body, requestOrigin = origin, host = `127.0.0.1:${port}`) {
    const text = body === undefined ? null : JSON.stringify(body);
    const headers = text ? {Origin: requestOrigin, Host: host, 'Content-Type': 'application/json'} : {Host: host};
    return new Promise((resolve, reject) => {
      const req = request(origin + '/api/station/' + route, {method: text ? 'POST' : 'GET', headers}, res => {
        let result = '';
        res.setEncoding('utf8').on('data', chunk => {result += chunk;});
        res.on('end', () => resolve({status: res.statusCode, data: JSON.parse(result)}));
      });
      req.on('error', reject);
      req.end(text);
    });
  }
  async function complete() {
    for (let i = 0; i < 60; i++) {
      const {data: {job}} = await call('job');
      if (job?.state !== 'running') return job;
      await wait(10);
    }
    assert.fail('station job did not complete');
  }

  const config = {source: 'drive(.2,.2,100); stop()', hardware: xiaoC6Hardware()};
  assert.equal((await call('status')).data.ready, true);
  assert.equal((await call('status', undefined, origin, 'evil.example')).status, 403);
  assert.equal((await call('build', config, 'https://evil.example')).status, 403);
  assert.equal((await call('flash', {buildId: 'bad', port: 'COM7'})).status, 409);
  assert.equal((await call('build', config)).status, 202);
  assert.equal((await call('build', config)).status, 409);
  finishBuild();
  const build = await complete();
  assert.equal(build.state, 'success');
  assert.equal(build.log, 'build ok');
  assert.equal(builds, 1);
  assert.equal((await call('flash', {buildId: build.buildId, port: 'COM7'})).status, 400);
  assert.deepEqual((await call('ports')).data.ports, [{path: 'COM7', label: 'ESP32'}]);
  serial = 'board-two';
  assert.equal((await call('flash', {buildId: build.buildId, port: 'COM7'})).status, 202);
  assert.equal((await complete()).state, 'error');
  assert.equal(flashes, 0);
  await call('ports');
  assert.equal((await call('flash', {buildId: build.buildId, port: 'COM7'})).status, 202);
  assert.equal((await complete()).state, 'success');
  assert.equal(flashes, 1);
});
