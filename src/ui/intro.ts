// Start animation of the desktop app: a terminal updates four systems in front of a network like the one behind the
// overview; their lights and bars become the two servers of the logo. The logo flies to its place in the sidebar, while
// signs rain down and dissolve the dark ground over the page.
import { at, clamp, DARK, drawGlow, drawName, drawTile, easeInOut, easeOut, home, inGlyph, INTRO_MS, mix, random, UNIT, type Intro } from './introPlayer.ts';

type G = CanvasRenderingContext2D;

const GREEN = '79 227 168';
const ORANGE = '255 178 71';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

// Terminal and logo are laid out in units of their own, with the logo's middle at 0, 0: BIG is the logo's size while it
// is drawn, DRAWN when the drawing turns into the icon, ICON with the name below.
const BIG = 560;
const DRAWN = 330;
const ICON = 230;
const U = BIG * UNIT;

function drawLogo(g: G): void {
  g.strokeStyle = g.fillStyle = '#fff';
  g.lineWidth = 9;
  for (const y of [32, 68]) {
    g.beginPath();
    g.roundRect(17, y - 14, 66, 28, 8);
    g.moveTo(48, y);
    g.lineTo(70, y);
    g.stroke();
    g.beginPath();
    g.arc(31, y, 4.5, 0, 7);
    g.fill();
  }
}

// The network over the whole window, w and h in units: drifting nodes, near ones joined, packets on the way between them.
const REACH = 235;
function planNetwork(w: number, h: number): (g: G, t: number) => void {
  const rnd = random(23);
  const nodes = Array.from({ length: Math.round((w * h) / 16500) }, (_, i) => ({
    x: (rnd() - 0.5) * (w + 80),
    y: (rnd() - 0.5) * (h + 80),
    vx: (rnd() - 0.5) * 26,
    vy: (rnd() - 0.5) * 26,
    big: i % 7 === 0,
  }));
  const near = nodes.map((n) => nodes.filter((m) => m !== n && Math.hypot(m.x - n.x, m.y - n.y) < REACH * 0.85));
  // each packet goes over up to four nodes
  const packets = Array.from({ length: 34 }, (_, i) => {
    const way = [Math.floor(rnd() * nodes.length)];
    while (way.length < 4) {
      const on = near[way[way.length - 1]].map((m) => nodes.indexOf(m)).filter((m) => !way.includes(m));
      if (!on.length) break;
      way.push(on[Math.floor(rnd() * on.length)]);
    }
    return { way, start: 350 + i * 80 + rnd() * 120 };
  });
  // quieter behind the terminal and the logo
  const quiet = (x: number, y: number) => mix(0.3, 1, clamp((Math.hypot(x / 560, (y + 20) / 270) - 0.75) / 0.5));

  return (g, t) => {
    const at0 = nodes.map((n) => {
      const x = n.x + (n.vx * t) / 1000;
      const y = n.y + (n.vy * t) / 1000;
      const far = Math.hypot(x, y);
      return { x, y, big: n.big, there: easeOut(at(t, far * 0.5, far * 0.5 + 400)) * quiet(x, y) };
    });
    const levels = new Map<number, Path2D>();
    at0.forEach((a, i) => {
      for (const b of at0.slice(i + 1)) {
        const level = Math.round((1 - Math.hypot(a.x - b.x, a.y - b.y) / REACH) * a.there * b.there * 12);
        if (level <= 0) continue;
        let path = levels.get(level);
        if (!path) levels.set(level, (path = new Path2D()));
        path.moveTo(a.x, a.y);
        path.lineTo(b.x, b.y);
      }
    });
    g.lineWidth = 1.4;
    for (const [level, path] of levels) {
      g.strokeStyle = `rgb(${GREEN} / ${(level / 12) * 0.55})`;
      g.stroke(path);
    }
    for (const n of at0) {
      g.fillStyle = `rgb(${GREEN} / ${(n.big ? 0.75 : 0.45) * n.there})`;
      g.beginPath();
      g.arc(n.x, n.y, n.big ? 5 : 2.8, 0, 7);
      g.fill();
    }
    // updates on their way are orange, once all systems are up to date everything is green
    const rgb = t < 1480 ? ORANGE : GREEN;
    for (const { way, start } of packets) {
      const p = at(t, start, start + 330 * (way.length - 1)) * (way.length - 1);
      if (p === 0 || p >= way.length - 1) continue;
      const a = at0[way[Math.floor(p)]];
      const b = at0[way[Math.floor(p) + 1]];
      const x = mix(a.x, b.x, p % 1);
      const y = mix(a.y, b.y, p % 1);
      drawGlow(g, x, y, 24, rgb, 0.8 * quiet(x, y));
      g.fillStyle = `rgb(${rgb} / ${quiet(x, y)})`;
      g.beginPath();
      g.arc(x, y, 4.5, 0, 7);
      g.fill();
    }
  };
}

