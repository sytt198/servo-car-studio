import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowDown, ArrowSquareOut, ArrowsClockwise, BoxArrowDown, CaretDown, CaretRight, Code, Cube, DownloadSimple, Eye, EyeSlash, GridFour, MagnifyingGlass, Stack, UploadSimple, X} from '@phosphor-icons/react';
import Motion from './Motion.jsx';
import Vehicle from './Vehicle.jsx';
import {DiyLibrary, DiyInspector, useDiy} from './Diy.jsx';
import {DEFAULT_PLAN, defaultHardware, generateFirmware, planText, validateHardware, validatePlan} from './control.mjs';
import {base, getValues, normalizeAppearance, readDraft, routes, saveFile, storeDraft, tireColors} from './project.mjs';
import {bodyParameters, DEFAULT_BODY_COLOR, DEFAULT_TIRE_COLOR, shellTravelFor} from './customizeBody.mjs';
import {createRoofGrid} from './roofGrid.mjs';
import {initialRemoteSource, normalizeRemoteSource, writeC6Project} from './C6Remote.jsx';
import {readStationTransfer, STATION_HASH} from './stationClient.mjs';

const draft = readDraft();
const transfer = readStationTransfer(location.origin, location.hash);
const initialPlan = () => { try { return validatePlan(transfer?.plan ?? draft.plan); } catch { return DEFAULT_PLAN; } };
const initialHardware = () => { try { return validateHardware(transfer?.hardware ?? draft.hardware); } catch { return defaultHardware(); } };
const currentRoute = () => {
  const path = location.hash.slice(1).split('?')[0];
  return routes.includes(path) ? path : 'structure';
};
const views = [['iso','等轴'],['top','顶视'],['front','正视'],['side','侧视']];
const sections = [['structure', Cube, '结构参数'], ['motion', Code, '运动与代码'], ['export', BoxArrowDown, '项目导出']];
const groupNames = {drive: '车轮与舵机', structure: '底盘与上装', power: '电池与供电', electronics: '电路板'};
const bodyColors = [
  ['钴蓝', '#245ad2'], ['暖橙', '#cf5c2c'], ['松绿', '#228166'], ['莓红', '#b0385f'], ['砂白', '#ddd3bd'],
];
const roofGridFor = (values, enabled) => {
  const {lengthTravel, widthTravel} = shellTravelFor(values);
  return createRoofGrid(lengthTravel * 1000, widthTravel * 1000, enabled);
};

