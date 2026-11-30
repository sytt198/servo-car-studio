import test from 'node:test';
import assert from 'node:assert/strict';
import { ServoSerial } from '../src/serial.mjs';

function mockPort(onWrite) {
  const writes = [];
  let pending;
  let ended = false;
  const chunks = [];
  const reader = {
    enqueue(chunk) {
      if (pending) { const complete = pending; pending = null; complete({ value: chunk }); }
      else chunks.push(chunk);
    },
  };
  let closes = 0;
  let opened;
  const port = {
    readable: {
      locked: false,
      getReader() {
        this.locked = true;
        return {
          read: () => chunks.length ? Promise.resolve({ value: chunks.shift() })
            : ended ? Promise.resolve({ done: true }) : new Promise(resolve => { pending = resolve; }),
          cancel: () => end(),
          releaseLock: () => { this.locked = false; },
        };
      },
    },
    writable: {
      locked: false,
      getWriter() {
        this.locked = true;
        return {
          write(bytes) {
            const frame = new TextDecoder().decode(bytes);
            writes.push(frame);
            onWrite?.(frame, reader);
          },
          releaseLock: () => { this.locked = false; },
        };
      },
    },
    async open(options) { opened = options; },
    async close() { closes++; },
  };
  function end() { ended = true; pending?.({ done: true }); pending = null; }
  return { port, writes, get opened() { return opened; }, end, get closes() { return closes; } };
}

function echoReady(frame, reader) {
  if (frame !== 'PING\n') return;
  const encoder = new TextEncoder();
  reader.enqueue(encoder.encode('Boot output\r\nREADY SERV'));
  reader.enqueue(encoder.encode('O-CAR/1\r\n'));
}

test('handshake handles split frames and disconnect sends one STOP before release', async () => {
  const mock = mockPort(echoReady);
  const states = [];
  const lines = [];
  const servo = new ServoSerial(state => states.push(state), line => lines.push(line), { requestPort: async () => mock.port });
  await servo.connect();
  await servo.send('DRIVE 40 -40');
  await assert.rejects(servo.send('PING\nDRIVE 80 80'), /单条|格式/);
  await servo.disconnect();
  assert.deepEqual(states, ['checking', 'ready', 'offline']);
  assert.deepEqual(lines, ['Boot output', 'READY SERVO-CAR/1']);
  assert.deepEqual(mock.writes, ['PING\n', 'DRIVE 40 -40\n', 'STOP\n']);
  assert.deepEqual(mock.opened, { baudRate: 115200 });
  assert.equal(mock.closes, 1);
  assert.equal(mock.port.readable.locked, false);
  assert.equal(mock.port.writable.locked, false);
});

test('USB stream loss clears ready state and permits reconnecting', async () => {
  const first = mockPort(echoReady);
  const second = mockPort(echoReady);
  const ports = [first.port, second.port];
  const states = [];
  let disconnected;
  const offline = new Promise(resolve => { disconnected = resolve; });
  const servo = new ServoSerial(state => {
    states.push(state);
    if (state === 'offline') disconnected();
  }, () => {}, { requestPort: async () => ports.shift() });
  await servo.connect();
  first.end();
  await offline;
  await servo.connect();
  await servo.send('DRIVE -30 30');
  await servo.disconnect();
  assert.deepEqual(states, ['checking', 'ready', 'offline', 'checking', 'ready', 'offline']);
  assert.equal(first.port.writable.locked, false);
  assert.equal(first.closes, 1);
  assert.deepEqual(second.writes, ['PING\n', 'DRIVE -30 30\n', 'STOP\n']);
});

test('rejects commands until correct firmware identifies itself', async () => {
  const mock = mockPort(() => {});
  const servo = new ServoSerial(() => {}, () => {}, { requestPort: async () => mock.port, handshakeTimeout: 20 });
  const pending = servo.connect();
  await assert.rejects(servo.send('DRIVE 100 100'), /未连接|握手/);
  await assert.rejects(pending, /未收到/);
  assert.deepEqual(mock.writes, ['PING\n']);
  assert.equal(mock.port.readable.locked, false);
  assert.equal(mock.port.writable.locked, false);
});
