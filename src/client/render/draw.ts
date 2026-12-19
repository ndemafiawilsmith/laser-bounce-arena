import { MAX_HP } from '../../shared/constants';
import { Arena, BeamPoint, Cell } from '../../shared/types';
import { flagImage } from './flags';

/** Pixel placement of the grid: cell (x,y) top-left is at (ox + x*cell, oy + y*cell). */
export interface Layout {
  ox: number;
  oy: number;
  cell: number;
}

export const PALETTE = {
  bg: '#05060a',
  board: '#070a12',
  grid: 'rgba(80, 140, 200, 0.10)',
  gridStrong: 'rgba(80, 160, 230, 0.22)',
  wall: '#00E5FF',
  mirror: '#BFF4FF',
  pillarFill: '#121a29',
  pillarEdge: '#3d5f8f',
  text: '#EAF6FF',
  danger: '#FF3B5C',
};

export function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
  g.addColorStop(0, 'rgba(0, 60, 90, 0.20)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

export function drawArena(ctx: CanvasRenderingContext2D, arena: Arena, L: Layout, time: number) {
  const { ox, oy, cell } = L;
  const W = arena.w * cell;
  const H = arena.h * cell;

  ctx.fillStyle = PALETTE.board;
  ctx.fillRect(ox, oy, W, H);

  // checker tint for readability on small phone screens
  ctx.fillStyle = 'rgba(120, 180, 255, 0.025)';
  for (let y = 0; y < arena.h; y++)
    for (let x = (y % 2); x < arena.w; x += 2) ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);

  ctx.strokeStyle = PALETTE.grid;
  ctx.lineWidth = Math.max(1, cell * 0.02);
  ctx.beginPath();
  for (let x = 1; x < arena.w; x++) {
    ctx.moveTo(ox + x * cell, oy);
    ctx.lineTo(ox + x * cell, oy + H);
  }
  for (let y = 1; y < arena.h; y++) {
    ctx.moveTo(ox, oy + y * cell);
    ctx.lineTo(ox + W, oy + y * cell);
  }
  ctx.stroke();

  // cell-corner dots
  ctx.fillStyle = PALETTE.gridStrong;
  const d = Math.max(1, cell * 0.04);
  for (let y = 1; y < arena.h; y++)
    for (let x = 1; x < arena.w; x++) ctx.fillRect(ox + x * cell - d / 2, oy + y * cell - d / 2, d, d);

  for (let y = 0; y < arena.h; y++) {
    for (let x = 0; x < arena.w; x++) {
      const c = arena.cells[y * arena.w + x];
      if (c === Cell.Pillar) drawPillar(ctx, ox + x * cell, oy + y * cell, cell);
      else if (c === Cell.MirrorSlash || c === Cell.MirrorBack)
        drawMirror(ctx, ox + x * cell, oy + y * cell, cell, c === Cell.MirrorSlash, time);
    }
  }

  // reflective arena walls: bright neon frame
  const pulse = 0.75 + 0.25 * Math.sin(time / 900);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [wdt, a] of [
    [cell * 0.32, 0.06],
    [cell * 0.14, 0.18],
    [cell * 0.05, 0.9],
  ] as const) {
    ctx.strokeStyle = hexA(PALETTE.wall, a * pulse);
    ctx.lineWidth = wdt;
    ctx.strokeRect(ox, oy, W, H);
  }
  ctx.restore();
}

function drawPillar(ctx: CanvasRenderingContext2D, x: number, y: number, cell: number) {
  const i = cell * 0.08;
  const s = cell - i * 2;
  ctx.fillStyle = PALETTE.pillarFill;
  ctx.fillRect(x + i, y + i, s, s);
  ctx.strokeStyle = PALETTE.pillarEdge;
  ctx.lineWidth = Math.max(1, cell * 0.05);
  ctx.strokeRect(x + i, y + i, s, s);
  // bevel highlight
  ctx.strokeStyle = 'rgba(160, 200, 255, 0.25)';
  ctx.lineWidth = Math.max(1, cell * 0.03);
  ctx.beginPath();
  ctx.moveTo(x + i * 2, y + cell - i * 2);
  ctx.lineTo(x + i * 2, y + i * 2);
  ctx.lineTo(x + cell - i * 2, y + i * 2);
  ctx.stroke();
  // hatch
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + i, y + i, s, s);
  ctx.clip();
  ctx.strokeStyle = 'rgba(90, 130, 190, 0.18)';
  ctx.lineWidth = Math.max(1, cell * 0.025);
  ctx.beginPath();
  for (let k = -s; k < s * 2; k += cell * 0.18) {
    ctx.moveTo(x + i + k, y + i + s);
    ctx.lineTo(x + i + k + s, y + i);
  }
  ctx.stroke();
  ctx.restore();
}