export default function App() {
  const [route, setRoute] = useState(currentRoute);
  const [manifest, setManifest] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [values, setValues] = useState(() => {
    const saved = migrateValues(draft);
    return {...saved, ...getValues(null, saved)};
  });
  const [appearance, setAppearance] = useState(() => normalizeAppearance(draft.appearance));
  const [structurePane, setStructurePane] = useState('parameters');
  const [remoteSource, setRemoteSource] = useState(() => normalizeRemoteSource(draft.remoteSource) ?? initialRemoteSource);
  const [plan, setPlan] = useState(initialPlan);
  const [hardware, setHardware] = useState(initialHardware);
  const [selected, setSelected] = useState(null);
  const [hidden, setHidden] = useState([]);
  const [exploded, setExploded] = useState(0);
  const [grid, setGrid] = useState(true);
  const [view, setView] = useState('iso');
  const [ready, setReady] = useState(0);
  const [notice, setNotice] = useState('');
  const [packing, setPacking] = useState(false);
  const viewer = useRef(null);
  const importer = useRef(null);
  const building = route === 'structure' && structurePane === 'diy';
  const {bodyLength, bodyWidth, wheelDiameter} = values;
  const studGrid = useMemo(() => roofGridFor({bodyLength, bodyWidth, wheelDiameter}, appearance.expandStuds),
    [bodyLength, bodyWidth, wheelDiameter, appearance.expandStuds]);
  const diy = useDiy(draft.pieces, building, appearance.mosaico, viewer, studGrid);
  const changeMosaico = (enabled) => {
    if (enabled && !diy.canAddMosaico) { setNotice('请先移开 Mosaico 安装区的组件。'); return; }
    setAppearance(current => ({...current, mosaico: enabled}));
  };
  useEffect(() => {
    if (transfer) history.replaceState(history.state, '', STATION_HASH);
  }, []);
  function changeRoof(nextValues, expandStuds) {
    if (!diy.canUseGrid(roofGridFor(nextValues, expandStuds))) {
      setNotice('请先在「自由拼搭」移开依赖扩展凸点的组件。');
      return false;
    }
    setValues(nextValues);
    if (expandStuds !== appearance.expandStuds) setAppearance(current => ({...current, expandStuds}));
    return true;
  }
  function changeParameter(id, value) {
    const next = {...values, [id]: value};
    if (id === 'coverLift') {setValues(next); return true;}
    return changeRoof(next, appearance.expandStuds);
  }
  function resetStructure() {
    if (!changeRoof(getValues(manifest), true)) return;
    setAppearance(current => ({...current, bodyColor: null, tireColor: null}));
    setHidden([]); setExploded(0); selectView('iso');
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch(base + 'model/manifest.json', {signal: controller.signal}).then(response => {
      if (!response.ok) throw new Error('装配清单加载失败');
      return response.json();
    }).then(data => {
      if (!Array.isArray(data.parts) || typeof data.glb !== 'string') throw new Error('装配清单格式不完整');
      setManifest(data); setValues(previous => getValues(data, previous));
    }).catch(cause => { if (cause.name !== 'AbortError') setLoadError(cause.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const update = () => {setRoute(currentRoute()); setView('iso'); setReady(0);};
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => { if (manifest) storeDraft({version: 2, values, plan, hardware, appearance, pieces: diy.pieces, remoteSource}); }, [manifest, values, plan, hardware, appearance, diy.pieces, remoteSource]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5500);
    return () => clearTimeout(timer);
  }, [notice]);

  function project() {
    return {version: 2, source: manifest?.source ?? null, values: getValues(manifest, values), plan, hardware, appearance, pieces: diy.pieces, remoteSource};
  }
  async function importFile(file) {
    if (!file || !manifest) return;
    try {
      const data = JSON.parse(await file.text());
      if (![1, 2].includes(data?.version) || data.source?.sha256 !== manifest.source?.sha256) throw new Error('项目版本或装配来源不匹配。');
      const nextPlan = validatePlan(data.plan);
      const nextHardware = validateHardware(data.hardware);
      const nextValues = getValues(manifest, migrateValues(data));
      const nextAppearance = normalizeAppearance(data.appearance);
      diy.restore(data.pieces, nextAppearance.mosaico, roofGridFor(nextValues, nextAppearance.expandStuds));
      setAppearance(nextAppearance);
      setRemoteSource(normalizeRemoteSource(data.remoteSource) ?? initialRemoteSource);
      setValues(nextValues); setPlan(nextPlan); setHardware(nextHardware); setNotice('项目已载入。');
      if (route === 'motion') location.hash = 'structure';
    } catch (cause) { setNotice(cause.message); }
  }
  function saveProject() { saveFile('ServoCar-project.json', JSON.stringify(project(), null, 2), 'application/json'); }
  async function exportBundle() {
    if (packing || !manifest) return;
    setPacking(true);
    try {
      const {default: JSZip} = await import('jszip');
      const zip = new JSZip();
      zip.file('ServoCar-project.json', JSON.stringify(project(), null, 2));
      zip.file('motion.txt', planText(plan));
      await writeC6Project(zip.folder('esp32c6-sg90-web'), remoteSource);
      try { zip.file('ServoCar/ServoCar.ino', generateFirmware(plan, hardware)); }
      catch (cause) { zip.file('firmware-status.txt', cause.message); }
      if (ready && viewer.current) {
        zip.file('ServoCar-preview.glb', await viewer.current.exportMesh());
        zip.file('ServoCar-Fusion-mm.stl', await viewer.current.exportStl());
      }
      zip.file('README.txt', '舵机小车工程。GLB 保留当前预览的外观。STL 可在 Fusion 中通过插入网格按毫米导入。Arduino 与 ESP-IDF 是不同的控制工程。项目 JSON 可在工作台重新载入。');
      saveFile('ServoCar-workspace.zip', await zip.generateAsync({type: 'blob', compression: 'DEFLATE'}));
      setNotice('项目包已生成。');
    } catch (cause) { setNotice('导出失败：' + cause.message); }
    finally { setPacking(false); }
  }

  const model = (motion = null) => manifest ? <Vehicle ref={viewer} manifest={manifest} values={values} appearance={appearance} studGrid={studGrid} pieces={diy.pieces} diy={building ? diy.scene : null} selected={building ? null : selected} hidden={building || motion || route === 'export' ? [] : hidden} exploded={route === 'structure' && !building ? exploded : 0} grid={grid} motion={motion} onSelect={setSelected} onReady={setReady} /> : <div className="loading">{loadError || '正在读取舵机小车装配…'}</div>;
  const sourceName = manifest?.source?.name ?? '舵机小车.f3z';
  const activePart = manifest?.parts.find(item => item.id === selected);
  const selectView = (id) => {setView(id); viewer.current?.view(id);};
  const panelTabs = <nav className="local-tabs structure-tabs" aria-label="结构工作区">{[['parameters', '结构参数'], ['diy', '自由拼搭']].map(([id, title]) => <button key={id} className={structurePane === id ? 'active' : ''} aria-pressed={structurePane === id} onClick={() => setStructurePane(id)}>{title}</button>)}</nav>;
  const mosaicoToggle = <label className="mosaico-toggle"><span><b>加装 Mosaico</b><small>随三维装配导出</small></span><input type="checkbox" role="switch" checked={appearance.mosaico} onChange={event => changeMosaico(event.target.checked)}/></label>;
  const studToggle = <label className="mosaico-toggle"><span><b>随车身扩展凸点</b><small>{appearance.expandStuds ? studGrid.extraStuds.length ? `已新增 ${studGrid.extraStuds.length} 个 · 间距 8 mm` : '拉长或加宽车身后自动增加' : '当前显示原车凸点'}</small></span><input type="checkbox" role="switch" checked={appearance.expandStuds} onChange={event => changeRoof(values, event.target.checked)}/></label>;
  return <div className={'app route-' + route}>
    <header className="topbar">
      <a href="#structure" aria-label="SophiMotion 舵机小车工作台" className="brand"><img alt="SophiMotion" src={base + 'brand/logo.svg'} /></a><span className="top-divider"/><strong>舵机小车工作台</strong>
      <nav className="navigation" aria-label="工作台">{sections.map(([id, Icon, title]) => <a href={'#' + id} key={id} aria-current={route === id ? 'page' : undefined}><Icon size={19}/>{title}</a>)}</nav>
      <button className="button top-save" onClick={saveProject} disabled={!manifest}><DownloadSimple />保存项目</button>
    </header>

    {route === 'structure' && <main className="structure-layout">
      {building ? <DiyLibrary diy={diy}/> : <PartTree manifest={manifest} selected={selected} setSelected={setSelected} hidden={hidden} setHidden={setHidden}/>}
      <section className="scene-panel" aria-label={building ? '自由拼搭三维区域' : '装配预览'} {...(building ? diy.dropHandlers : {})}>
        <div className="scene-head"><div><h1>{building ? '自由拼搭' : '舵机小车'}</h1><div className="scene-source">{building ? '原车凸点底架' : sourceName}</div></div>
          <div className="view-tools"><div className="segmented">{views.map(([id, title]) => <button className={view === id ? 'active' : ''} key={id} onClick={() => selectView(id)}>{title}</button>)}</div><button className={'button icon ' + (grid ? 'active' : '')} aria-label="显示网格" aria-pressed={grid} onClick={() => setGrid(!grid)}><GridFour /></button></div>
        </div>
        {model()}
        <div className="scene-foot">{building ? <span aria-live="polite">{diy.message || '拖入组件，或先选组件再点击凸点'}</span> : <label><Stack size={17}/>爆炸视图<input type="range" aria-label="爆炸程度" min="0" max="1" step=".01" value={exploded} onChange={event => setExploded(Number(event.target.value))}/></label>}<span>{building ? `${diy.pieces.length} 个拼搭件` : ready ? `${ready} 个零件` : '装配预览'} <i/> 毫米</span></div>
        {!building && activePart && <div className="selected-part"><Cube size={16}/><b>{activePart.name}</b><button className="button icon" aria-label="取消选中" onClick={() => setSelected(null)}><X size={15}/></button></div>}
      </section>
      <aside className="inspector"><div className="rail-heading">{panelTabs}{!building && <button className="button icon" aria-label="恢复结构默认值" title="恢复默认" disabled={!manifest} onClick={resetStructure}><ArrowsClockwise /></button>}</div>
        <div className="inspector-body">
          {building ? <><DiyInspector diy={diy}/>{studToggle}{mosaicoToggle}</> : <>
          <PaintControl title="车身颜色" label="车身" colors={bodyColors} value={appearance.bodyColor} fallback={DEFAULT_BODY_COLOR} setValue={bodyColor => setAppearance(current => ({...current, bodyColor}))}/>
          <h3>车身与车轮</h3>
          {[...bodyParameters, ...(manifest?.adjustments ?? []).filter(item => item.kind !== 'radial')].map(item => <Parameter key={item.id} item={item} value={values[item.id] ?? item.default} setValue={value => changeParameter(item.id, value)}/>)}
          {studToggle}
          <PaintControl title="轮胎颜色" label="轮胎" colors={tireColors} value={appearance.tireColor} fallback={DEFAULT_TIRE_COLOR} setValue={tireColor => setAppearance(current => ({...current, tireColor}))}/>
          {mosaicoToggle}
          {!!manifest?.parameters?.length && <details open className="native-parameters"><summary>Fusion 原始参数</summary><dl>{manifest.parameters.map((p, i) => <div key={p.id ?? i}><dt title={p.name}>{p.label ?? p.name}</dt><dd title={p.expression}>{p.expression ?? `${p.value} ${p.unit ?? ''}`}</dd></div>)}</dl></details>}
          {activePart && <div className="part-detail"><h3>{activePart.name}</h3><p className="hint">{activePart.path}</p>{activePart.min && activePart.max && <p className="mono">{activePart.max.map((x, i) => (x - activePart.min[i]).toFixed(1)).join(' × ')} mm</p>}</div>}
          <a className="primary rail-cta" href="#motion"><Code size={17}/>进入运动与代码 <CaretRight size={14}/></a></>}
        </div>
      </aside>
    </main>}

    {route === 'motion' && <main><Motion plan={plan} setPlan={setPlan} hardware={hardware} setHardware={setHardware} scene={model} remoteSource={remoteSource} setRemoteSource={setRemoteSource}/></main>}

    {route === 'export' && <main className="export-layout"><section className="export-copy">
      <h1>导出项目</h1><p>保存结构参数、动作程序和控制代码，便于继续编辑或在另一台电脑恢复。</p>
      <div className="export-options">
        <ExportOption icon={BoxArrowDown} title="完整项目包" detail="参数 JSON、三维装配、动作代码、Arduino 源码和 ESP-IDF 热点控制工程" action={packing ? '正在打包…' : '下载 ZIP'} disabled={!ready || packing} run={exportBundle}/>
        <ExportOption icon={Cube} title="当前三维装配" detail="GLB 格式，保留当前装配参数，用于三维查看与交换" action="下载 GLB" disabled={!ready} run={async () => {try {saveFile('ServoCar-preview.glb', await viewer.current.exportMesh(), 'model/gltf-binary');} catch (cause) {setNotice(cause.message);}}}/>
        <ExportOption icon={Cube} title="Fusion 装配网格" detail="STL 格式，在 Fusion 中使用「插入网格」并选择毫米" action="下载 STL" disabled={!ready} run={async () => {try {saveFile('ServoCar-Fusion-mm.stl', await viewer.current.exportStl());} catch (cause) {setNotice(cause.message);}}}/>
        <ExportOption icon={DownloadSimple} title="项目参数" detail="JSON 格式，包含装配配置、动作和板卡设置" action="保存 JSON" disabled={!manifest} run={saveProject}/>
        <ExportOption icon={UploadSimple} title="载入已有项目" detail="使用此工作台导出的同一车型参数文件" action="导入 JSON" disabled={!manifest} run={() => importer.current.click()}/>
      </div>
      <p className="hint">GLB 是装配网格。需要修改原生设计特征时，请打开你的 Fusion 归档。</p>
    </section><section className="export-scene" aria-label="待导出的三维装配">{model()}</section></main>}

    <footer className="footer"><span>{manifest?.source?.revision ? `Fusion 装配 · rev ${manifest.source.revision}` : sourceName}</span><div><a href="https://sophimotion.github.io/AE/#foldbot" target="_blank" rel="noreferrer">FoldBot 参考 <ArrowSquareOut/></a><a href="https://sophimotion.github.io/AE/?project=public-sophicore-wave" target="_blank" rel="noreferrer">Sophicore Wave <ArrowSquareOut/></a></div></footer>
    <input hidden ref={importer} type="file" accept="application/json,.json" onChange={event => {importFile(event.target.files?.[0]); event.target.value = '';}}/>
    {notice && <div className="toast" role="status"><span>{notice}</span><button className="button icon" aria-label="关闭消息" onClick={() => setNotice('')}><X/></button></div>}
  </div>;
}

function migrateValues(draft) {
  const values = draft.values ?? {};
  const diameter = values.wheelDiameter;
  return draft.version === 1 && typeof diameter === 'number' ? {...values, wheelDiameter: diameter + 1} : values;
}

function PartTree({manifest, selected, setSelected, hidden, setHidden}) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState([]);
  const groups = useMemo(() => {
    const map = new Map();
    for (const p of manifest?.parts ?? []) {
      const key = groupNames[p.group] ?? p.group ?? '装配部件';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(p);
    }
    return [...map];
  }, [manifest]);
  function toggle(id) {setHidden(hidden.includes(id) ? hidden.filter(item => item !== id) : [...hidden, id]);}
  return <aside className="part-tree"><div className="rail-heading"><h2>装配零件</h2><span className="number mono">{manifest?.parts.length ?? '—'}</span></div><label className="search"><MagnifyingGlass size={16}/><input aria-label="搜索零件" placeholder="搜索零件" value={query} onChange={event => setQuery(event.target.value)}/></label>
    <div className="tree-list">{groups.map(([group, parts]) => {
      const visible = parts.filter(item => `${item.name} ${item.path}`.toLowerCase().includes(query.trim().toLowerCase()));
      if (!visible.length) return null;
      const groupedByDefault = group === '电路板';
      const expanded = !!query || (groupedByDefault ? collapsed.includes(group) : !collapsed.includes(group));
      return <section key={group}><button className="group-label" aria-expanded={expanded} onClick={() => setCollapsed(collapsed.includes(group) ? collapsed.filter(item => item !== group) : [...collapsed, group])}>{expanded ? <CaretDown/> : <CaretRight/>}<b>{group}</b><small>{visible.length}</small></button>
        {expanded && visible.map(item => <div key={item.id} className={'tree-row ' + (selected === item.id ? 'selected' : '')}>
          <button title={item.path ?? item.name} onClick={() => setSelected(item.id)}><Cube size={15}/><span>{item.name}</span></button><button aria-label={`${hidden.includes(item.id) ? '显示' : '隐藏'} ${item.name}`} onClick={() => toggle(item.id)}>{hidden.includes(item.id) ? <EyeSlash size={15}/> : <Eye size={15}/>}</button>
        </div>)}</section>;
    })}</div>
  </aside>;
}

