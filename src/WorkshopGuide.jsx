import {useState} from 'react';
import {ArrowRight, Circuitry, Wrench} from '@phosphor-icons/react';

export default function WorkshopGuide({onBuild}) {
  const [revision, setRevision] = useState('v4');
  const v4 = revision === 'v4';
  return <div className="panel-body workshop-panel">
    <h2>组装与接线</h2>
    <div className="segmented workshop-revisions" aria-label="接线版本">
      <button className={v4 ? 'active' : ''} aria-pressed={v4} onClick={() => setRevision('v4')}>MOSAICO V4</button>
      <button className={!v4 ? 'active' : ''} aria-pressed={!v4} onClick={() => setRevision('c6')}>小车 v2 · XIAO C6</button>
    </div>
    <section className="workshop-step"><Wrench size={22}/><div>
      <h3>装车并标记左右轮</h3>
      <ol>
        <li>沿车头朝向标记左右。将两只 360° 连续旋转舵机固定到对应支架，装好两个驱动轮和两个随动轮。</li>
        <li>{v4 ? 'V4 底板约 45 × 45 mm，四孔为 39 mm 方阵、孔径约 2.2 mm。核对底盘孔位后用 M2 绝缘柱固定。' : '用绝缘柱固定载板。'}留出 USB、开关和插头空间，理线后手转四轮确认线束不会碰轮胎。</li>
        <li>先断开电池。第一次编译烧录只接控制板 USB 数据线，联调时再接舵机电源并架空车轮。</li>
      </ol>
    </div></section>
    <section className="workshop-step"><Circuitry size={22}/><div>
      <h3>{v4 ? '识别 V4 的两组三针口' : '连接小车 v2 的 J7 与 J8'}</h3>
      {v4 ? <p className="hint">电池插座在右侧、SCREEN OUT 排针朝下时，左侧上方是 J8、下方是 J7。两组三针从上到下均为 GND、5V、SIG。XIAO 插在中间两组插座，USB 口朝上侧「USB」丝印，确认引脚对齐后插入。</p>
        : <p className="hint">以下对应小车 v2 的 XIAO ESP32-C6 与原理图接口。按舵机实际接到车身的哪一侧，在网页里设定左右。</p>}
      <table className="workshop-table"><thead><tr><th>接线</th><th>{v4 ? 'V4 板图丝印' : '小车 v2 原理图'}</th></tr></thead><tbody>
        <tr><td>地线</td><td>{v4 ? 'GND（上）' : 'J7 / J8 第 3 脚 GND'}</td></tr>
        <tr><td>舵机电源</td><td>{v4 ? '5V（中），通电前核对该口额定输出' : 'J7 / J8 第 2 脚 5V，舵机与控制器共地'}</td></tr>
        <tr><td>控制信号</td><td>{v4 ? 'SIG（下），芯片 GPIO 以对应版原理图或通断实测为准' : 'J7 / J8 第 1 脚 SIG，XIAO D8/GPIO19、D9/GPIO20'}</td></tr>
      </tbody></table>
      <p className="hint">{v4 ? '拔去 USB 和电池后，按 V4 原理图或测量 SIG 到 XIAO 引脚的通路确认 GPIO。串联电阻可能让通断档不响，可用电阻档核对。按 CN1 的 1S 3.7V 和正负丝印接电，并在插舵机前确认 5V 端电压与极性。' : 'C6 预设使用 GPIO19 为左、GPIO20 为右。若现场装配左右相反，可在网页对调信号设置。'}</p>
    </div></section>
    <button className="primary" onClick={onBuild}>进入编译烧录<ArrowRight size={16}/></button>
  </div>;
}
