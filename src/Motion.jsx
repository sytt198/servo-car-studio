import {useEffect, useMemo, useRef, useState} from 'react';
import C6Remote from './C6Remote.jsx';
import WorkshopStation from './WorkshopStation.jsx';
import WorkshopGuide from './WorkshopGuide.jsx';
import MotionFrames from './MotionFrames.jsx';
import {currentMotionStep} from './motionFrames.mjs';
import {ArrowsClockwise, Check, Code, DownloadSimple, Pause, Play, Plugs, Sparkle, Stop, WarningCircle} from '@phosphor-icons/react';
import {askMotionProvider} from './assistant.mjs';
import {compileMotion, DEFAULT_PROMPT, generateFirmware, mosaicoV4Hardware, planText, SERIAL_BAUD, serialDrive, timeline, validatePlan, xiaoC6Hardware} from './control.mjs';
import {saveFile} from './project.mjs';
import {ServoSerial} from './serial.mjs';

const examples = [
  ['前进并转向', DEFAULT_PROMPT],
  ['原地左右转', '以 35% 速度左转 800 毫秒，然后以 35% 速度右转 800 毫秒，最后停止'],
  ['前进再倒车', '以 30% 速度前进 1 秒，等待 500 毫秒，再以 30% 速度后退 1 秒，最后停止'],
];

export function wheelPose(segments, elapsed) {
  let leftAngle = 0;
  let rightAngle = 0;
  for (const step of segments) {
    const active = Math.max(0, Math.min(step.end, elapsed) - step.start) / 1000;
    leftAngle += step.left * active * Math.PI * 2;
    rightAngle += step.right * active * Math.PI * 2;
  }
  return {leftAngle, rightAngle};
}

