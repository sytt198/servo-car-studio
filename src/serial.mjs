import { FIRMWARE_SIGNATURE, SERIAL_BAUD } from './control.mjs';

const encoder = new TextEncoder();
const COMMAND = /^(?:PING|INFO|ARM|RUN|KEEPALIVE|STOP|DRIVE -?(?:100|[1-9]?\d) -?(?:100|[1-9]?\d))$/;

function withDeadline(promise, milliseconds, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function selectPort() {
  if (!globalThis.navigator?.serial) throw new Error('请用桌面版 Chrome 或 Edge 打开此页面，再连接 USB 串口。');
  return navigator.serial.requestPort();
}

export class ServoSerial {
  constructor(onStatus, onLine, { requestPort = selectPort, handshakeTimeout = 5000 } = {}) {
    this.onStatus = onStatus;
    this.onLine = onLine;
    this.requestPort = requestPort;
    this.handshakeTimeout = handshakeTimeout;
    this.status = 'offline';
    this.session = null;
    this.closing = null;
  }

  async connect(baud = SERIAL_BAUD) {
    if (this.session) return;
    if (this.closing) await this.closing;
    const session = { pending: Promise.resolve(), ready: false, pingInFlight: false };
    this.session = session;
    try {
      const port = await this.requestPort();
      if (this.session !== session) return;
      await port.open({ baudRate: baud });
      if (this.session !== session) { await port.close(); return; }
      session.port = port;
      session.reader = port.readable.getReader();
      session.writer = port.writable.getWriter();
      const answer = new Promise((resolve, reject) => {
        session.acceptReady = resolve;
        session.rejectReady = reject;
      });
      this.#setStatus('checking');
      session.reading = this.#readLoop(session);
      session.reading.then(() => {
        if (this.session === session) void this.disconnect();
      });
      const ping = () => {
        if (session.pingInFlight || this.session !== session) return;
        session.pingInFlight = true;
        this.#write(session, 'PING').catch(error => session.rejectReady?.(error)).finally(() => { session.pingInFlight = false; });
      };
      const retry = setInterval(ping, 420);
      try {
        ping();
        await withDeadline(answer, this.handshakeTimeout, '未收到 SERVO-CAR/1 握手。请确认已烧录本工作台生成的固件。');
      } finally {
        clearInterval(retry);
        session.acceptReady = null;
        session.rejectReady = null;
      }
      if (this.session === session) {
        session.ready = true;
        this.#setStatus('ready');
      }
    } catch (error) {
      if (this.session === session) await this.disconnect();
      throw error;
    }
  }

  #setStatus(status) {
    if (status === this.status) return;
    this.status = status;
    this.onStatus(status);
  }

  async #readLoop(session) {
    const decoder = new TextDecoder();
    let tail = '';
    try {
      while (this.session === session) {
        const { done, value } = await session.reader.read();
        if (done) break;
        const lines = (tail + decoder.decode(value, { stream: true })).split('\n');
        tail = lines.pop().slice(-2048);
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line === FIRMWARE_SIGNATURE) session.acceptReady?.();
          if (line) this.onLine(line.slice(0, 180));
        }
      }
    } catch { /* The browser can raise on USB removal. */ }
    finally { session.rejectReady?.(new Error('串口已断开。')); }
  }

  #write(session, line, duringClose = false) {
    const job = session.pending.then(() => {
      if (!duringClose && this.session !== session) throw new Error('串口已断开。');
      return session.writer.write(encoder.encode(`${line}\n`));
    });
    session.pending = job.catch(() => {});
    return job;
  }

  send(line) {
    if (typeof line !== 'string' || !COMMAND.test(line)) return Promise.reject(new Error('串口指令必须是单条有效格式。'));
    if (!this.session?.ready) return Promise.reject(new Error('串口未连接或未通过固件握手。'));
    return this.#write(this.session, line);
  }

  async disconnect() {
    if (this.closing) return this.closing;
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.rejectReady?.(new Error('已关闭串口连接。'));
    this.closing = this.#closePort(session);
    try { await this.closing; }
    finally {
      this.closing = null;
      this.#setStatus('offline');
    }
  }

  async #closePort(session) {
    const { port, reader, writer } = session;
    if (writer && session.ready) {
      try { await withDeadline(this.#write(session, 'STOP', true), 250, '未能及时发送停止。'); }
      catch { writer.abort?.().catch(() => {}); /* The firmware stops on its watchdog. */ }
    }
    if (reader) {
      try { await reader.cancel(); } catch { /* Already detached. */ }
      await session.reading;
      reader.releaseLock();
    }
    writer?.releaseLock();
    try { await port?.close(); } catch { /* Already detached. */ }
  }
}
