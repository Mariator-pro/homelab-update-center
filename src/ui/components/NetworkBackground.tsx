import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { color, type Tone } from '../tone.ts';

type Node = { x: number; y: number; vx: number; vy: number; big: boolean };
type Packet = { a: Node; b: Node; p: number };
type RGB = [number, number, number];

const REACH = 190; // nodes closer than this are joined by a line
const LIGHT = 2; // light mode needs stronger lines and dots than dark to be seen at all

// The theme colour of a tone as RGB, so the canvas can draw it with any opacity. HeroUI gives its colours as oklch,
// a canvas reads every CSS colour, and one pixel on a scratch canvas turns it into RGB.
function rgbOf(cssVar: string): RGB {
  const probe = document.createElement('span');
  probe.style.color = `var(${cssVar})`;
  document.body.appendChild(probe);
  const css = getComputedStyle(probe).color;
  probe.remove();
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

// The overview's background: a network of slowly drifting nodes, with packets running along the lines in the colour of
// the most pressing status; faster while a check runs. Stands still when the computer asks for reduced motion.
export function NetworkBackground({ tone, busy }: { tone: Tone; busy: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef({ tone, busy });
  useEffect(() => {
    props.current = { tone, busy };
  }, [tone, busy]);

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    let nodes: Node[] = [];
    let packets: Packet[] = [];
    let colours = { key: '', tone: [0, 0, 0] as RGB, ink: [0, 0, 0] as RGB };

    const resize = () => {
      const d = devicePixelRatio;
      w = innerWidth;
      h = innerHeight;
      c.width = w * d;
      c.height = h * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
      nodes = Array.from({ length: Math.round((w * h) / 16000) }, (_, i) => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 14,
        vy: (Math.random() - 0.5) * 14,
        big: i % 9 === 0,
      }));
      packets = [];
    };

    const draw = (dt: number, t: number) => {
      const { tone, busy } = props.current;
      const dark = document.documentElement.classList.contains('dark');
      const key = `${tone}-${dark}`;
      if (colours.key !== key) {
        // HeroUI's own variables: Tailwind leaves out --color-success and the like when no class uses them
        const name = tone === 'none' ? '--muted' : `--${color[tone]}`;
        colours = { key, tone: rgbOf(name), ink: rgbOf('--foreground') };
      }
      const [r, g, b] = colours.tone;
      const ink = colours.ink.join(',');
      const k = dark ? 1 : LIGHT;
      const speed = busy ? 3 : 1;
      ctx.clearRect(0, 0, w, h);

      for (const n of nodes) {
        n.x += n.vx * dt * speed;
        n.y += n.vy * dt * speed;
        if (n.x < 0 || n.x > w) n.vx *= -1;
        if (n.y < 0 || n.y > h) n.vy *= -1;
      }

      const edges: [Node, Node][] = [];
      ctx.lineWidth = dark ? 1 : 1 + (k - 1) * 0.25;
      for (let i = 0; i < nodes.length; i++)
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const z = nodes[j];
          const dist = Math.hypot(a.x - z.x, a.y - z.y);
          if (dist >= REACH) continue;
          edges.push([a, z]);
          ctx.strokeStyle = `rgba(${ink},${Math.min(1, (1 - dist / REACH) * 0.12 * k)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(z.x, z.y);
          ctx.stroke();
        }

      if (edges.length && Math.random() < dt * 4 * speed) {
        const [a, z] = edges[Math.floor(Math.random() * edges.length)];
        packets.push({ a, b: z, p: 0 });
      }
      packets = packets.filter((pk) => (pk.p += dt * 0.6 * speed) < 1);
      const rad = 8 + (k - 1) * 2;
      for (const pk of packets) {
        const x = pk.a.x + (pk.b.x - pk.a.x) * pk.p;
        const y = pk.a.y + (pk.b.y - pk.a.y) * pk.p;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, rad);
        glow.addColorStop(0, `rgba(${r},${g},${b},1)`);
        glow.addColorStop(0.35, `rgba(${r},${g},${b},.55)`);
        glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, 2 * Math.PI);
        ctx.fill();
      }

      for (const n of nodes) {
        const pulse = n.big ? 2 + Math.sin(t * 2 + n.x) * 0.8 : 0;
        ctx.fillStyle = n.big ? `rgba(${r},${g},${b},${Math.min(1, 0.55 * (dark ? 1 : 0.8 + k * 0.2))})` : `rgba(${ink},${Math.min(0.8, 0.18 * k)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, (n.big ? 3.5 : 1.8) + pulse * 0.5, 0, 2 * Math.PI);
        ctx.fill();
      }
    };

    resize();
    const onResize = () => {
      resize();
      if (still) draw(0, 0);
    };
    addEventListener('resize', onResize);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      draw(Math.min(50, now - last) / 1000, now / 1000);
      last = now;
      raf = requestAnimationFrame(tick);
    };
    if (still) draw(0, 0);
    else raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', onResize);
    };
  }, []);

  // straight into <body>: inside <main> it would get the page's maximum width and its container
  return createPortal(<canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-screen w-screen" />, document.body);
}