export default function Motion({plan, setPlan, hardware, setHardware, scene, remoteSource, setRemoteSource}) {
  const [intent, setIntent] = useState(DEFAULT_PROMPT);
  const [candidate, setCandidate] = useState(null);
  const [error, setError] = useState('');
  const [engine, setEngine] = useState({endpoint: '', model: '', apiKey: ''});
  const [asking, setAsking] = useState(false);
  const [codeDraft, setCodeDraft] = useState(planText(plan));
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState('offline');
  const [log, setLog] = useState('');
  const [armed, setArmed] = useState(false);
  const [pane, setPane] = useState(() => new URLSearchParams(location.hash.split('?')[1]).get('panel') === 'station' ? 'station' : 'actions');
  const [editFirmware, setEditFirmware] = useState(null);
  const [workshopDevice, setWorkshopDevice] = useState(false);
  const playback = useRef(null);
  const live = useRef(null);
  const onboard = useRef(null);
  const serial = useRef(null);
  const ask = useRef(null);
  const connection = useRef(false);
  const segments = useMemo(() => timeline(plan), [plan]);
  const duration = segments.at(-1)?.end ?? 0;
  const activeIndex = currentMotionStep(segments, elapsed);
  const active = segments[activeIndex] ?? {left: 0, right: 0};
  let firmware = '';
  let firmwareError = '';
  try { firmware = generateFirmware(plan, hardware); }
  catch (cause) { firmwareError = cause.message; }

  function showError(cause) { setError(cause.message ?? String(cause)); }
  function haltPreview() {
    if (playback.current !== null) cancelAnimationFrame(playback.current);
    playback.current = null;
    setPlaying(false);
  }
  function haltDevice() {
    if (live.current !== null) clearInterval(live.current);
    live.current = null;
    if (onboard.current) clearInterval(onboard.current.timer);
    onboard.current = null;
    serial.current?.send('STOP').catch(() => {});
  }
  function stop() { haltPreview(); haltDevice(); }
  function onStatus(next) {
    setStatus(next);
    if (next === 'offline') { haltDevice(); setArmed(false); setWorkshopDevice(false); }
  }
  function onSerialLine(line) {
    setLog(line);
    if (line === 'INFO WORKSHOP/1') setWorkshopDevice(true);
    if (onboard.current && /^(?:STOP |ERR )/.test(line)) {
      clearInterval(onboard.current.timer);
      onboard.current = null;
    }
  }
  if (!serial.current) serial.current = new ServoSerial(onStatus, onSerialLine);

  useEffect(() => {
    const stopWhenHidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', stopWhenHidden);
    window.addEventListener('blur', stop);
    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden);
      window.removeEventListener('blur', stop);
      if (playback.current !== null) cancelAnimationFrame(playback.current);
      haltDevice();
      ask.current?.abort();
      serial.current?.disconnect().catch(() => {});
    };
  }, []);

  function preview() {
    if (playing) { haltPreview(); return; }
    if (!duration) return;
    haltDevice();
    const offset = elapsed >= duration ? 0 : elapsed;
    const start = performance.now() - offset;
    setPlaying(true);
    const tick = (now) => {
      const time = Math.min(now - start, duration);
      setElapsed(time);
      if (time < duration) playback.current = requestAnimationFrame(tick);
      else { playback.current = null; setPlaying(false); }
    };
    playback.current = requestAnimationFrame(tick);
  }

  async function propose(useAI = false) {
    if (asking) return;
    setCandidate(null);
    setError('');
    try {
      if (!useAI) { setCandidate(compileMotion(intent)); return; }
      setAsking(true);
      ask.current = new AbortController();
      const timeout = setTimeout(() => ask.current?.abort(), 25000);
      try { setCandidate(validatePlan(await askMotionProvider({...engine, prompt: intent, previous: plan, signal: ask.current.signal}))); }
      finally { clearTimeout(timeout); setAsking(false); ask.current = null; }
    } catch (cause) { showError(cause); }
  }
  function apply(next) {
    stop(); setPlan(next); setCodeDraft(planText(next)); setElapsed(0); setCandidate(null); setError('');
  }
  function startDevice(steps = segments, showTime = true) {
    const end = steps.at(-1)?.end;
    if (!armed || status !== 'ready' || !end || live.current !== null || onboard.current) return;
    stop();
    const start = performance.now();
    let writing = false;
    const tick = async () => {
      if (writing) return;
      const now = performance.now() - start;
      const step = steps.find(item => now >= item.start && now < item.end);
      if (!step || document.hidden) { haltDevice(); if (showTime) setElapsed(Math.min(now, end)); return; }
      writing = true;
      try { await serial.current.send(serialDrive(step.left, step.right).trim()); if (showTime) setElapsed(now); }
      catch (cause) { haltDevice(); showError(cause); }
      finally { writing = false; }
    };
    live.current = setInterval(tick, 25);
    tick();
  }

  async function runOnboard() {
    if (!armed || !workshopDevice || status !== 'ready' || live.current !== null || onboard.current) return;
    stop();
    const run = {timer: null};
    onboard.current = run;
    try {
      await serial.current.send('ARM');
      if (onboard.current !== run) return;
      await serial.current.send('RUN');
      if (onboard.current !== run) return;
      let writing = false;
      run.timer = setInterval(async () => {
        if (document.hidden) {haltDevice(); return;}
        if (writing || onboard.current !== run) return;
        writing = true;
        try { await serial.current.send('KEEPALIVE'); }
        catch (cause) { haltDevice(); showError(cause); }
        finally {writing = false;}
      }, 100);
    } catch (cause) { haltDevice(); showError(cause); }
  }
  function changePane(next) {
    if (pane !== next) {stop(); setArmed(false); setError('');}
    setPane(next);
  }
  function changeHardware(value) { stop(); setArmed(false); setHardware(value); }
  function seek(time) { stop(); setElapsed(time); }

  return <div className="motion-layout">
    <section className="motion-left">
      <div className="section-heading"><h1>动作预览</h1><p>点选步骤图片跳到该动作，播放时会同步高亮。轮转角度用于演示。</p></div>
      <div className="motion-scene">{scene(wheelPose(segments, elapsed))}</div>
      <div className="transport"><button className="primary" onClick={preview} disabled={!duration}>{playing ? <Pause /> : <Play />}{playing ? '暂停预览' : '播放预览'}</button><button className="button icon" aria-label="回到起点" onClick={() => { stop(); setElapsed(0); }}><ArrowsClockwise /></button><span className="time mono">{(elapsed / 1000).toFixed(2)} / {(duration / 1000).toFixed(2)} s</span></div>
      <MotionFrames segments={segments} active={activeIndex} seek={seek}/>
      <Timeline segments={segments} duration={duration} elapsed={elapsed} seek={seek} />
      <div className="wheel-readout"><span><i className="dot blue"/>左轮 <b>{Math.round(active.left * 100)}%</b></span><span><i className="dot jade"/>右轮 <b>{Math.round(active.right * 100)}%</b></span><span>指令值</span></div>
    </section>
    <section className="motion-right">
      <nav className="local-tabs motion-tabs" aria-label="控制工具">{[['actions','Vibe Coding'],['assembly','组装接线'],['station','编译烧录'],['device','连接实车'],['firmware','控制源码'],['remote','C6 热点遥控']].map(([id, title]) => <button key={id} className={pane === id ? 'active' : ''} aria-pressed={pane === id} onClick={() => changePane(id)}>{title}</button>)}</nav>
      {pane === 'assembly' && <WorkshopGuide onBuild={revision => {
        changeHardware(revision === 'v4' ? mosaicoV4Hardware(hardware) : xiaoC6Hardware());
        changePane('station');
      }}/>}
      {pane === 'station' && <WorkshopStation plan={plan} source={codeDraft} hardware={hardware} onApply={apply} onControl={() => changePane('device')} disconnectSerial={() => serial.current.disconnect()}>
        <Hardware hardware={hardware} setHardware={changeHardware} station/>
        <div className="editor-heading"><h3>待编译动作代码</h3><span className="mono">drive / wait / stop</span></div>
        <textarea className="editor" aria-label="待编译动作代码" spellCheck={false} rows={6} value={codeDraft} onChange={event => setCodeDraft(event.target.value)}/>
      </WorkshopStation>}
      {pane === 'remote' && <C6Remote source={remoteSource} setSource={setRemoteSource}/>}
      {pane === 'actions' && <div className="panel-body">
        <h2>描述你想要的动作</h2><p className="hint">写下前进、转向、等待和停止，支持秒、毫秒和速度百分比。</p>
        <textarea className="intent" aria-label="动作需求" rows={4} value={intent} maxLength={1400} onChange={event => {setIntent(event.target.value); setCandidate(null);}} />
        <div className="chips">{examples.map(([title, value]) => <button key={title} className="chip" onClick={() => {setIntent(value); setCandidate(null);}}>{title}</button>)}</div>
        <button className="primary" onClick={() => propose()} disabled={asking || !intent.trim()}><Sparkle />生成动作草案</button>
        <details className="model-settings"><summary>使用自选 AI 模型</summary><p className="hint">使用支持 Chat Completions 与浏览器跨域访问的接口。点击生成后发送当前动作与描述，密钥只保存在当前页面内存。</p><label>接口地址<input value={engine.endpoint} type="url" placeholder="https://…/v1/chat/completions" onChange={event => setEngine({...engine, endpoint: event.target.value})}/></label><label>模型名<input value={engine.model} onChange={event => setEngine({...engine, model: event.target.value})}/></label><label>API 密钥<input autoComplete="off" type="password" value={engine.apiKey} onChange={event => setEngine({...engine, apiKey: event.target.value})}/></label><button className="button" onClick={() => propose(true)} disabled={asking || !engine.endpoint || !engine.model || !intent.trim()}><Sparkle />{asking ? '正在生成…' : '用模型生成草案'}</button></details>
        {candidate && <section className="proposal" aria-label="动作草案"><h3>待应用动作</h3><StepTable steps={candidate} /><button className="primary" onClick={() => apply(candidate)}><Check />应用并更新预览</button></section>}
        <div className="editor-heading"><h3>动作代码</h3><span className="mono">drive / wait / stop</span></div>
        <textarea className="editor" aria-label="动作代码编辑器" spellCheck={false} rows={8} value={codeDraft} onChange={event => setCodeDraft(event.target.value)} />
        <div className="button-row workshop-code-actions"><button className="button" onClick={() => {try {apply(compileMotion(codeDraft));} catch (cause) {showError(cause);}}}><Code />校验并应用代码</button>
        <button className="button" onClick={() => changePane('assembly')}>组装与接线</button>
        <button className="button" onClick={() => changePane('station')}>进入编译烧录</button></div>
      </div>}
      {pane === 'firmware' && <div className="panel-body"><h2>ESP32 控制源码</h2><p className="hint">当前动作程序与板卡设置生成 Arduino-ESP32 3.x 源码。可在这里编辑下载内容。</p><Hardware hardware={hardware} setHardware={changeHardware} />
        {firmwareError && <p className="error">{firmwareError}</p>}
        <div className="editor-heading"><h3>ServoCar.ino</h3>{editFirmware !== null && <button className="text-button" onClick={() => setEditFirmware(null)}>恢复生成版</button>}</div>
        <textarea className="editor firmware" aria-label="Arduino 源码编辑器" spellCheck={false} rows={14} value={editFirmware ?? firmware} onChange={event => setEditFirmware(event.target.value)} />
        <button className="primary" disabled={!(editFirmware ?? firmware)} onClick={() => saveFile('ServoCar.ino', editFirmware ?? firmware, 'text/plain;charset=utf-8')}><DownloadSimple />下载 Arduino 源码</button><p className="hint">手动改写的 Arduino 源码单独下载。动作预览使用已应用的动作代码。</p>
      </div>}
      {pane === 'device' && <div className="panel-body"><h2>USB 串口控制</h2><p className="hint">烧录工作台生成的固件并校准连续旋转舵机。串口握手成功后，才可发送当前动作。</p>
        <div className="device-status"><i className={'dot ' + (status === 'ready' ? 'jade' : '')}/>{({offline:'未连接', checking:'正在核对固件…', ready:'已识别 SERVO-CAR/1'})[status]}</div>
        <div className="button-row"><button className="button" disabled={status === 'checking'} onClick={async () => { if (connection.current) return; connection.current = true; setError(''); try { if (status === 'ready') await serial.current.disconnect(); else { await serial.current.disconnect(); await serial.current.connect(SERIAL_BAUD); await serial.current.send('INFO'); } } catch (cause) { showError(cause); } finally { connection.current = false; } }}><Plugs />{status === 'ready' ? '断开串口' : '选择 USB 串口'}</button><button className="button danger" disabled={status !== 'ready'} onClick={() => {stop(); setArmed(false);}}><Stop />立即停止</button></div>
        <label className="checkline"><input type="checkbox" checked={armed} disabled={status !== 'ready'} onChange={event => {if (!event.target.checked) haltDevice(); setArmed(event.target.checked);}}/>已检查接线、左右方向和停止中位，车轮架空</label>
        <div className="button-row">
          <button className="button" disabled={!armed || status !== 'ready'} onClick={() => startDevice([{start: 0, end: 250, left: .15, right: 0}], false)}>左轮低速点动</button>
          <button className="button" disabled={!armed || status !== 'ready'} onClick={() => startDevice([{start: 0, end: 250, left: 0, right: .15}], false)}>右轮低速点动</button>
        </div>
        <div className="button-row workshop-code-actions">
          <button className="primary" disabled={!armed || status !== 'ready' || !duration} onClick={() => startDevice()}><Play />发送当前动作</button>
          {workshopDevice && <button className="button" disabled={!armed || status !== 'ready'} onClick={runOnboard}>运行板内程序</button>}
        </div>
        <div className="serial-log mono" aria-live="polite">{log || '等待串口回执'}</div>
        <p className="hint">先用低速点动核对左右及方向。板内程序以最近一次烧录为准。即停、离开网页或通讯超时会停止动作。</p>
      </div>}
      {error && <div className="error motion-error" role="alert"><WarningCircle />{error}</div>}
    </section>
  </div>;
}