function drawMirror(ctx: CanvasRenderingContext2D, x: number, y: number, cell: number, slash: boolean, time: number) {
  const m = cell * 0.14;
  const x0 = x + m;
  const x1 = x + cell - m;
  const y0 = slash ? y + cell - m : y + m;
  const y1 = slash ? y + m : y + cell - m;
  ctx.fillStyle = 'rgba(140, 220, 255, 0.05)';
  ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
  const shimmer = 0.8 + 0.2 * Math.sin(time / 500 + x * 0.05 + y * 0.03);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.globalCompositeOperation = 'lighter';
  for (const [w, a] of [
    [cell * 0.3, 0.08],
    [cell * 0.15, 0.25],
  ] as const) {
    ctx.strokeStyle = hexA('#7FDBFF', a * shimmer);
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = PALETTE.mirror;
  ctx.lineWidth = Math.max(2, cell * 0.075);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

/** Points of a beam up to time headT, with an interpolated head. */
export function beamPointsUntil(points: BeamPoint[], headT: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.t <= headT) {
      out.push(p);
      continue;
    }
    const prev = points[i - 1];
    if (prev) {
      const k = (headT - prev.t) / (p.t - prev.t);
      out.push({ x: prev.x + (p.x - prev.x) * k, y: prev.y + (p.y - prev.y) * k });
    }
    break;
  }
  return out;
}

export interface BeamStyle {
  color: string;
  overcharge: boolean;
  alpha: number;
  time: number;
  head: boolean;
  widthScale?: number;
}

