import {useState} from 'react';
import {ArrowRight, Circuitry, Wrench} from '@phosphor-icons/react';
import {base} from './project.mjs';

export default function WorkshopGuide({onBuild}) {
  const [revision, setRevision] = useState('v4');
  const v4 = revision === 'v4';
  return <div className="panel-body workshop-panel">
    <h2>组装与接线</h2>
    <div className="segmented workshop-revisions" aria-label="接线版本">
      <button className={v4 ? 'active' : ''} aria-pressed={v4} onClick={() => setRevision('v4')}>MOSAICO V4 · 12 月 5 日</button>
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
        <tr><td>舵机电源</td><td>{v4 ? '5V_SERVO（中，第 2 脚），舵机与控制器共地' : 'J7 / J8 第 2 脚 5V，舵机与控制器共地'}</td></tr>
        {v4 ? <>
          <tr><td>左轮 SIG</td><td>J7 第 1 脚 → XIAO D8 / GPIO19</td></tr>
          <tr><td>右轮 SIG</td><td>J8 第 1 脚 → XIAO D9 / GPIO20</td></tr>
        </> : <tr><td>控制信号</td><td>J7 / J8 第 1 脚 SIG，XIAO D8/GPIO19、D9/GPIO20</td></tr>}
      </tbody></table>
      <p className="hint">{v4 ? 'CN1 使用 1S 锂电池（标称 3.7 V、满电 4.2 V）。接插前核对正负极，给舵机供电前测量两路 5V。按原理图，单接 XIAO USB 时舵机电源不供电。' : 'C6 预设使用 GPIO19 为左、GPIO20 为右。若现场装配左右相反，可在网页对调信号设置。'}</p>
      {v4 && <div className="workshop-schematic">
        <figure>
          <img src={base + 'workshop/servo-headers-dec2026.png'} alt="12 月 5 日原理图。J7 和 J8 的第 1 脚是信号，第 2 脚是 5V_SERVO，第 3 脚是 GND。" loading="lazy" />
          <figcaption>舵机接口 J7 与 J8 · 12 月 5 日原理图</figcaption>
        </figure>
        <details><summary>查看 XIAO 原理图接线</summary>
          <img src={base + 'workshop/xiao-j3-dec2026.png'} alt="XIAO 右侧排母 J3。SERVO1_PWM 对应 3、4 脚，SERVO2_PWM 对应 5、6 脚。" loading="lazy" />
        </details>
      </div>}
    </div></section>
    <button className="primary" onClick={() => onBuild(revision)}>{v4 ? '使用 V4 预设并编译' : '使用 v2 预设并编译'}<ArrowRight size={16}/></button>
  </div>;
}
