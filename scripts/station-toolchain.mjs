import {spawn} from 'node:child_process';
import {access, readdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';
const pythonPath = windows ? ['Scripts', 'python.exe'] : ['bin', 'python'];

async function firstFile(paths) {
  for (const file of paths.filter(Boolean)) {
    try { await access(file); return file; }
    catch { /* Try the next installed location. */ }
  }
  return null;
}

async function subdirectories(directory) {
  const entries = await readdir(directory, {withFileTypes: true}).catch(() => []);
  return entries.filter(entry => entry.isDirectory()).map(entry => path.join(directory, entry.name))
    .sort((a, b) => b.localeCompare(a, undefined, {numeric: true}));
}

export function runProcess(executable, args, {env, cwd, onOutput} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    let output = '';
    let stdout = '';
    const capture = (stream, chunk) => {
      if (stream === 'out') stdout = (stdout + chunk).slice(-64000);
      output = (output + chunk).slice(-64000);
      onOutput?.(chunk);
    };
    child.stdout.setEncoding('utf8').on('data', chunk => capture('out', chunk));
    child.stderr.setEncoding('utf8').on('data', chunk => capture('err', chunk));
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve(stdout);
      else reject(new Error(output.trim().split(/\r?\n/).filter(Boolean).slice(-5).join('\n') || `工具退出码 ${code}`));
    });
  });
}

export async function detectToolchain(env = process.env) {
  const bundled = 'E:/Espressif/v6.1/esp-idf';
  const idf = await firstFile([
    env.IDF_PATH && path.join(env.IDF_PATH, 'tools', 'idf.py'),
    windows && path.join(bundled, 'tools', 'idf.py'),
  ]);
  if (!idf) throw new Error('请安装 ESP-IDF 6.1 或更新版本，从该版本的 ESP-IDF 终端启动烧录工作台。');
  const idfRoot = path.dirname(path.dirname(idf));
  const localBundle = windows && idfRoot.replaceAll('\\', '/').toLowerCase() === bundled.toLowerCase();
  const toolsPath = localBundle ? 'E:/Espressif' : env.IDF_TOOLS_PATH ?? path.join(homedir(), '.espressif');
  const standardEnvs = await subdirectories(path.join(toolsPath, 'python_env'));
  const python = await firstFile([
    env.SERVO_STATION_PYTHON,
    env.IDF_PYTHON_ENV_PATH && path.join(env.IDF_PYTHON_ENV_PATH, ...pythonPath),
    localBundle && path.join(toolsPath, 'tools', 'python', 'v6.1', 'venv', ...pythonPath),
    ...standardEnvs.map(directory => path.join(directory, ...pythonPath)),
  ]);
  if (!python) throw new Error('没有找到带 ESP-IDF 依赖的 Python。请先激活 ESP-IDF 工具链。');
  const pythonBin = path.dirname(python);
  const sdkEnv = {...env,
    IDF_PATH: idfRoot, IDF_TOOLS_PATH: localBundle ? path.join(toolsPath, 'tools') : toolsPath,
    IDF_PYTHON_ENV_PATH: path.dirname(pythonBin),
    PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', NO_COLOR: '1',
  };
  const bins = [pythonBin];
  if (localBundle) {
    for (const tool of ['cmake', 'ninja', 'riscv32-esp-elf']) {
      const [version] = await subdirectories(path.join(toolsPath, 'tools', tool));
      if (version) bins.push(path.join(version, 'bin'), version, path.join(version, tool, 'bin'));
    }
    const [romDir] = await subdirectories(path.join(toolsPath, 'tools', 'esp-rom-elfs'));
    if (romDir) sdkEnv.ESP_ROM_ELF_DIR = romDir;
    sdkEnv.ESP_IDF_VERSION = '6.1';
  }
  sdkEnv.PATH = [...bins, env.PATH].filter(Boolean).join(path.delimiter);
  const version = (await runProcess(python, [idf, '--version'], {env: sdkEnv})).trim();
  const match = version.match(/ESP-IDF\s+v?(\d+)\.(\d+)/i);
  if (!match || Number(match[1]) < 6 || (Number(match[1]) === 6 && Number(match[2]) < 1)) {
    throw new Error(`烧录工作台需要 ESP-IDF 6.1 或更新版本，当前为 ${version || '未知'}。`);
  }
  await runProcess(python, ['-m', 'esptool', 'version'], {env: sdkEnv});
  return {python, idf, env: sdkEnv, version};
}

const serialQuery = `import json
from serial.tools.list_ports import comports
print(json.dumps([{"path": p.device, "label": p.description, "vid": p.vid,
                   "pid": p.pid, "serial": p.serial_number, "location": p.location}
                  for p in sorted(comports()) if p.vid is not None]))`;
const safePort = /^(?:COM[1-9]\d{0,3}|\/dev\/(?:ttyUSB\d+|ttyACM\d+|(?:tty|cu)\.[\w-]+))$/i;

export async function listUsbPorts({python, env}) {
  const stdout = await runProcess(python, ['-c', serialQuery], {env});
  return JSON.parse(stdout).filter(port => safePort.test(port.path));
}

export function portIdentity(port) {
  return JSON.stringify([port.path, port.vid, port.pid, port.serial, port.location]);
}
