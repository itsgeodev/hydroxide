import { useLayoutEffect, useRef } from 'react';

const flightTime = 760;
const duration = 1150;
const streaks = [
  { bend: 57, delay: 85, size: 3 },
  { bend: -44, delay: 70, size: 3 },
  { bend: 29, delay: 48, size: 5 },
  { bend: -18, delay: 30, size: 4 },
  { bend: 0, delay: 0, size: 9 },
];

function pointOnArc(source, target, progress, bend, arcScale) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const distance = Math.max(1, Math.hypot(dx, dy));
  const taper = Math.sin(Math.PI * progress);
  const offset = arcScale * taper * (Math.min(100, distance * .25) + bend * Math.cos(progress * Math.PI * 1.4));
  return {
    x: source.x + dx * progress - dy / distance * offset,
    y: source.y + dy * progress + dx / distance * offset,
  };
}

function diamond(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * .73, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size * .73, y);
  ctx.closePath();
  ctx.fill();
}

function paintStreak(ctx, source, target, streak, time, color, arcScale) {
  const progress = (time - streak.delay) / (flightTime - streak.delay);
  if (progress < 0 || progress > 1.24) return;
  const head = Math.min(progress, 1);
  const tail = Math.max(0, progress - .38);
  const opacity = Math.min(1, (1.24 - progress) / .24);
  const point = pointOnArc(source, target, head, streak.bend, arcScale);
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  let previous = pointOnArc(source, target, tail, streak.bend, arcScale);
  for (let i = 1; i <= 22; i++) {
    const strength = i / 22;
    const next = pointOnArc(source, target, tail + (head - tail) * strength, streak.bend, arcScale);
    ctx.beginPath();
    ctx.moveTo(previous.x, previous.y);
    ctx.lineTo(next.x, next.y);
    ctx.globalAlpha = strength * opacity * .12;
    ctx.lineWidth = strength * streak.size + 1;
    ctx.stroke();
    ctx.globalAlpha = strength ** 1.4 * opacity * .9;
    ctx.lineWidth = .4 + strength * streak.size * .34;
    ctx.stroke();
    previous = next;
  }
  ctx.globalAlpha = opacity;
  diamond(ctx, point.x, point.y, streak.size * opacity, color);
  ctx.globalAlpha = opacity * .85;
  diamond(ctx, point.x, point.y, streak.size * .45 * opacity, '#fff');
}

function paintHalo(ctx, center, progress, radius, color, tilt) {
  if (progress < 0 || progress >= 1) return;
  const spread = 1 - (1 - progress) ** 3;
  ctx.globalAlpha = (1 - progress) ** 2 * .8;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(center.x, center.y, 9 + radius * spread, 6 + radius * spread * .65, tilt, 0, Math.PI * 2);
  ctx.stroke();
}

function paintCharge(ctx, source, width, height, progress, color) {
  if (progress >= 1) return;
  const gap = 2 + 10 * (1 - (1 - progress) ** 2);
  ctx.globalAlpha = .72 * (1 - progress) ** 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(source.x - width / 2 - gap, source.y - height / 2 - gap,
    width + gap * 2, height + gap * 2, height / 3 + gap);
  ctx.stroke();
}

function paintSparks(ctx, center, progress, colors) {
  if (progress < 0 || progress >= 1) return;
  const spread = 1 - (1 - progress) ** 2;
  const fade = (1 - progress) ** 1.4;
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6 + .19;
    const radius = 15 + (32 + i % 4 * 9) * spread;
    const x = center.x + Math.cos(angle) * radius;
    const y = center.y + Math.sin(angle) * radius * .68;
    ctx.globalAlpha = fade * .8;
    diamond(ctx, x, y, (1.3 + i % 3 * .75) * fade, colors[i % colors.length]);
  }
}

