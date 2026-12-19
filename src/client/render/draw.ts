import { MAX_HP } from '../../shared/constants';
import { Arena, BeamPoint, Cell } from '../../shared/types';
import { flagImage } from './flags';

/** Pixel placement of the grid: cell (x,y) top-left is at (ox + x*cell, oy + y*cell). */
export interface Layout {
  ox: number;
  oy: number;
  cell: number;
}

/**
 * Visual language: a physical game board on a dark table. The board is warm paper,
 * the rails and blockers are graphite, lasers are solid team-coloured lines. No glow
 * stacks and no additive blending: everything must read on a light surface.
 */
export const PALETTE = {
  table: '#101216',
  board: '#EEE9DF',
  boardAlt: '#E6E0D4',
  gridLine: 'rgba(60, 50, 30, 0.09)',
  rail: '#23272E',
  railEdge: '#4A505A',
  mirror: '#2A2F37',
  mirrorGlass: '#F4F7FA',
  pillarTop: '#4B515B',
  pillarSide: '#30353D',
  ink: '#15171B',
  text: '#F3F0E9',
  muted: '#9AA0A9',
  danger: '#FF4B3E',
  overcharge: '#FF8A1F',
  brand: '#FFD23F',
};

export const DISPLAY_FONT = '"Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
export const UI_FONT = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif';

export function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Mix a hex colour toward black (k<0) or white (k>0). */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k),
  );
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // flat, so the canvas edge never shows against the surrounding UI
  ctx.fillStyle = PALETTE.table;
  ctx.fillRect(0, 0, w, h);
}

export function drawArena(ctx: CanvasRenderingContext2D, arena: Arena, L: Layout, _time = 0) {
  const { ox, oy, cell } = L;
  const W = arena.w * cell;
  const H = arena.h * cell;
  const rail = cell * 0.24;

  // rail (the reflective walls) with a soft drop shadow onto the table
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = cell * 0.9;
  ctx.shadowOffsetY = cell * 0.25;
  ctx.fillStyle = PALETTE.rail;
  roundRect(ctx, ox - rail, oy - rail, W + rail * 2, H + rail * 2, rail * 1.4);
  ctx.fill();
  ctx.restore();
  // rail top highlight
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = Math.max(1, cell * 0.03);
  roundRect(ctx, ox - rail + 1, oy - rail + 1, W + rail * 2 - 2, H + rail * 2 - 2, rail * 1.4);
  ctx.stroke();

  // playing surface
  ctx.fillStyle = PALETTE.board;
  roundRect(ctx, ox, oy, W, H, cell * 0.12);
  ctx.fill();
  ctx.save();
  roundRect(ctx, ox, oy, W, H, cell * 0.12);
  ctx.clip();
  ctx.fillStyle = PALETTE.boardAlt;
  for (let y = 0; y < arena.h; y++)
    for (let x = y % 2; x < arena.w; x += 2) ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);

  ctx.strokeStyle = PALETTE.gridLine;
  ctx.lineWidth = Math.max(1, cell * 0.018);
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

  // inner bumper shadow so the rail reads as a raised edge
  const sh = cell * 0.22;
  const edges: [number, number, number, number, CanvasGradient][] = [];
  const mk = (x0: number, y0: number, x1: number, y1: number) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(30, 25, 15, 0.16)');
    g.addColorStop(1, 'rgba(30, 25, 15, 0)');
    return g;
  };
  edges.push([ox, oy, W, sh, mk(0, oy, 0, oy + sh)]);
  edges.push([ox, oy, sh, H, mk(ox, 0, ox + sh, 0)]);
  for (const [x, y, w, h, g] of edges) {
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }

  for (let y = 0; y < arena.h; y++) {
    for (let x = 0; x < arena.w; x++) {
      const c = arena.cells[y * arena.w + x];
      if (c === Cell.Pillar) drawPillar(ctx, ox + x * cell, oy + y * cell, cell);
      else if (c === Cell.MirrorSlash || c === Cell.MirrorBack)
        drawMirror(ctx, ox + x * cell, oy + y * cell, cell, c === Cell.MirrorSlash);
    }
  }
  ctx.restore();
}