export function drawBeam(
  ctx: CanvasRenderingContext2D,
  L: Layout,
  points: BeamPoint[],
  headT: number,
  style: BeamStyle,
) {
  const pts = beamPointsUntil(points, headT);
  if (pts.length < 2 || style.alpha <= 0) return;
  const { cell } = L;
  const ws = style.widthScale ?? 1;
  const toPx = (p: { x: number; y: number }) => [L.ox + p.x * cell, L.oy + p.y * cell] as const;

  const stroke = (color: string, width: number, jitter = 0) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const [x, y] = toPx(p);
      const jx = jitter ? (Math.random() - 0.5) * jitter : 0;
      const jy = jitter ? (Math.random() - 0.5) * jitter : 0;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x + jx, y + jy);
    });
    ctx.stroke();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  const a = style.alpha;
  if (style.overcharge) {
    const gold = '#FFD54A';
    stroke(hexA(style.color, 0.16 * a), cell * 0.75 * ws);
    stroke(hexA(gold, 0.35 * a), cell * 0.34 * ws);
    stroke(hexA(style.color, 0.7 * a), cell * 0.16 * ws, cell * 0.12);
    stroke(hexA('#FFFFFF', 0.95 * a), cell * 0.08 * ws);
  } else {
    stroke(hexA(style.color, 0.14 * a), cell * 0.44 * ws);
    stroke(hexA(style.color, 0.45 * a), cell * 0.18 * ws);
    stroke(hexA('#FFFFFF', 0.9 * a), cell * 0.06 * ws);
  }
  if (style.head) {
    const [hx, hy] = toPx(pts[pts.length - 1]);
    const r = cell * (style.overcharge ? 0.7 : 0.45) * ws;
    const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, r);
    g.addColorStop(0, hexA('#FFFFFF', 0.95 * a));
    g.addColorStop(0.3, hexA(style.overcharge ? '#FFD54A' : style.color, 0.7 * a));
    g.addColorStop(1, hexA(style.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(hx, hy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Dashed aim preview (planning phase). */
export function drawAimPreview(
  ctx: CanvasRenderingContext2D,
  L: Layout,
  points: BeamPoint[],
  color: string,
  overcharge: boolean,
  time: number,
) {
  if (points.length < 2) return;
  const { cell } = L;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([cell * 0.18, cell * 0.16]);
  ctx.lineDashOffset = -time / 30;
  const total = points[points.length - 1].t || 1;
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const fade = 1 - (p0.t / total) * 0.7;
    ctx.strokeStyle = hexA(overcharge ? '#FFD54A' : color, 0.75 * fade);
    ctx.lineWidth = cell * (overcharge ? 0.11 : 0.07);
    ctx.beginPath();
    ctx.moveTo(L.ox + p0.x * cell, L.oy + p0.y * cell);
    ctx.lineTo(L.ox + p1.x * cell, L.oy + p1.y * cell);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // bounce markers
  let n = 0;
  for (const p of points) {
    if (!p.bounce) continue;
    n++;
    const x = L.ox + p.x * cell;
    const y = L.oy + p.y * cell;
    ctx.fillStyle = hexA(color, 0.9);
    ctx.beginPath();
    ctx.arc(x, y, cell * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#05060a';
    ctx.font = `800 ${Math.round(cell * 0.18)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), x, y + 1);
  }
  ctx.restore();
}

export function drawFlagRect(ctx: CanvasRenderingContext2D, code: string, x: number, y: number, w: number, h: number) {
  const img = flagImage(code);
  if (img) ctx.drawImage(img, x, y, w, h);
  else {
    ctx.fillStyle = '#1c2840';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#9fb7d8';
    ctx.font = `800 ${Math.round(h * 0.45)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(code, x + w / 2, y + h / 2);
  }
}

export function drawFlagCircle(ctx: CanvasRenderingContext2D, code: string, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  // crop the 4:3 flag to its centre
  drawFlagRect(ctx, code, cx - r * 1.34, cy - r, r * 2.68, r * 2);
  ctx.restore();
}

export interface TokenStyle {
  color: string;
  country: string;
  hp: number;
  isYou: boolean;
  locked: boolean;
  connected: boolean;
  overchargeReady: boolean;
  alpha?: number;
  scale?: number;
  showHp?: boolean;
}

/** Glowing player token with country flag. (cx, cy) are cell-space centre coords. */
export function drawToken(
  ctx: CanvasRenderingContext2D,
  L: Layout,
  cx: number,
  cy: number,
  t: TokenStyle,
  time: number,
) {
  const { cell } = L;
  const x = L.ox + cx * cell;
  const y = L.oy + cy * cell;
  const s = t.scale ?? 1;
  const r = cell * 0.36 * s;
  ctx.save();
  ctx.globalAlpha = (t.alpha ?? 1) * (t.connected ? 1 : 0.5);

  // glow
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const pulse = 0.85 + 0.15 * Math.sin(time / 300);
  const g = ctx.createRadialGradient(x, y, r * 0.5, x, y, r * 2.4);
  g.addColorStop(0, hexA(t.color, 0.55 * pulse));
  g.addColorStop(1, hexA(t.color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#05060a';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  drawFlagCircle(ctx, t.country, x, y, r * 0.8);

  ctx.strokeStyle = t.color;
  ctx.lineWidth = r * 0.22;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.9, 0, Math.PI * 2);
  ctx.stroke();

  if (t.overchargeReady) {
    // small gold spark = Overcharge still available
    ctx.fillStyle = '#FFD54A';
    ctx.beginPath();
    const bx = x - r * 0.85;
    const by = y - r * 0.85;
    ctx.arc(bx, by, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#05060a';
    ctx.font = `900 ${Math.round(r * 0.28)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚡', bx, by + 0.5);
  }

  if (t.isYou) {
    ctx.save();
    ctx.strokeStyle = hexA('#FFFFFF', 0.85);
    ctx.lineWidth = Math.max(1.5, cell * 0.03);
    ctx.setLineDash([cell * 0.1, cell * 0.08]);
    ctx.lineDashOffset = time / 40;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (t.showHp !== false) {
    const pw = r * 0.62;
    const ph = r * 0.2;
    const gap = r * 0.12;
    const total = MAX_HP * pw + (MAX_HP - 1) * gap;
    for (let i = 0; i < MAX_HP; i++) {
      const px = x - total / 2 + i * (pw + gap);
      const py = y + r * 1.12;
      ctx.fillStyle = i < t.hp ? t.color : 'rgba(255,255,255,0.15)';
      ctx.fillRect(px, py, pw, ph);
    }
  }

  if (t.locked) {
    const bx = x + r * 0.85;
    const by = y - r * 0.85;
    ctx.fillStyle = '#39FF14';
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#05060a';
    ctx.lineWidth = r * 0.09;
    ctx.beginPath();
    ctx.moveTo(bx - r * 0.12, by);
    ctx.lineTo(bx - r * 0.02, by + r * 0.1);
    ctx.lineTo(bx + r * 0.14, by - r * 0.1);
    ctx.stroke();
  }
  ctx.restore();
}

/** Big outlined headline text drawn on canvas (captured by screen recordings). */
export function drawBanner(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  alpha = 1,
  scale = 1,
) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.font = `900 ${Math.round(size)}px "Arial Black", Impact, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.5;
  ctx.strokeStyle = '#05060a';
  ctx.lineWidth = size * 0.16;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.shadowBlur = 0;
  ctx.fillStyle = hexA('#FFFFFF', 0.85);
  ctx.globalAlpha = alpha * 0.5;
  ctx.fillText(text, 0, -size * 0.03);
  ctx.restore();
}
