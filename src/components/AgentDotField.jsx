import { useEffect, useRef } from 'react';

const frameInterval = 1000 / 28;
const pulseDuration = 2.8;

function makeGrid(width, height) {
  const spacing = Math.max(11, Math.ceil(Math.sqrt(width * height / 6800)));
  const dots = [];
  for (let y = spacing / 2; y < height; y += spacing) {
    for (let x = spacing / 2; x < width; x += spacing) {
      const horizontal = Math.abs(2 * x / width - 1);
      const vertical = Math.abs(2 * y / height - 1);
      dots.push({
        x, y,
        // Leave space for the transcript while the waves get brighter near the perimeter.
        edge: .34 + .66 * Math.max(horizontal ** 1.5, vertical ** 2 * .72),
        diagonal: .017 * x + .026 * y,
        fold: .031 * x - .019 * y + 1.6 * Math.sin(y * .009),
        bend: .012 * y + .035 * x + 1.4 * Math.sin(x * .005),
      });
    }
  }
  return dots;
}

function createDotField(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const layer = canvas.parentElement;
  const stage = layer.parentElement;
  let size = { width: 1, height: 1 };
  let dots = [];
  let palette = [];
  let lastPaletteRead = -Infinity;
  let phase = 0;
  let frame = 0;
  let lastPaint = 0;
  let launchTime = null;
  let pulseOrigin = null;
  let visible = false;
  let running = false;

  function paint(now) {
    if (now - lastPaletteRead > 1000) {
      const style = getComputedStyle(stage);
      palette = ['--accent', '--magic-violet', '--magic-cyan'].map((name) => style.getPropertyValue(name).trim());
      lastPaletteRead = now;
    }
    const age = launchTime === null ? Infinity : (now - launchTime) / 1000;
    if (age < .4) {
      const button = stage.querySelector('.composer-dock .send-button')?.getBoundingClientRect();
      const rect = layer.getBoundingClientRect();
      if (button?.width) {
        pulseOrigin = { x: button.left + button.width / 2 - rect.left, y: button.top + button.height / 2 - rect.top };
      }
    }
    const pulse = age < pulseDuration ? pulseOrigin : null;
    const radialDistance = Math.min(size.width, size.height) * .8 + 200;
    const front = Math.max(0, age - .14) * radialDistance;
    const envelope = pulse ? (1 - age / pulseDuration) ** 2 : 0;

    ctx.clearRect(0, 0, size.width, size.height);
    let ink = -1;
    for (const dot of dots) {
      const curl = Math.sin(dot.fold * .52 + phase * .43) + .46 * Math.cos(dot.bend * .64 - phase * .35);
      const wave = dot.diagonal * .74 + curl - phase * .82;
      const crossing = .5 + .5 * Math.cos(dot.fold * .59 + curl * .53 + phase * .48);
      const crest = (.5 + .5 * Math.cos(wave)) ** 3;
      const wake = (.5 + .5 * Math.cos(wave + 1.34 + .4 * curl)) ** 5;
      const peak = crest * (.5 + .5 * crossing) + wake * .29;
      const distance = pulse ? Math.hypot(dot.x - pulse.x, dot.y - pulse.y) : 0;
      const echo = pulse ? Math.max(0, 1 - Math.abs(distance - front) / 39) * envelope : 0;
      const strength = Math.min(1, peak * dot.edge + echo * (.65 + .35 * dot.edge));
      const color = echo > .18 || wake > .65 ? 2 : crossing > .56 ? 1 : 0;
      if (color !== ink) {
        ctx.fillStyle = palette[color];
        ink = color;
      }
      ctx.globalAlpha = .038 + dot.edge * .048 + strength * .53;
      const diameter = 1.25 + strength * 3.55;
      ctx.fillRect(dot.x - diameter / 2, dot.y - diameter / 2, diameter, diameter);
    }
    ctx.globalAlpha = 1;
  }

  function tick(now) {
    if (now - lastPaint >= frameInterval) {
      phase += Math.min(now - lastPaint, 80) / 1000;
      paint(now);
      lastPaint = now;
    }
    frame = requestAnimationFrame(tick);
  }

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    size = { width, height };
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    dots = makeGrid(width, height);
    if (visible || lastPaint) paint(performance.now());
  });
  resize.observe(layer);

  return {
    update(active, waiting, launch) {
      if (launch !== launchTime) {
        launchTime = launch;
        pulseOrigin = null;
      }
      if (active && !visible && waiting) paint(performance.now());
      visible = active;
      const next = active && !waiting;
      if (next === running) return;
      running = next;
      cancelAnimationFrame(frame);
      if (running) {
        lastPaint = performance.now();
        paint(lastPaint);
        frame = requestAnimationFrame(tick);
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
    },
  };
}

export default function AgentDotField({ active, waiting, launch }) {
  const surface = useRef(null);
  const field = useRef(null);
  useEffect(() => {
    field.current = createDotField(surface.current);
    return () => field.current?.dispose();
  }, []);
  useEffect(() => field.current?.update(active, waiting, launch), [active, waiting, launch]);

  return (
    <div className="workspace-flow agent-dot-field" data-active={active} data-waiting={waiting} aria-hidden="true">
      <canvas className="agent-dot-field-grid" ref={surface} />
    </div>
  );
}