const COMMAND = 'update --all';
// name, number of updates, when its line comes and when it is done
const SYSTEMS = [
  ['Proxmox VE', 6, 520, 1180],
  ['Proxmox PBS', 2, 590, 1040],
  ['Docker 1', 3, 660, 1330],
  ['Docker 2', 5, 730, 1460],
] as const;
const LEFT = -380;
const TOP = -160;
const LINE = 72;

function drawTerminal(g: G, t: number): void {
  const alpha = g.globalAlpha;
  const text = alpha * (1 - at(t, 1500, 1660));
  const go = easeInOut(at(t, 1540, 1900)); // lights and bars on their way into the logo
  g.font = `500 30px ${MONO}`;
  g.textAlign = 'left';
  const char = g.measureText('m').width;

  const typed = Math.floor(COMMAND.length * at(t, 130, 430));
  g.globalAlpha = text * at(t, 0, 90);
  g.fillStyle = `rgb(${GREEN})`;
  g.fillText('$', LEFT, TOP);
  if (t < 520 && (t < 430 || (t / 70) % 2 < 1)) g.fillRect(LEFT + char * (2 + typed) + 4, TOP - 24, 15, 30);
  g.fillStyle = '#fff';
  g.fillText(COMMAND.slice(0, typed), LEFT + char * 2, TOP);
  g.globalAlpha = alpha;

  const shrink = mix(1, DRAWN / BIG, easeInOut(at(t, 1900, 2090)));
  g.scale(shrink, shrink);
  SYSTEMS.forEach(([name, count, from, end], i) => {
    const come = at(t, from, from + 90);
    if (come === 0) return;
    const y = TOP + LINE * (i + 1);
    const full = at(t, end, end + 80);
    const fill = easeInOut(at(t, from + 80, end));
    const middle = mix(y - 9, ((i < 2 ? 32 : 68) - 50) * U, go);

    const jump = 0.6 * full * (1 - at(t, end + 80, end + 300)) * (1 - go);
    const white = 100 * at(t, 1960, 2080);
    g.fillStyle = full > 0 ? `color-mix(in srgb, #fff ${white}%, rgb(${GREEN}))` : `rgb(${ORANGE} / ${Math.sin((t - from) / 36) > 0 ? 1 : 0.4})`;
    g.beginPath();
    g.arc(mix(LEFT + 9, -19 * U, go), middle, mix(9, 4.5 * U, go) * (1 + jump), 0, 7);
    g.fill();

    const x = mix(LEFT + 330, -6.5 * U, go);
    const width = mix(300, 31 * U, go);
    const high = mix(16, 9 * U, go);
    const bar = (long: number) => {
      g.beginPath();
      g.roundRect(x, middle - high / 2, long, high, high / 2);
      g.fill();
    };
    g.fillStyle = `rgb(255 255 255 / ${0.14 * (1 - go)})`;
    bar(width);
    if (fill > 0.03) {
      g.fillStyle = full > 0 ? `color-mix(in srgb, #fff ${100 * go}%, rgb(${GREEN}))` : `rgb(${ORANGE})`;
      bar(Math.max(high, width * fill));
    }

    g.globalAlpha = text * come;
    g.fillStyle = '#fff';
    g.fillText(name, LEFT + char * 2, y);
    g.fillStyle = full > 0 ? `rgb(${GREEN})` : 'rgb(255 255 255 / 0.6)';
    g.fillText(full > 0 ? '✓ up to date' : `${Math.min(count, Math.floor(fill * (count + 0.02)))}/${count}`, LEFT + 660, y);
    g.globalAlpha = alpha;
  });

  // the servers close around them: two halves each, from the middle of the left side to the middle of the right one
  const frame = easeInOut(at(t, 1680, 1990));
  if (frame === 0) return;
  inGlyph(g, 0, 0, BIG, () => {
    g.strokeStyle = '#fff';
    g.lineWidth = 9 * clamp(frame * 3);
    g.setLineDash([88, 88]);
    g.lineDashOffset = 88 * (1 - frame);
    for (const y of [32, 68]) {
      for (const side of [-14, 14]) {
        g.beginPath();
        g.moveTo(17, y);
        g.arcTo(17, y + side, 50, y + side, 8);
        g.arcTo(83, y + side, 83, y, 8);
        g.lineTo(83, y);
        g.stroke();
      }
    }
  });
}

