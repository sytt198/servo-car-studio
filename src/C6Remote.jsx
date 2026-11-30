import {useEffect, useMemo, useState} from 'react';
import {ArrowSquareOut, Code, DownloadSimple, Play, WifiHigh} from '@phosphor-icons/react';
import {buildPreviewDocument} from './c6Preview.mjs';
import {saveFile} from './project.mjs';
import starter from '../firmware/esp32c6-sg90-web/main/index.html?raw';

const firmwareFiles = import.meta.glob([
  '../firmware/esp32c6-sg90-web/{CMakeLists.txt,sdkconfig.defaults,README.md}',
  '../firmware/esp32c6-sg90-web/main/{CMakeLists.txt,Kconfig.projbuild,*.c,*.h}',
  '../firmware/esp32c6-sg90-web/components/cjson/{CMakeLists.txt,*.c,*.h,LICENSE}',
], {query: '?raw', import: 'default'});

export const initialRemoteSource = starter;
export function normalizeRemoteSource(value) {
  return typeof value === 'string' && value.trim() && value.length <= 180000 ? value : null;
}
export async function writeC6Project(zip, html) {
  const files = await Promise.all(Object.entries(firmwareFiles).map(async ([path, load]) => [path.split('/esp32c6-sg90-web/')[1], await load()]));
  for (const [path, content] of files) zip.file(path, content);
  zip.file('main/index.html', html);
}

export default function C6Remote({source, setSource}) {
  const [pane, setPane] = useState('preview');
  const [draft, setDraft] = useState(source);
  const [error, setError] = useState('');
  const [packing, setPacking] = useState(false);
  const [reload, setReload] = useState(0);
  const preview = useMemo(() => {
    try { return {document: buildPreviewDocument(source, starter)}; }
    catch (cause) { return {error: cause.message}; }
  }, [source]);
  useEffect(() => setDraft(source), [source]);

  async function downloadProject() {
    if (packing) return;
    setPacking(true); setError('');
    try {
      const {default: JSZip} = await import('jszip');
      const zip = new JSZip();
      await writeC6Project(zip.folder('esp32c6-sg90-web'), source);
      saveFile('esp32c6-sg90-web.zip', await zip.generateAsync({type: 'blob', compression: 'DEFLATE'}));
    } catch (cause) {setError(cause.message);}
    finally {setPacking(false);}
  }

  function applyDraft() {
    const next = normalizeRemoteSource(draft);
    if (!next) {setError('请输入有效的控制页源码，最多 180000 字符。'); return;}
    try { buildPreviewDocument(next, starter); }
    catch (cause) {setError(cause.message); return;}
    setError(''); setSource(next); setPane('preview'); setReload(value => value + 1);
  }

  return <div className="panel-body c6-control">
    <div className="c6-heading"><div><h2>ESP32-C6 热点遥控</h2><p className="hint">D8 左轮 · D9 右轮 · SG90 360°</p></div><WifiHigh size={24}/></div>
    <div className="c6-connect"><p>实车通电后连接 <b>MakerCar-C6</b>，再打开小车提供的控制页。</p><a className="button" href="http://192.168.4.1/" target="_blank" rel="noreferrer"><ArrowSquareOut size={16}/>打开实车遥控</a></div>
    <nav className="local-tabs c6-tabs" aria-label="热点控制页工具"><button aria-pressed={pane === 'preview'} className={pane === 'preview' ? 'active' : ''} onClick={() => setPane('preview')}>模拟操作</button><button aria-pressed={pane === 'source'} className={pane === 'source' ? 'active' : ''} onClick={() => setPane('source')}><Code size={15}/>编辑控制页{draft !== source ? ' · 未应用' : ''}</button></nav>
    {pane === 'preview' ? <div className="c6-preview"><p className="hint">模拟前后左右、调速、急停和舵机校准。指令只在当前预览内执行。</p>{preview.error ? <p role="alert" className="error">{preview.error} 可进入编辑区修复源码。</p> : <iframe key={reload} title="ESP32-C6 热点遥控模拟" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={preview.document}/>}</div> :
      <div className="c6-editor"><p className="hint">网页可预览 HTML/CSS 改动，模拟运行原版控制逻辑。修改后的控制脚本随 ESP-IDF 工程下载，重新编译烧录后可在实车验证。</p><textarea aria-label="C6 控制页 HTML 源码" className="editor" spellCheck={false} rows={16} value={draft} maxLength={180000} onChange={event => setDraft(event.target.value)}/><div className="button-row"><button className="primary" disabled={draft === source} onClick={applyDraft}><Play size={16}/>应用并预览</button><button className="button" disabled={draft === starter} onClick={() => setDraft(starter)}>载入原版源码</button></div></div>}
    <div className="button-row c6-downloads"><button className="button" onClick={() => saveFile('index.html', source, 'text/html;charset=utf-8')}><DownloadSimple size={16}/>下载控制页</button><button className="button" disabled={packing} onClick={downloadProject}><DownloadSimple size={16}/>{packing ? '正在打包…' : '下载 ESP-IDF 工程'}</button></div>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
