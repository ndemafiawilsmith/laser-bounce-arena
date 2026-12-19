import { Arena, MatchSummary, TurnResolution } from '../../shared/types';
import { countryName, headlineName } from '../../shared/countries';
import {
  DISPLAY_FONT,
  drawArena,
  drawBeam,
  drawFlagRect,
  drawToken,
  hexA,
  Layout,
  PALETTE,
  roundRect,
  textOn,
  UI_FONT,
} from '../render/draw';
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

const W = 1080;
const MARGIN = 72;

/** The app's logo mark: a beam entering from the left and banking off a mirror. */
export function drawLogoMark(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  const k = s / 32;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = PALETTE.brand;
  roundRect(ctx, 0, 0, 32, 32, 8);
  ctx.fill();
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(7, 20);
  ctx.lineTo(21.5, 20);
  ctx.lineTo(21.5, 7);
  ctx.stroke();
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.moveTo(18, 25.5);
  ctx.lineTo(27, 16.5);
  ctx.stroke();
  ctx.fillStyle = PALETTE.ink;
  ctx.beginPath();
  ctx.arc(7, 20, 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Word-wrap coloured headline parts, returning lines of coloured runs. */
function wrapParts(ctx: CanvasRenderingContext2D, parts: HeadlinePart[], maxW: number) {
  const words: { text: string; color: string | null }[] = [];
  for (const p of parts) {
    for (const c of p.text.split(/(\s+)/).filter(Boolean)) words.push({ text: c, color: p.color });
  }
  const lines: { text: string; color: string | null }[][] = [[]];
  let w = 0;
  for (const word of words) {
    const ww = ctx.measureText(word.text).width;
    const isSpace = /^\s+$/.test(word.text);
    if (!isSpace && w + ww > maxW && lines[lines.length - 1].length) {
      const prev = lines[lines.length - 1];
      if (/^\s+$/.test(prev[prev.length - 1]?.text ?? '')) prev.pop();
      lines.push([]);
      w = 0;
    }
    if (isSpace && w === 0) continue;
    lines[lines.length - 1].push(word);
    w += ww;
  }
  return lines;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, font: (px: number) => string, start: number, maxW: number) {
  let px = start;
  ctx.font = font(px);
  while (ctx.measureText(text).width > maxW && px > 12) {
    px -= 2;
    ctx.font = font(px);
  }
  return px;
}

/**
 * Render a crisp 1080px-wide shareable victory card: headline, scoreboard, and a still
 * of the winning shot traced across the board.
 */
export async function renderVictoryCard(input: CardInput): Promise<HTMLCanvasElement> {
  const { summary, history, arena, format } = input;
  await preloadFlags(summary.players.map((p) => p.country));
  try {
    await Promise.all([
      document.fonts.load(`800 80px ${DISPLAY_FONT}`),
      document.fonts.load(`italic 800 80px ${DISPLAY_FONT}`),
      document.fonts.load(`700 24px ${UI_FONT}`),
      document.fonts.load(`600 24px ${UI_FONT}`),
    ]);
  } catch {
    /* fall back to system fonts */
  }
  const story = format === 'story';
  const H = story ? 1920 : 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const hl = buildHeadline(summary, history);
  const accent = hl.winner?.color ?? PALETTE.brand;

  // ---- background
  ctx.fillStyle = PALETTE.table;
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, hexA(accent, 0.14));
  g.addColorStop(0.4, hexA(accent, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, W, 12);

  let y = story ? 110 : 58;

  // ---- header
  drawLogoMark(ctx, MARGIN, y, 48);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = PALETTE.text;
  ctx.font = `800 34px ${DISPLAY_FONT}`;
  ctx.fillText('LASER BOUNCE ARENA', MARGIN + 64, y + 26);
  ctx.textAlign = 'right';
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `700 22px ${UI_FONT}`;
  ctx.fillText(summary.ranked ? 'RANKED MATCH' : 'MATCH RESULT', W - MARGIN, y + 26);
  y += story ? 128 : 92;

  // ---- headline (uppercase, editorial, left aligned)
  const parts = hl.parts.map((p) => ({ ...p, text: p.text.toUpperCase() }));
  const maxW = W - MARGIN * 2;
  // Prefer two big lines; only fall back to a third (or fourth on stories) when the
  // headline is long, because every extra line is board height taken from the shot.
  const layout = (maxLines: number, from: number, to: number) => {
    for (let px = from; px >= to; px -= 4) {
      ctx.font = `800 ${px}px ${DISPLAY_FONT}`;
      const l = wrapParts(ctx, parts, maxW);
      if (l.length <= maxLines) return { px, l };
    }
    return null;
  };
  const best = (story ? layout(3, 116, 92) : layout(2, 96, 80)) ?? layout(story ? 4 : 3, story ? 104 : 88, 56)!;
  const hSize = best.px;
  const lines = best.l;
  ctx.font = `800 ${hSize}px ${DISPLAY_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const line of lines) {
    y += hSize * 0.94;
    let x = MARGIN;
    for (const run of line) {
      ctx.fillStyle = run.color ?? PALETTE.text;
      ctx.fillText(run.text, x, y);
      x += ctx.measureText(run.text).width;
    }
  }
  y += story ? 80 : 36;

  // ---- result table: one row per player, winner first
  const ordered = hl.winner ? [hl.winner, ...hl.losers] : summary.players;
  const koBy = new Map<string, string>();
  for (const r of history) for (const h of r.hits) if (h.ko && !koBy.has(h.targetId)) koBy.set(h.targetId, h.shooterId);
  const rowH = ordered.length > 2 ? (story ? 82 : 62) : story ? 96 : 76;
  const padY = story ? 22 : 16;
  const tableH = ordered.length * rowH + padY * 2;
  ctx.fillStyle = '#1B1E24';
  roundRect(ctx, MARGIN, y, maxW, tableH, 24);
  ctx.fill();
  ordered.forEach((p, i) => {
    const ry = y + padY + i * rowH;
    const cy = ry + rowH / 2;
    const isWinner = p.id === summary.winnerId;
    const out = !!hl.winner && !isWinner;
    if (i > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(MARGIN + 28, ry, maxW - 56, 2);
    }
    // team colour tab
    ctx.fillStyle = p.color;
    roundRect(ctx, MARGIN, cy - rowH * 0.28, 6, rowH * 0.56, 3);
    ctx.fill();
    const fh = rowH * 0.62;
    const fw = fh * (4 / 3);
    ctx.save();
    if (out) {
      ctx.globalAlpha = 0.6;
      if ('filter' in ctx) ctx.filter = 'grayscale(1)';
    }
    drawFlagRect(ctx, p.country, MARGIN + 28, cy - fh / 2, fw, fh, fh * 0.1);
    ctx.restore();

    // status on the right
    let status = '';
    if (!hl.winner) status = 'DRAW';
    else if (isWinner) status = 'WINNER';
    else {
      const by = koBy.get(p.id);
      status = by == null ? 'OUT' : by === p.id ? 'SELF K.O.' : 'K.O.';
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(rowH * 0.3)}px ${DISPLAY_FONT}`;
    const sw = ctx.measureText(status).width + rowH * 0.42;
    const sh = rowH * 0.46;
    const sx = MARGIN + maxW - 28 - sw;
    const pill = isWinner ? PALETTE.brand : status === 'SELF K.O.' || status === 'K.O.' ? '#3A2326' : '#2A2F37';
    ctx.fillStyle = pill;
    roundRect(ctx, sx, cy - sh / 2, sw, sh, 8);
    ctx.fill();
    ctx.fillStyle = isWinner ? PALETTE.ink : status.includes('K.O.') ? '#FF8E86' : PALETTE.muted;
    ctx.fillText(status, sx + sw / 2, cy + 1);

    // country + player name
    const tx = MARGIN + 28 + fw + 22;
    const tw = sx - tx - 20;
    const cn = countryName(p.country).toUpperCase();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = out ? '#B9BEC6' : PALETTE.text;
    const cpx = fitText(ctx, cn, (px) => `800 ${px}px ${DISPLAY_FONT}`, Math.round(rowH * 0.5), tw * 0.7);
    const base = cy + cpx * 0.36;
    ctx.fillText(cn, tx, base);
    const cw = ctx.measureText(cn).width;
    ctx.fillStyle = PALETTE.muted;
    const name = p.name;
    fitText(ctx, name, (px) => `600 ${px}px ${UI_FONT}`, Math.round(rowH * 0.27), Math.max(40, tw - cw - 16));
    if (cw + 16 + 40 < tw) ctx.fillText(name, tx + cw + 16, base);
  });
  y += tableH + (story ? 70 : 34);

  // ---- board still of the winning shot
  const footerH = story ? 250 : 170;
  const chipH = 50;
  const avail = H - y - footerH - chipH - (story ? 64 : 34);
  const cellGuess = avail / (arena.w + 0.6);
  const size = Math.min(maxW - 40, cellGuess * arena.w);
  const cell = size / arena.w;
  const L: Layout = { ox: (W - size) / 2, oy: y + cell * 0.3, cell };
  drawArena(ctx, arena, L, 0);

  const res = summary.winningTurn != null ? history.find((r) => r.turn === summary.winningTurn) : undefined;
  const byId = new Map(summary.players.map((p) => [p.id, p]));
  if (res) {
    res.beams.forEach((b, i) => {
      if (i === summary.winningBeam) return;
      drawBeam(ctx, L, b.points, b.endTick, {
        color: byId.get(b.shooterId)?.color ?? '#888',
        overcharge: b.overcharge,
        alpha: 0.3,
        time: 0,
        head: false,
      });
    });
    const shot = hl.shot;
    if (shot) {
      const color = byId.get(shot.shooterId)?.color ?? accent;
      drawBeam(ctx, L, shot.points, shot.endTick, { color, overcharge: shot.overcharge, alpha: 1, time: 0, head: false, widthScale: 1.25 });
    }
    for (const mv of res.moves) {
      const p = byId.get(mv.id);
      if (!p) continue;
      const knocked = res.hits.some((h) => h.ko && h.targetId === mv.id) && mv.id !== summary.winnerId;
      drawToken(
        ctx,
        L,
        mv.to.x + 0.5,
        mv.to.y + 0.5,
        {
          color: p.color,
          country: p.country,
          hp: res.hp[p.id] ?? 0,
          isYou: false,
          locked: false,
          connected: true,
          overchargeReady: false,
          alpha: knocked ? 0.85 : 1,
        },
        0,
      );
    }
    if (shot && shot.end === 'hit') {
      const end = shot.points[shot.points.length - 1];
      const ex = L.ox + end.x * cell;
      const ey = L.oy + end.y * cell;
      ctx.save();
      ctx.strokeStyle = PALETTE.danger;
      ctx.lineCap = 'round';
      ctx.lineWidth = cell * 0.09;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        const r0 = cell * 0.58;
        const r1 = cell * (k % 2 ? 0.8 : 0.96);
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
  y = L.oy + size + cell * 0.3 + (story ? 60 : 28);

  // ---- stat chips
  ctx.font = `800 26px ${DISPLAY_FONT}`;
  const pad = 22;
  const widths = hl.chips.map((c) => ctx.measureText(c).width + pad * 2);
  const total = widths.reduce((a, b) => a + b, 0) + (hl.chips.length - 1) * 12;
  let cx = (W - total) / 2;
  hl.chips.forEach((c, i) => {
    const hot = c.includes('OVERCHARGE')
      ? PALETTE.overcharge
      : c.includes('SELF')
        ? PALETTE.danger
        : c.includes('BANK') || c.includes('PHOTO') || c.includes('DIRECT')
          ? accent
          : null;
    ctx.fillStyle = hot ?? '#22262D';
    roundRect(ctx, cx, y, widths[i], chipH, 12);
    ctx.fill();
    ctx.fillStyle = hot ? textOn(hot) : '#D7DADF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(c, cx + widths[i] / 2, y + chipH / 2 + 1);
    cx += widths[i] + 12;
  });

  // ---- footer CTA
  const fyy = H - footerH + (story ? 96 : 66);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = PALETTE.text;
  const rival = hl.winner ? headlineName(hl.winner.country) : 'the world';
  const cta = `Can you beat ${rival}?`;
  fitText(ctx, cta, (px) => `800 ${px}px ${DISPLAY_FONT}`, story ? 60 : 52, maxW);
  ctx.fillText(cta, W / 2, fyy);
  const url = `Play free at ${input.url}`;
  fitText(ctx, url, (px) => `700 ${px}px ${UI_FONT}`, 28, maxW);
  ctx.fillStyle = PALETTE.brand;
  ctx.fillText(url, W / 2, fyy + 46);
  ctx.fillStyle = hexA(PALETTE.text, 0.4);
  ctx.font = `600 22px ${UI_FONT}`;
  ctx.fillText('#LaserBounceArena', W / 2, fyy + 84);

  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
  );
}