function Parameter({item, value, setValue}) {
  const [entry, setEntry] = useState(String(value));
  useEffect(() => setEntry(String(value)), [value]);
  const step = item.step ?? 1;
  function commit(next) {
    const clamped = Math.max(item.min, Math.min(item.max, next));
    const snapped = Math.round((clamped - item.min) / step) * step + item.min;
    const normalized = Math.max(item.min, Math.min(item.max, +snapped.toFixed(6)));
    setEntry(String(setValue(normalized) === false ? value : normalized));
  }
  return <div className="param"><div className="param-line"><label htmlFor={'param-' + item.id}>{item.label ?? item.id}</label><div><input id={'param-' + item.id} type="number" min={item.min} max={item.max} step={step} value={entry} onChange={event => setEntry(event.target.value)} onBlur={() => entry.trim() && Number.isFinite(+entry) ? commit(+entry) : setEntry(String(value))} onKeyDown={event => {if (event.key === 'Enter') event.currentTarget.blur();}}/><span>{item.unit ?? 'mm'}</span></div></div>
    <input type="range" aria-label={`${item.label}滑杆`} min={item.min} max={item.max} step={step} value={value} onChange={event => commit(Number(event.target.value))}/><div className="range-label mono"><span>{item.min}</span><span>{item.max}</span></div>{item.note && <p className="hint">{item.note}</p>}
  </div>;
}

function PaintControl({title, label, colors, value, fallback, setValue}) {
  return <div className="tire-color">
    <h3>{title}</h3>
    <div className="tire-swatches">
      {colors.map(([name, hex]) => <button type="button" key={hex} style={{'--swatch': hex}} title={name} aria-label={label + name} aria-pressed={value === hex} onClick={() => setValue(hex)}/>)}
      <label title="自选颜色"><input type="color" aria-label={`自选${label}颜色`} value={value ?? fallback} onChange={event => setValue(event.target.value)}/></label>
    </div>
    <button type="button" className="text-button" disabled={!value} onClick={() => setValue(null)}>恢复默认{label}色</button>
  </div>;
}

function ExportOption({icon: Icon, title, detail, action, disabled, run}) {
  return <div className="export-row"><span className="file-icon"><Icon size={22}/></span><div><b>{title}</b><p>{detail}</p></div><button className="button" disabled={disabled} onClick={run}><ArrowDown size={14}/>{action}</button></div>;
}
