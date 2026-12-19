import { Arena, MatchSummary, TurnResolution } from '../../shared/types';
import { countryName } from '../../shared/countries';
import { drawAimPreview, drawArena, drawBackdrop, drawBeam, drawFlagRect, drawToken, hexA, Layout, PALETTE } from '../render/draw';
import { preloadFlags } from '../render/flags';
import { buildHeadline, HeadlinePart } from './headline';

export type CardFormat = 'portrait' | 'story';

export interface CardInput {
  summary: MatchSummary;
  history: TurnResolution[];
  arena: Arena;
  format: CardFormat;
  url: string;
}

const FONT = '"Arial Black", "Helvetica Neue", Impact, system-ui, sans-serif';

/** Word-wrap coloured headline parts, returning lines of coloured runs. */
function wrapParts(ctx: CanvasRenderingContext2D, parts: HeadlinePart[], maxW: number) {
  const words: { text: string; color: string | null }[] = [];
  for (const p of parts) {
    const chunks = p.text.split(/(\s+)/).filter(Boolean);
    for (const c of chunks) words.push({ text: c, color: p.color });
  }
  const lines: { text: string; color: string | null }[][] = [[]];
  let w = 0;
  for (const word of words) {
    const ww = ctx.measureText(word.text).width;
    const isSpace = /^\s+$/.test(word.text);
    if (!isSpace && w + ww > maxW && lines[lines.length - 1].length) {
      lines.push([]);
      w = 0;
    }
    if (isSpace && w === 0) continue;
    lines[lines.length - 1].push(word);
    w += ww;
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Render a crisp 1080px-wide shareable victory card: headline, flags, and a still of the
 * winning shot traced across the arena.
 */
export async function renderVictoryCard(input: CardInput): Promise<HTMLCanvasElement> {
  const { summary, history, arena, format } = input;
  await preloadFlags(summary.players.map((p) => p.country));
  const W = 1080;
  const H = format === 'story' ? 1920 : 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const hl = buildHeadline(summary, history);
  const accent = hl.winner?.color ?? '#FFFFFF';
  const story = format === 'story';

  // ---- background
  drawBackdrop(ctx, W, H);
  ctx.save();
  ctx.strokeStyle = 'rgba(80, 150, 220, 0.06)';
  ctx.lineWidth = 2;
  for (let x = -H; x < W; x += 54) {
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + H, 0);
    ctx.stroke();
  }
  ctx.restore();
  const topGlow = ctx.createLinearGradient(0, 0, 0, 260);
  topGlow.addColorStop(0, hexA(accent, 0.35));
  topGlow.addColorStop(1, hexA(accent, 0));
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, W, 260);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, W, 10);

  let y = story ? 120 : 70;

  // ---- wordmark
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `900 30px ${FONT}`;
  ctx.fillStyle = PALETTE.wall;
  ctx.shadowColor = PALETTE.wall;
  ctx.shadowBlur = 18;
  ctx.fillText('L A S E R   B O U N C E   A R E N A', W / 2, y);
  ctx.shadowBlur = 0;
  y += story ? 90 : 60;

  // ---- headline
  const hSize = hl.text.length > 60 ? 62 : hl.text.length > 44 ? 72 : 84;
  ctx.font = `900 ${hSize}px ${FONT}`;
  const lines = wrapParts(ctx, hl.parts, W - 120);
  for (const line of lines) {
    const lw = line.reduce((s, r) => s + ctx.measureText(r.text).width, 0);
    let x = (W - lw) / 2;
    y += hSize * 1.08;
    ctx.textAlign = 'left';
    for (const run of line) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = hSize * 0.12;
      ctx.strokeText(run.text, x, y);
      if (run.color) {
        ctx.shadowColor = run.color;
        ctx.shadowBlur = 22;
      }
      ctx.fillStyle = run.color ?? '#FFFFFF';
      ctx.fillText(run.text, x, y);
      ctx.shadowBlur = 0;
      x += ctx.measureText(run.text).width;
    }
  }
  y += story ? 70 : 40;

  // ---- flags row
  const flagW = story ? 300 : 250;
  const flagH = flagW * 0.75;
  const losers = hl.losers;
  const smallW = losers.length > 1 ? flagW * 0.6 : flagW * 0.8;
  const smallH = smallW * 0.75;
  const rowH = Math.max(flagH, losers.length > 1 ? smallH * 2 + 20 : smallH);
  const rowMid = y + rowH / 2;
  if (hl.winner) {
    const fx = W / 2 - 60 - flagW;
    ctx.save();
    ctx.shadowColor = accent;
    ctx.shadowBlur = 40;
    ctx.fillStyle = accent;
    ctx.fillRect(fx - 8, rowMid - flagH / 2 - 8, flagW + 16, flagH + 16);
    ctx.restore();
    drawFlagRect(ctx, hl.winner.country, fx, rowMid - flagH / 2, flagW, flagH);
    // winner ribbon
    ctx.fillStyle = accent;
    roundRect(ctx, fx + flagW / 2 - 90, rowMid - flagH / 2 - 30, 180, 44, 22);
    ctx.fill();
    ctx.fillStyle = '#05060a';
    ctx.font = `900 24px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('WINNER', fx + flagW / 2, rowMid - flagH / 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 30px ${FONT}`;
    ctx.fillText(hl.winner.name.toUpperCase(), fx + flagW / 2, rowMid + flagH / 2 + 48);
  }
  ctx.save();
  ctx.font = `900 64px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PALETTE.danger;
  ctx.shadowColor = PALETTE.danger;
  ctx.shadowBlur = 30;
  ctx.fillText(hl.winner ? 'KO' : 'VS', W / 2, rowMid);
  ctx.restore();

  const lx = W / 2 + 60;
  losers.forEach((l, i) => {
    const multi = losers.length > 1;
    const col = multi ? i % 2 : 0;
    const row = multi ? Math.floor(i / 2) : 0;
    const rows = multi ? Math.ceil(losers.length / 2) : 1;
    const w = multi ? smallW * (losers.length > 2 ? 0.85 : 1) : smallW;
    const h = w * 0.75;
    const x = lx + col * (w + 16);
    const yy = rowMid - (rows * h + (rows - 1) * 20) / 2 + row * (h + 20);
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = l.color;
    ctx.fillRect(x - 5, yy - 5, w + 10, h + 10);
    drawFlagRect(ctx, l.country, x, yy, w, h);
    ctx.restore();
    // red slash
    ctx.save();
    ctx.strokeStyle = PALETTE.danger;
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.shadowColor = PALETTE.danger;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(x + 10, yy + h - 10);
    ctx.lineTo(x + w - 10, yy + 10);
    ctx.stroke();
    ctx.restore();
    if (!multi) {
      ctx.fillStyle = hexA('#FFFFFF', 0.75);
      ctx.font = `800 26px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(`${l.name.toUpperCase()}`, x + w / 2, yy + h + 44);
    }
  });
  if (hl.vsCpu) {
    ctx.fillStyle = hexA('#FFFFFF', 0.45);
    ctx.font = `700 20px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText('vs CPU', lx, rowMid + rowH / 2 + (losers.length > 1 ? 30 : 78));
  }
  y += rowH + (story ? 120 : 80);

  // ---- arena still of the winning shot
  const footerH = story ? 260 : 190;
  const chipsH = 70;
  const avail = H - y - footerH - chipsH - 30;
  const size = Math.min(W - 140, avail);
  const cell = size / arena.w;
  const L: Layout = { ox: (W - size) / 2, oy: y, cell };
  ctx.save();
  ctx.shadowColor = hexA(accent, 0.6);
  ctx.shadowBlur = 60;
  ctx.fillStyle = PALETTE.board;
  ctx.fillRect(L.ox, L.oy, size, size);
  ctx.restore();
  drawArena(ctx, arena, L, 0);

  const res = summary.winningTurn != null ? history.find((r) => r.turn === summary.winningTurn) : undefined;
  const byId = new Map(summary.players.map((p) => [p.id, p]));
  if (res) {
    res.beams.forEach((b, i) => {
      if (i === summary.winningBeam) return;
      drawBeam(ctx, L, b.points, b.endTick, { color: byId.get(b.shooterId)?.color ?? '#fff', overcharge: b.overcharge, alpha: 0.28, time: 0, head: false });
    });
    const shot = hl.shot;
    for (const mv of res.moves) {
      const p = byId.get(mv.id);
      if (!p) continue;
      const knocked = res.hits.some((h) => h.ko && h.targetId === mv.id) && mv.id !== summary.winnerId;
      drawToken(ctx, L, mv.to.x + 0.5, mv.to.y + 0.5, {
        color: p.color,
        country: p.country,
        hp: res.hp[p.id] ?? 0,
        isYou: false,
        locked: false,
        connected: true,
        overchargeReady: false,
        alpha: knocked ? 0.8 : 1,
      }, 0);
    }
    if (shot) {
      const color = byId.get(shot.shooterId)?.color ?? accent;
      drawBeam(ctx, L, shot.points, shot.endTick, { color, overcharge: shot.overcharge, alpha: 1, time: 0, head: false, widthScale: 1.35 });
      drawAimPreview(ctx, L, shot.points.map((p) => ({ ...p })), color, shot.overcharge, 0);
      // impact starburst
      const end = shot.points[shot.points.length - 1];
      const ex = L.ox + end.x * cell;
      const ey = L.oy + end.y * cell;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, cell * 1.6);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.25, hexA(PALETTE.danger, 0.8));
      g.addColorStop(1, hexA(PALETTE.danger, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ex, ey, cell * 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 3;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const r0 = cell * 0.5;
        const r1 = cell * (k % 2 ? 1.0 : 1.4);
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(a) * r0, ey + Math.sin(a) * r0);
        ctx.lineTo(ex + Math.cos(a) * r1, ey + Math.sin(a) * r1);
        ctx.stroke();
      }
      ctx.restore();
    }
  } else {
    for (const p of summary.players) {
      if (!p.alive && p.id !== summary.winnerId) continue;
      drawToken(ctx, L, p.pos.x + 0.5, p.pos.y + 0.5, {
        color: p.color, country: p.country, hp: p.hp, isYou: false, locked: false, connected: true, overchargeReady: false,
      }, 0);
    }
  }
  y += size + 40;

  // ---- stat chips
  ctx.font = `900 26px ${FONT}`;
  const pad = 22;
  const widths = hl.chips.map((c) => ctx.measureText(c).width + pad * 2);
  const total = widths.reduce((a, b) => a + b, 0) + (hl.chips.length - 1) * 14;
  let cx = (W - total) / 2;
  hl.chips.forEach((c, i) => {
    const gold = c.includes('OVERCHARGE');
    const hot = gold || c.includes('BANK') || c.includes('PHOTO') || c.includes('SELF');
    ctx.fillStyle = gold ? '#FFD54A' : hot ? accent : 'rgba(255,255,255,0.08)';
    roundRect(ctx, cx, y, widths[i], 54, 27);
    ctx.fill();
    ctx.fillStyle = hot ? '#05060a' : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(c, cx + widths[i] / 2, y + 28);
    cx += widths[i] + 14;
  });
  ctx.textBaseline = 'alphabetic';

  // ---- footer CTA
  const fy = H - footerH + (story ? 90 : 70);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 40px ${FONT}`;
  const rival = hl.winner ? countryName(hl.winner.country) : 'the world';
  ctx.fillText(`Can you knock out ${rival}?`, W / 2, fy);
  ctx.fillStyle = PALETTE.wall;
  ctx.font = `800 32px ${FONT}`;
  ctx.fillText(`Play free → ${input.url}`, W / 2, fy + 56);
  ctx.fillStyle = hexA('#FFFFFF', 0.4);
  ctx.font = `700 24px system-ui, sans-serif`;
  ctx.fillText('#LaserBounceArena', W / 2, fy + 100);

  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
  );
}