function StepTable({steps}) {
  return <table className="step-table"><thead><tr><th>步骤</th><th>左轮</th><th>右轮</th><th>持续</th></tr></thead><tbody>{steps.map((item, index) => <tr key={index}><td>{index + 1}</td><td>{Math.round(item.left * 100)}%</td><td>{Math.round(item.right * 100)}%</td><td>{item.ms} ms</td></tr>)}</tbody></table>;
}

function Timeline({segments, duration, elapsed, seek}) {
  const width = 600;
  const x = (time) => 14 + (width - 28) * time / (duration || 1);
  const y = (speed) => 53 - speed * 37;
  const line = (side) => segments.filter(step => step.ms).map((step, i) => `${i ? 'L' : 'M'}${x(step.start)} ${y(step[side])}H${x(step.end)}`).join(' ');
  return <div className="timeline"><svg viewBox={`0 0 ${width} 110`} aria-label="左右轮指令时间曲线" role="img">
    {[16,53,90].map(pos => <line key={pos} x1="14" x2={width - 14} y1={pos} y2={pos} stroke="#dce3ef"/>)}
    {segments.filter(step => step.ms > 0).map(step => <line key={step.start} x1={x(step.start)} x2={x(step.start)} y1="14" y2="96" stroke="#e2e8f0" />)}
    <path d={line('left')} fill="none" stroke="#0057ff" strokeWidth="3"/><path d={line('right')} fill="none" stroke="#049887" strokeWidth="2" strokeDasharray="5 4"/>
    <line x1={x(elapsed)} x2={x(elapsed)} y1="8" y2="99" stroke="#101b2f"/>
  </svg><input type="range" aria-label="动作时间游标" min="0" max={duration || 1} value={Math.min(elapsed, duration)} step="1" onChange={event => seek(Number(event.target.value))} /></div>;
}