function drawPillar(ctx: CanvasRenderingContext2D, x: number, y: number, cell: number) {
  const i = cell * 0.1;
  const s = cell - i * 2;
  const r = cell * 0.12;
  const depth = cell * 0.08;
  // contact shadow
  ctx.fillStyle = 'rgba(30, 25, 15, 0.18)';
  roundRect(ctx, x + i + depth * 0.4, y + i + depth * 1.6, s, s, r);
  ctx.fill();
  // side
  ctx.fillStyle = PALETTE.pillarSide;
  roundRect(ctx, x + i, y + i + depth, s, s - depth * 0.2, r);
  ctx.fill();
  // top
  ctx.fillStyle = PALETTE.pillarTop;
  roundRect(ctx, x + i, y + i, s, s - depth, r);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = Math.max(1, cell * 0.025);
  ctx.beginPath();
  ctx.moveTo(x + i + r, y + i + ctx.lineWidth);
  ctx.lineTo(x + i + s - r, y + i + ctx.lineWidth);
  ctx.stroke();
}

function drawMirror(ctx: CanvasRenderingContext2D, x: number, y: number, cell: number, slash: boolean) {
  const m = cell * 0.17;
  const x0 = x + m;
  const x1 = x + cell - m;
  const y0 = slash ? y + cell - m : y + m;
  const y1 = slash ? y + m : y + cell - m;
  ctx.save();
  ctx.lineCap = 'round';
  // shadow
  ctx.strokeStyle = 'rgba(30, 25, 15, 0.18)';
  ctx.lineWidth = cell * 0.15;
  ctx.beginPath();
  ctx.moveTo(x0 + cell * 0.03, y0 + cell * 0.07);
  ctx.lineTo(x1 + cell * 0.03, y1 + cell * 0.07);
  ctx.stroke();
  // frame
  ctx.strokeStyle = PALETTE.mirror;
  ctx.lineWidth = cell * 0.14;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  // glass face
  ctx.strokeStyle = PALETTE.mirrorGlass;
  ctx.lineWidth = Math.max(1.2, cell * 0.04);
  ctx.beginPath();
  const k = cell * 0.035;
  ctx.moveTo(x0 + k, y0 + (slash ? -k : k));
  ctx.lineTo(x1 - k, y1 + (slash ? k : -k));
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

  const stroke = (color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const [x, y] = toPx(p);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const a = style.alpha;
  if (style.overcharge) {
    stroke(hexA(PALETTE.overcharge, 0.22 * a), cell * 0.62 * ws);
    stroke(hexA(shade(PALETTE.overcharge, -0.25), a), cell * 0.28 * ws);
    stroke(hexA(style.color, a), cell * 0.16 * ws);
    stroke(hexA('#FFFFFF', 0.92 * a), cell * 0.05 * ws);
  } else {
    stroke(hexA(style.color, 0.16 * a), cell * 0.4 * ws);
    stroke(hexA(shade(style.color, -0.2), a), cell * 0.17 * ws);
    stroke(hexA(style.color, a), cell * 0.12 * ws);
    stroke(hexA('#FFFFFF', 0.85 * a), cell * 0.035 * ws);
  }
  if (style.head) {
    const [hx, hy] = toPx(pts[pts.length - 1]);
    const r = cell * (style.overcharge ? 0.2 : 0.15) * ws;
    ctx.fillStyle = hexA(style.overcharge ? PALETTE.overcharge : style.color, 0.28 * a);
    ctx.beginPath();
    ctx.arc(hx, hy, r * 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hexA('#FFFFFF', a);
    ctx.beginPath();
    ctx.arc(hx, hy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = hexA(style.overcharge ? PALETTE.overcharge : style.color, a);
    ctx.lineWidth = r * 0.45;
    ctx.stroke();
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
  const c = overcharge ? PALETTE.overcharge : color;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([cell * 0.2, cell * 0.17]);
  ctx.lineDashOffset = -time / 30;
  const total = points[points.length - 1].t || 1;
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const fade = 1 - (p0.t / total) * 0.6;
    ctx.strokeStyle = hexA(shade(c, -0.1), 0.9 * fade);
    ctx.lineWidth = cell * (overcharge ? 0.1 : 0.075);
    ctx.beginPath();
    ctx.moveTo(L.ox + p0.x * cell, L.oy + p0.y * cell);
    ctx.lineTo(L.ox + p1.x * cell, L.oy + p1.y * cell);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // numbered bounce markers
  let n = 0;
  for (const p of points) {
    if (!p.bounce) continue;
    n++;
    const x = L.ox + p.x * cell;
    const y = L.oy + p.y * cell;
    const r = cell * 0.16;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(x, y, r + cell * 0.03, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade(c, -0.1);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${Math.round(cell * 0.22)}px ${DISPLAY_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), x, y + cell * 0.01);
  }
  ctx.restore();
}

export function drawFlagRect(
  ctx: CanvasRenderingContext2D,
  code: string,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 0,
) {
  const img = flagImage(code);
  ctx.save();
  if (radius > 0) {
    roundRect(ctx, x, y, w, h, radius);
    ctx.clip();
  }
  if (img) ctx.drawImage(img, x, y, w, h);
  else {
    ctx.fillStyle = '#2A2F37';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#AEB4BD';
    ctx.font = `800 ${Math.round(h * 0.42)}px ${DISPLAY_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(code, x + w / 2, y + h / 2);
  }
  ctx.restore();
  if (radius > 0) {
    // hairline so white flags (Japan, Poland…) don't dissolve into light surfaces
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
    ctx.lineWidth = Math.max(1, h * 0.012);
    roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
    ctx.stroke();
  }
}

export function drawFlagCircle(ctx: CanvasRenderingContext2D, code: string, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  drawFlagRect(ctx, code, cx - r * 1.34, cy - r, r * 2.68, r * 2);
  ctx.restore();
}

/** Lightning-bolt glyph, drawn as a path so it renders identically everywhere. */
export function drawBolt(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx + s * 0.12, cy - s * 0.5);
  ctx.lineTo(cx - s * 0.32, cy + s * 0.08);
  ctx.lineTo(cx - s * 0.02, cy + s * 0.08);
  ctx.lineTo(cx - s * 0.12, cy + s * 0.5);
  ctx.lineTo(cx + s * 0.32, cy - s * 0.1);
  ctx.lineTo(cx + s * 0.02, cy - s * 0.1);
  ctx.closePath();
  ctx.fill();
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

/** Player puck: white disc, team-colour ring, country flag. (cx, cy) are cell-space coords. */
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
  const r = cell * 0.38 * s;
  ctx.save();
  ctx.globalAlpha = (t.alpha ?? 1) * (t.connected ? 1 : 0.5);

  // contact shadow
  ctx.fillStyle = 'rgba(20, 15, 5, 0.28)';
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.22, r * 1.0, r * 0.92, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = t.color;
  ctx.lineWidth = r * 0.2;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.88, 0, Math.PI * 2);
  ctx.stroke();
  drawFlagCircle(ctx, t.country, x, y, r * 0.66);
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = Math.max(1, r * 0.04);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.66, 0, Math.PI * 2);
  ctx.stroke();

  if (t.isYou) {
    // bobbing pointer above your own puck
    const bob = Math.sin(time / 260) * r * 0.08;
    const ty = y - r * 1.28 + bob;
    const tw = r * 0.34;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(x - tw - r * 0.08, ty - tw * 0.95 - r * 0.06);
    ctx.lineTo(x + tw + r * 0.08, ty - tw * 0.95 - r * 0.06);
    ctx.lineTo(x, ty + r * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = t.color;
    ctx.beginPath();
    ctx.moveTo(x - tw, ty - tw * 0.9);
    ctx.lineTo(x + tw, ty - tw * 0.9);
    ctx.lineTo(x, ty);
    ctx.closePath();
    ctx.fill();
  }

  if (t.showHp !== false) {
    const pw = r * 0.44;
    const ph = r * 0.17;
    const gap = r * 0.1;
    const inner = MAX_HP * pw + (MAX_HP - 1) * gap;
    const padX = r * 0.13;
    const bx = x - inner / 2 - padX;
    const by = y + r * 1.04;
    ctx.fillStyle = PALETTE.ink;
    roundRect(ctx, bx, by, inner + padX * 2, ph + padX * 1.4, (ph + padX * 1.4) / 2);
    ctx.fill();
    for (let i = 0; i < MAX_HP; i++) {
      ctx.fillStyle = i < t.hp ? t.color : '#3D424B';
      roundRect(ctx, bx + padX + i * (pw + gap), by + padX * 0.7, pw, ph, ph / 2);
      ctx.fill();
    }
  }

  if (t.overchargeReady) {
    const bx = x - r * 0.82;
    const by = y - r * 0.82;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.overcharge;
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    drawBolt(ctx, bx, by, r * 0.3, '#FFFFFF');
  }

  if (t.locked) {
    const bx = x + r * 0.82;
    const by = y - r * 0.82;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.arc(bx, by, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = r * 0.07;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(bx - r * 0.1, by);
    ctx.lineTo(bx - r * 0.02, by + r * 0.08);
    ctx.lineTo(bx + r * 0.11, by - r * 0.08);
    ctx.stroke();
  }
  ctx.restore();
}

export interface PlateOpts {
  textColor?: string;
  /** Smaller caption line under the main text. */
  sub?: string;
  italic?: boolean;
}

/**
 * Broadcast-style caption plate: a slanted solid bar with condensed uppercase type.
 * Used for turn calls, hits, knockouts and the winner banner (also captured by screen
 * recordings, so it has to read at a glance on a phone).
 */
export function drawPlate(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  alpha = 1,
  scale = 1,
  opts: PlateOpts = {},
) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const style = opts.italic === false ? '' : 'italic ';
  ctx.font = `${style}800 ${Math.round(size)}px ${DISPLAY_FONT}`;
  const tw = ctx.measureText(text).width;
  let subW = 0;
  const subSize = size * 0.34;
  if (opts.sub) {
    ctx.font = `700 ${Math.round(subSize)}px ${UI_FONT}`;
    subW = ctx.measureText(opts.sub).width;
  }
  const padX = size * 0.45;
  const h = size * 1.05 + (opts.sub ? subSize * 1.5 : 0);
  const w = Math.max(tw, subW) + padX * 2;
  const slant = h * 0.22;
  const top = -h / 2;
  const plate = (dx: number, dy: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + slant + dx, top + dy);
    ctx.lineTo(w / 2 + slant + dx, top + dy);
    ctx.lineTo(w / 2 - slant + dx, top + h + dy);
    ctx.lineTo(-w / 2 - slant + dx, top + h + dy);
    ctx.closePath();
    ctx.fill();
  };
  plate(size * 0.08, size * 0.1, 'rgba(0, 0, 0, 0.35)');
  plate(0, 0, color);
  ctx.fillStyle = opts.textColor ?? '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${style}800 ${Math.round(size)}px ${DISPLAY_FONT}`;
  const ty = opts.sub ? top + size * 0.62 : size * 0.04;
  ctx.fillText(text, 0, ty);
  if (opts.sub) {
    ctx.globalAlpha = alpha * 0.8;
    ctx.font = `700 ${Math.round(subSize)}px ${UI_FONT}`;
    ctx.fillText(opts.sub, 0, top + h - subSize * 0.95);
  }
  ctx.restore();
}

/** Pick a readable text colour (ink or white) for a solid background. */
export function textOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.38 ? PALETTE.ink : '#FFFFFF';
}