export default function AgentLaunch({ launch }) {
  const surface = useRef(null);

  useLayoutEffect(() => {
    const canvas = surface.current;
    if (launch === null || performance.now() - launch > 250) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.hidden = false;
    const stage = canvas.parentElement;
    const style = getComputedStyle(stage);
    const accent = style.getPropertyValue('--accent').trim();
    const colors = ['#9572fb', '#269caf', '#269caf', '#9572fb', accent];
    const scroll = stage.querySelector('.conversation-scroll');
    const dock = stage.querySelector('.composer-dock');
    let frame;
    let chargeStart = null;
    let departure = null;
    let landedOn = null;

    function finish() {
      cancelAnimationFrame(frame);
      canvas.hidden = true;
      canvas.removeAttribute('data-in-flight');
    }

    function tick(now) {
      const bounds = canvas.getBoundingClientRect();
      const button = dock?.querySelector('.send-button')?.getBoundingClientRect();
      if (!bounds.width || !bounds.height || !button?.width) return finish();

      // The keyboard and browser chrome can resize the workspace while a trail is in flight.
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(bounds.width * ratio);
      const height = Math.round(bounds.height * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.setTransform(width / bounds.width, 0, 0, height / bounds.height, 0, 0);
      ctx.clearRect(0, 0, bounds.width, bounds.height);

      const source = {
        x: button.left + button.width / 2 - bounds.left,
        y: button.top + button.height / 2 - bounds.top,
      };
      const marker = landedOn || scroll?.querySelector('.is-waiting .thought-dots')
        || scroll?.querySelector('.assistant-message:last-of-type:has(.agent-answer-reveal) .avatar-mark');
      const rect = marker?.getBoundingClientRect();
      const viewport = scroll?.getBoundingClientRect();
      const centerY = rect && rect.top + rect.height / 2;
      const target = rect?.height && centerY >= viewport.top && centerY <= viewport.bottom
        ? { x: rect.left + rect.width / 2 - bounds.left, y: centerY - bounds.top }
        : null;

      chargeStart ??= now;
      const chargeTime = now - chargeStart;
      if (departure === null || now - departure < 210) {
        paintCharge(ctx, source, button.width, button.height, chargeTime / 480, accent);
      }
      if (departure === null) {
        // Charge on the button throughout the dock's move. The trails leave from its new position.
        const moving = dock?.getAnimations().some((animation) => animation.id === 'composer-slide');
        if (chargeTime < 150 || moving || (!target && chargeTime < 550)) {
          frame = requestAnimationFrame(tick);
          return;
        }
        departure = now;
      }
      const time = now - departure;
      if (time >= duration || !target) return finish();
      if (time >= flightTime - 75 && !landedOn) {
        landedOn = marker;
        canvas.removeAttribute('data-in-flight');
      }
      const arcScale = Math.min(1, bounds.width / 620);
      streaks.forEach((streak, index) => paintStreak(ctx, source, target, streak, time, colors[index], arcScale));
      paintHalo(ctx, target, (time - flightTime + 35) / 400, 54, accent, -.4);
      paintHalo(ctx, target, (time - flightTime - 25) / 380, 41, colors[2], .43);
      paintSparks(ctx, target, (time - flightTime + 15) / 365, colors);
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(tick);
    }

    canvas.dataset.inFlight = 'true';
    frame = requestAnimationFrame(tick);
    return finish;
  }, [launch]);

  return <canvas className="agent-launch" ref={surface} aria-hidden="true" hidden />;
}

export function AgentOrbit() {
  return (
    <svg className="agent-orbit" viewBox="0 0 148 116" fill="none" aria-hidden="true">
      <g transform="rotate(-25 74 58)">
        <ellipse cx="74" cy="58" rx="63" ry="24" stroke="currentColor" opacity=".5" />
        <g transform="translate(74 58) scale(1 .381)">
          <g className="agent-orbit-satellite">
            <g transform="translate(63 0) scale(1 2.625)">
              <path d="M 0 -6 L 4 0 L 0 6 L -4 0 Z" fill="currentColor" />
              <circle r="9" stroke="currentColor" opacity=".27" />
            </g>
          </g>
        </g>
      </g>
      <g transform="rotate(33 74 58)">
        <ellipse cx="74" cy="58" rx="57" ry="32" stroke="var(--magic-cyan)" strokeDasharray="2 5" opacity=".62" />
        <g transform="translate(74 58) scale(1 .561)">
          <g className="agent-orbit-satellite agent-orbit-satellite-slow">
            <path transform="translate(57 0) scale(1 1.78)" d="M 0 -4 L 3 0 L 0 4 L -3 0 Z" fill="var(--magic-cyan)" />
          </g>
        </g>
      </g>
    </svg>
  );
}
