// The model is self-contained so it can run inside the origin-isolated preview frame.
export function createC6PreviewFetch({now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout} = {}) {
  const state = {
    left_gpio: 19, right_gpio: 20, left_neutral: 1500, right_neutral: 1500,
    left_invert: false, right_invert: true, max_delta: 400,
    left_speed: 0, right_speed: 0, armed: false, timeout_ms: 600,
  };
  let deadline = null;
  let timer = null;

  function clearWatchdog() {
    if (timer !== null) cancel(timer);
    deadline = null;
    timer = null;
  }

  function stop() {
    clearWatchdog();
    state.armed = false;
    state.left_speed = 0;
    state.right_speed = 0;
  }

  function checkWatchdog() {
    if (deadline !== null && now() >= deadline) stop();
  }

  function watchdogTick() {
    timer = null;
    checkWatchdog();
    if (deadline !== null) timer = schedule(watchdogTick, Math.max(1, deadline - now()));
  }

  function respond(data = state, status = 200) {
    const snapshot = JSON.stringify(data);
    return {ok: status === 200, status, json: async () => JSON.parse(snapshot)};
  }
  function failure(error, status = 400) {
    stop();
    return respond({error}, status);
  }
  const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

  return async function previewFetch(path, options = {}) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    checkWatchdog();
    const method = (options.method ?? 'GET').toUpperCase();
    if (path === '/api/status' && method === 'GET') return respond();
    if (method !== 'POST' || !['/api/arm', '/api/drive', '/api/stop', '/api/config'].includes(path)) {
      return respond({error: 'preview route not found'}, 404);
    }
    if (path === '/api/stop') {
      stop();
      return respond();
    }

    let body = null;
    const contentType = Object.entries(options.headers ?? {})
      .find(([name]) => name.toLowerCase() === 'content-type')?.[1];
    if (['application/json', 'application/json; charset=utf-8'].includes(contentType)
      && typeof options.body === 'string' && options.body.length <= 384) {
      try { body = JSON.parse(options.body); } catch { /* The firmware reports an invalid request. */ }
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};

    if (path === '/api/arm') {
      if (typeof body.armed !== 'boolean') return failure('invalid arm');
      stop();
      state.armed = body.armed;
      return respond();
    }
    if (path === '/api/drive') {
      const {left, right} = body;
      if (!integerIn(left, -100, 100) || !integerIn(right, -100, 100)) return failure('invalid drive');
      if (!state.armed && (left || right)) return failure('arm first', 409);
      state.left_speed = left;
      state.right_speed = right;
      clearWatchdog();
      if (left || right) {
        deadline = now() + state.timeout_ms;
        timer = schedule(watchdogTick, state.timeout_ms);
      }
      return respond();
    }

    stop();
    const {left_neutral, right_neutral, left_invert, right_invert, max_delta} = body;
    if (!integerIn(left_neutral, 1400, 1600) || !integerIn(right_neutral, 1400, 1600)
      || !integerIn(max_delta, 100, 500) || typeof left_invert !== 'boolean' || typeof right_invert !== 'boolean') {
      return failure('invalid calibration');
    }
    Object.assign(state, {left_neutral, right_neutral, left_invert, right_invert, max_delta});
    return respond();
  };
}

const allowedElements = new Set('main header div span h1 h2 h3 h4 section strong p button small label output input b em kbd details summary form dl dt dd a footer br ol ul li'.split(' '));
const allowedAttributes = new Set('class id type for value min max step disabled required checked role style data-dir title'.split(' '));

// For edited or imported markup, controllerSource must always be the bundled
// firmware index. Mount with sandbox="allow-scripts" in the caller.
export function buildPreviewDocument(source, controllerSource = source) {
  const styles = [...source.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style\s*>/gi)]
    .map(([, css]) => css.replace(/<\/style/gi, '\\3c /style'));
  const body = source.match(/<body(?:\s[^>]*)?>([\s\S]*?)<\/body\s*>/i)?.[1];
  if (!styles.length || !body?.trim()) throw new Error('热点遥控页面的样式或界面内容缺失。');
  const scripts = [...controllerSource.matchAll(/<script>([\s\S]*?)<\/script\s*>/gi)];
  if (scripts.length !== 1 || !scripts[0][1].trim()) throw new Error('原版热点遥控脚本缺失。');
  const firmware = scripts[0][1];

  // The template parses markup inertly. User scripts and navigation attributes
  // are discarded before serializing anything into the iframe.
  const template = document.createElement('template');
  template.innerHTML = body;
  for (const element of template.content.querySelectorAll('*')) {
    if (!allowedElements.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const {name} of [...element.attributes]) {
      if (!allowedAttributes.has(name) && !name.startsWith('aria-')) element.removeAttribute(name);
    }
  }
  const requiredIds = new Set([...firmware.matchAll(/\$\('([^']+)'\)/g)].map(([, id]) => id));
  const missing = [...requiredIds].find(id => !template.content.getElementById(id));
  if (missing) throw new Error(`界面缺少控制逻辑需要的元素（id="${missing}"）。`);

  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  const simulation = `Object.defineProperty(window, 'fetch', {value: (${createC6PreviewFetch.toString()})(), writable: false, configurable: false});`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>教育版小车 · 热点遥控预览</title>
<style>${styles.join('\n')}</style>
<script nonce="${nonce}">${simulation}</script>
</head><body>${template.innerHTML}
<script nonce="${nonce}">${firmware}</script>
</body></html>`;
}