function Hardware({hardware, setHardware, station = false}) {
  const patch = (key, value) => setHardware({...hardware, [key]: value});
  return <details className="model-settings" open={station || undefined}><summary>板卡与舵机校准</summary>
    <label>板卡<select value={hardware.board} onChange={event => setHardware({...hardware, board: event.target.value, leftPin: null, rightPin: null})}><option value="esp32c6">XIAO ESP32-C6</option><option value="esp32s3" disabled={station}>ESP32-S3 · Arduino</option><option value="esp32s31">ESP32-S31</option></select></label>
    <div className="button-row">
      <button className="button" onClick={() => setHardware(mosaicoV4Hardware(hardware))}>载入 MOSAICO V4 · 12 月 5 日版</button>
      <button className="button" onClick={() => setHardware(xiaoC6Hardware())}>载入小车 v2 · XIAO ESP32-C6</button>
    </div>
    <p className="hint">V4 预设按 J7 接左轮（D8 / GPIO19）、J8 接右轮（D9 / GPIO20），保留已填写的中位、方向和偏移。</p>
    {['left', 'right'].map((side, index) => <div key={side} className="hardware-grid"><b>{index ? '右' : '左'}舵机</b><label>GPIO<input type="number" value={hardware[`${side}Pin`] ?? ''} onChange={event => patch(`${side}Pin`, event.target.value === '' ? null : Number(event.target.value))}/></label><label>中位 µs<input type="number" value={hardware[`${side}Neutral`]} onChange={event => patch(`${side}Neutral`, Number(event.target.value))}/></label><label>偏移 µs<input type="number" value={hardware[`${side}Span`]} onChange={event => patch(`${side}Span`, Number(event.target.value))}/></label><label>方向<select value={hardware[`${side}Sign`]} onChange={event => patch(`${side}Sign`, Number(event.target.value))}><option value="1">正向</option><option value="-1">反向</option></select></label></div>)}
  </details>;
}