// The rain: signs fall in columns, and a last drop in each column takes the dark ground away behind it, sign by sign.
const SIGNS = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン0123456789:=*+<>'];
const RAIN = 2700;
const TAIL = 13;
function planRain(w: number, h: number, scale: number): (g: G, t: number) => void {
  const rnd = random(77);
  // whole pixels, so no lines stay between the fields
  const wide = Math.max(12, Math.round(28 * scale));
  const high = Math.max(13, Math.round(30 * scale));
  const rows = Math.ceil(h / high);
  const columns = Array.from({ length: Math.ceil(w / wide) }, () => ({
    speed: 0.026 + rnd() * 0.022,
    wait: rnd() * 34,
    last: 3170 + rnd() * 190,
    long: 290 + rnd() * 130,
    fields: Array.from({ length: rows }, () => rnd()),
  }));
  return (g, t) => {
    if (t < RAIN) return;
    g.save();
    g.font = `600 ${high * 0.77}px ${MONO}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    columns.forEach((c, i) => {
      const drop = (t - RAIN) * c.speed - c.wait;
      c.fields.forEach((r, j) => {
        const x = i * wide;
        const y = j * high;
        const age = t - c.last - (j / rows) * c.long; // since the last drop was here
        let alpha: number;
        if (age < 0) {
          const behind = drop - j;
          if (behind < 0 || behind > TAIL) return;
          alpha = at(t, RAIN, RAIN + 200) * 0.75 * (1 - behind / TAIL);
          g.fillStyle = behind < 1 ? '#D6FFEC' : `rgb(${GREEN})`;
        } else {
          const gone = at(age, 30 + r * 60, 130 + r * 90);
          if (gone > 0) {
            const more = gone === 1 ? 1 : 0;
            g.globalCompositeOperation = 'destination-out';
            g.fillStyle = `rgb(0 0 0 / ${gone})`;
            g.fillRect(x, y, wide + more, high + more);
            g.globalCompositeOperation = 'source-over';
          }
          alpha = 1 - at(age, 70 + r * 50, 200);
          g.fillStyle = age < 28 ? '#EFFFF8' : gone < 0.5 ? `rgb(${GREEN})` : '#0E9C72';
        }
        if (alpha <= 0) return;
        g.globalAlpha = alpha;
        g.fillText(SIGNS[Math.floor(r * 997 + t / (70 + r * 120)) % SIGNS.length], x + wide / 2, y + high / 2);
        g.globalAlpha = 1;
      });
    });
    g.restore();
  };
}

export const intro: Intro = (g, w, h) => {
  const cx = w / 2;
  const cy = h * 0.455;
  const scale = Math.min(w / 1600, h / 1100);
  const drawNetwork = planNetwork(w / scale, h / scale);
  const drawRain = planRain(w, h, scale);

  return (t) => {
    const to = home();
    const fly = easeInOut(at(t, 2820, 3270));
    const x = mix(cx, to.x, fly);
    const y = mix(cy, to.y, fly);
    const solid = at(t, 2080, 2240);
    const done = at(t, 1880, 1990);

    g.fillStyle = DARK;
    g.fillRect(0, 0, w, h);
    g.save();
    g.translate(w / 2, h / 2);
    g.scale(scale, scale);
    g.globalAlpha = 1 - 0.4 * at(t, 2700, 3200);
    drawNetwork(g, t);
    g.restore();
    const light = 0.07 * at(t, 100, 600) + 0.18 * done + 0.2 * done * (1 - at(t, 1960, 2350));
    drawGlow(g, x, y, mix(560 * scale, 60, fly), GREEN, light * (1 - fly));
    if (solid < 1) {
      g.save();
      g.globalAlpha = 1 - solid;
      g.translate(cx, cy);
      g.scale(scale, scale);
      drawTerminal(g, t);
      g.restore();
    }
    drawRain(g, t);
    if (solid > 0) {
      const press = 1 + 0.25 * Math.sin(Math.PI * at(t, 3200, 3400));
      const size = mix(mix(DRAWN, ICON, easeInOut(at(t, 2240, 2520))) * scale, to.size, fly) * press;
      g.globalAlpha = solid * (1 - at(t, INTRO_MS - 100, INTRO_MS));
      drawTile(g, x, y, size, '#4FE3A8', '#0E9C72');
      inGlyph(g, x, y, size, () => drawLogo(g));
      g.globalAlpha = 1;
    }
    drawName(g, 'Update Center', cx, cy, scale, easeOut(at(t, 2180, 2440)), at(t, 2800, 2940));
  };
};
