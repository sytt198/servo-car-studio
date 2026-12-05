import {useEffect, useRef, useState} from 'react';
import {ArrowSquareOut, Code, DownloadSimple, Plugs, UploadSimple} from '@phosphor-icons/react';
import {compileMotion, planText, validateHardware} from './control.mjs';
import {base} from './project.mjs';
import {stationLink, STATION_ORIGIN} from './stationClient.mjs';

async function stationRequest(action, payload) {
  const response = await fetch('/api/station/' + action, {
    cache: 'no-store',
    ...(payload && {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)}),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('请通过「启动烧录工作台」打开本机页面。');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || data.message || `烧录工作台返回 ${response.status}。`);
  return data;
}

function validateInput(source, hardware) {
  let plan;
  try {
    plan = compileMotion(source);
    const canonical = planText(plan);
    const config = validateHardware(hardware);
    if (!['esp32c6', 'esp32s31'].includes(config.board)) throw new Error('ESP-IDF 烧录支持 ESP32-C6 和 ESP32-S31。');
    if (config.leftPin == null || config.rightPin == null) throw new Error('请填入已确认的左右舵机 GPIO。');
    return {plan, canonical, key: JSON.stringify([canonical, config])};
  } catch (cause) {return {plan, error: cause.message};}
}

export default function WorkshopStation({plan, source, hardware, children, onApply, onControl, disconnectSerial}) {
  const local = location.origin === STATION_ORIGIN;
  const [station, setStation] = useState(null);
  const [job, setJob] = useState(null);
  const [ports, setPorts] = useState([]);
  const [port, setPort] = useState('');
  const [pending, setPending] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [compiled, setCompiled] = useState(null);
  const ticket = useRef(null);
  const input = validateInput(source, hardware);
  const busy = pending || !!ticket.current || job?.state === 'running' || station?.busy;
  const canFlash = !!compiled && compiled.key === input.key;
  const flashed = job?.operation === 'flash' && job.state === 'success';

  async function refreshPorts() {
    setError('');
    try {
      const result = await stationRequest('ports');
      setPorts(result.ports);
      setPort(previous => result.ports.some(item => item.path === previous) ? previous : '');
      setChecked(false);
    } catch (cause) { setError(cause.message); }
  }

  useEffect(() => {
    if (!local) return;
    let active = true;
    let checking = false;
    async function refresh() {
      if (checking) return;
      checking = true;
      try {
        const [status, progress] = await Promise.all([stationRequest('status'), stationRequest('job')]);
        if (!active) return;
        setStation(status);
        setJob(progress.job);
        const result = progress.job;
        if (ticket.current && result?.id === ticket.current.id && result.state !== 'running') {
          if (result.state === 'success' && result.buildId) setCompiled({id: result.buildId, key: ticket.current.key});
          ticket.current = null;
        }
      } catch (cause) {
        if (active) {setStation(null); setError(cause.message);}
      } finally { checking = false; }
    }
    refresh();
    const timer = setInterval(refresh, 1100);
    return () => {active = false; clearInterval(timer);};
  }, [local]);

  async function compile() {
    if (busy || input.error) return;
    setPending(true); setCompiled(null); setChecked(false); setError('');
    try {
      const result = await stationRequest('build', {source: input.canonical, hardware});
      ticket.current = {id: result.job.id, key: input.key};
      setJob(result.job);
      onApply(input.plan);
    } catch (cause) { setError(cause.message); }
    finally {setPending(false);}
  }

  async function flash() {
    if (busy || !canFlash || !port || !checked) return;
    setPending(true); setChecked(false); setError('');
    try {
      await disconnectSerial();
      const result = await stationRequest('flash', {buildId: compiled.id, port});
      setJob(result.job);
    } catch (cause) { setError(cause.message); }
    finally {setPending(false);}
  }

  return <div className="panel-body workshop-panel">
    <h2>编译与 USB 烧录</h2>
    <p className="hint">网页里的 drive、wait、stop 程序和舵机设置会编译成 ESP-IDF 固件。烧录后上电保持停止，通过「连接实车」启动车内程序或发送当前动作。</p>
    {children}
    {!local ? <div className="station-connect">
      <h3>现场电脑启动烧录工作台</h3>
      <p>安装 Node.js 22 与 ESP-IDF 6.1 工具链，解压工作台，在已激活 ESP-IDF 的终端启动，或双击 Windows 的「启动烧录工作台.cmd」。</p>
      {!input.plan && <p className="hint">这次编辑的动作语法有误。本机入口将带入上次已应用的程序。</p>}
      <div className="button-row">
        <a className="button" href={base + 'downloads/servo-workshop.zip'}><DownloadSimple size={18}/>下载烧录工作台</a>
        <a className="primary" href={stationLink(input.plan ?? plan, hardware)} target="_blank" rel="noreferrer"><ArrowSquareOut size={18}/>打开本机并带入程序</a>
      </div>
    </div> : <>
      <div className="device-status" role="status"><i className={'dot ' + (station?.ready ? 'jade' : '')}/>{station?.ready ? '本机 ESP-IDF 已就绪' : station?.detail || '正在检测本机工具链'}</div>
      <section className="station-actions">
        <h3>1. 编译当前动作和 GPIO 设置</h3>
        {input.error && <p className="hint">{input.error}</p>}
        <button className="primary" disabled={!station?.ready || busy || !!input.error} onClick={compile}><Code size={17}/>编译固件</button>
      </section>
      <section className="station-actions">
        <h3>2. 选择控制器的 USB 串口并写入</h3>
        <p className="hint">MOSAICO V4 请接载板上的 XIAO USB 数据口。12 月 5 日版预设为左轮 J7 / GPIO19、右轮 J8 / GPIO20。写入会替换所选芯片当前的应用固件。</p>
        <label className="station-port"><span>USB 串口</span><select value={port} onChange={event => {setPort(event.target.value); setChecked(false);}}>
          <option value="">选择连接的控制器</option>{ports.map(item => <option key={item.path} value={item.path}>{item.path} · {item.label}</option>)}
        </select></label>
        <button className="button" disabled={!station?.ready || busy} onClick={refreshPorts}><Plugs size={17}/>刷新串口</button>
        <label className="checkline"><input type="checkbox" checked={checked} disabled={busy || !canFlash || !port} onChange={event => setChecked(event.target.checked)}/>已核对板型与两路 GPIO，舵机动力电源已断开</label>
        <button className="primary" disabled={!station?.ready || busy || !canFlash || !port || !checked} onClick={flash}><UploadSimple size={17}/>烧录已编译固件</button>
        {!canFlash && <p className="hint">编译成功后可烧录。动作或板卡设置改动后需重新编译。</p>}
      </section>
      {(job || error) && <div className="station-result">
        {job && <><h3>{job.operation === 'build' ? '编译' : '烧录'}{({running:'中',success:'成功',error:'失败'})[job.state]}</h3><p role="status">{job.message}</p>{job.log && <pre className="mono">{Array.isArray(job.log) ? job.log.join('\n') : job.log}</pre>}</>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>}
      {flashed && <button className="primary" onClick={onControl}>进入实车控制</button>}
    </>}
  </div>;
}
