import {useEffect, useRef} from 'react';
import {base} from './project.mjs';
import {describeMotionStep} from './motionFrames.mjs';

const time = value => (value / 1000).toFixed(2);
const percent = value => Math.round(value * 100) + '%';

export default function MotionFrames({segments, active, seek}) {
  const strip = useRef(null);
  useEffect(() => {
    const list = strip.current;
    const selected = list?.querySelector('[aria-current="step"]');
    if (!selected || !list) return;
    const view = list.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.left < view.left) list.scrollLeft += item.left - view.left;
    if (item.right > view.right) list.scrollLeft += item.right - view.right;
  }, [active]);
  return <section className="motion-frames" aria-label="动作步骤图片">
    <div className="motion-frames-heading">
      <h2>动作步骤</h2>
      <span className="mono" aria-label="当前步骤">{active + 1} / {segments.length}</span>
    </div>
    <ol className="motion-frame-strip" ref={strip}>
      {segments.map((step, index) => {
        const {image, label} = describeMotionStep(step);
        return <li key={index}>
          <button type="button" className="motion-frame" aria-current={index === active ? 'step' : undefined} onClick={() => seek(step.start)}>
            <img alt="" src={base + `motion-steps/${image}.webp`} width="400" height="220" />
            <span className="motion-frame-title"><b>{index + 1}. {label}</b><span className="mono">{step.ms ? `${time(step.ms)} s` : '结束'}</span></span>
            <span className="motion-frame-wheels">左轮 {percent(step.left)} <span aria-hidden="true">·</span> 右轮 {percent(step.right)}</span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
}
