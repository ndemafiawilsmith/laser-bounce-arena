import { inBounds, isWalkable } from '../../shared/arena';
import { ANIM, MAX_TURNS, SUDDEN_DEATH_TURN } from '../../shared/constants';
import { countryName } from '../../shared/countries';
import { centre, traceRay } from '../../shared/physics';
import { BeamPoint, MOVE_VECS, MoveDir, PlayerPublic, Vec } from '../../shared/types';
import { AnimState, applyPlanMove, GameController, MatchState } from '../game/controller';
import { sfx } from '../game/sfx';
import {
  beamPointsUntil,
  drawAimPreview,
  DISPLAY_FONT,
  drawArena,
  drawBackdrop,
  drawBeam,
  drawFlagRect,
  drawPlate,
  drawToken,
  hexA,
  Layout,
  PALETTE,
  roundRect,
  textOn,
  TokenStyle,
  UI_FONT,
} from './draw';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
}
interface Ring {
  x: number;
  y: number;
  life: number;
  max: number;
  color: string;
  maxR: number;
}
interface Banner {
  text: string;
  color: string;
  start: number;
  dur: number;
  size: number;
  y: number;
  sub?: string;
}

const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

/**
 * Canvas renderer: responsive (fits any aspect, DPR-aware), draws the arena, planning
 * overlays, turn animations, effects and replay cinematics. Reads game state from the
 * controller every frame and advances the controller's animation clock.
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private banners: Banner[] = [];
  private shake = 0;
  private flash = { a: 0, color: '#FFFFFF' };
  private cam = { x: 0, y: 0, z: 1, init: false };
  private lastAnimId = -1;
  private lastSim = 0;
  private bannerTurn = -1;
  private hover: Vec | null = null;
  private dragging = false;
  /** Pointer went down on a move tile: a tap moves, a drag turns into aiming. */
  private pendingTap: { cell: Vec; x: number; y: number } | null = null;
  private ro: ResizeObserver;

  constructor(
    private canvas: HTMLCanvasElement,
    private ctl: GameController,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement ?? canvas);
    this.resize();
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointerleave', this.onLeave);
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointerleave', this.onLeave);
  }

  private resize() {
    const parent = this.canvas.parentElement ?? this.canvas;
    const rect = parent.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  private baseLayout(m: MatchState): Layout {
    const pad = 0.4;
    const cell = Math.floor(Math.min(this.w / (m.arena.w + pad * 2), this.h / (m.arena.h + pad * 2)) * 100) / 100;
    return {
      cell,
      ox: (this.w - cell * m.arena.w) / 2,
      oy: (this.h - cell * m.arena.h) / 2,
    };
  }

  // ---------- input ----------

  private toCell(e: PointerEvent): { fx: number; fy: number } | null {
    const m = this.ctl.state.match;
    if (!m) return null;
    const L = this.baseLayout(m);
    const r = this.canvas.getBoundingClientRect();
    return { fx: (e.clientX - r.left - L.ox) / L.cell, fy: (e.clientY - r.top - L.oy) / L.cell };
  }

  private onDown = (e: PointerEvent) => {
    sfx.unlock();
    const p = this.toCell(e);
    const m = this.ctl.state.match;
    if (!p || !m || !this.ctl.canPlan()) return;
    const me = m.players.find((x) => x.id === m.youId);
    if (!me) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    const cx = Math.floor(p.fx);
    const cy = Math.floor(p.fy);
    const manhattan = Math.abs(cx - me.pos.x) + Math.abs(cy - me.pos.y);
    if (inBounds(m.arena, cx, cy) && manhattan <= 1) {
      this.pendingTap = { cell: { x: cx, y: cy }, x: e.clientX, y: e.clientY };
      return;
    }
    this.dragging = true;
    this.aim(p);
  };

  private onMove = (e: PointerEvent) => {
    const p = this.toCell(e);
    if (!p) return;
    this.hover = { x: Math.floor(p.fx), y: Math.floor(p.fy) };
    if (this.pendingTap && Math.hypot(e.clientX - this.pendingTap.x, e.clientY - this.pendingTap.y) > 10) {
      this.pendingTap = null;
      this.dragging = true;
    }
    if (this.dragging) this.aim(p);
  };

  private onUp = () => {
    if (this.pendingTap) this.ctl.tapCell(this.pendingTap.cell);
    this.pendingTap = null;
    this.dragging = false;
  };

  private aim(p: { fx: number; fy: number }) {
    this.ctl.aimToward(p.fx, p.fy);
  }

  private onLeave = () => {
    this.hover = null;
  };

  // ---------- effects ----------

  private burst(x: number, y: number, color: string, n: number, speed: number, size = 0.06) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.9);
      const max = 0.35 + Math.random() * 0.5;
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: max, max, color, size: size * (0.6 + Math.random()) });
    }
  }

  private ring(x: number, y: number, color: string, maxR: number, dur = 0.5) {
    this.rings.push({ x, y, life: dur, max: dur, color, maxR });
  }

  private banner(text: string, color: string, dur = 1100, size = 0.11, y = 0.5, sub?: string) {
    // one callout at a time reads better than a pile of overlapping plates
    this.banners = this.banners.filter((b) => b.size > size);
    this.banners.push({ text, color, start: performance.now(), dur, size, y, sub });
  }

  private updateEffects(dt: number) {
    const s = dt / 1000;
    for (const p of this.particles) {
      p.life -= s;
      p.x += p.vx * s;
      p.y += p.vy * s;
      p.vx *= 1 - 2.5 * s;
      p.vy *= 1 - 2.5 * s;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const r of this.rings) r.life -= s;
    this.rings = this.rings.filter((r) => r.life > 0);
    this.shake = Math.max(0, this.shake - s * 3);
    this.flash.a = Math.max(0, this.flash.a - s * 2.5);
  }

  private drawEffects(L: Layout) {
    const ctx = this.ctx;
    ctx.save();
    for (const p of this.particles) {
      const a = p.life / p.max;
      ctx.fillStyle = hexA(p.color, a);
      const r = p.size * L.cell * (0.5 + a * 0.5);
      ctx.beginPath();
      ctx.arc(L.ox + p.x * L.cell, L.oy + p.y * L.cell, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const r of this.rings) {
      const k = 1 - r.life / r.max;
      ctx.strokeStyle = hexA(r.color, (1 - k) * 0.9);
      ctx.lineWidth = L.cell * 0.1 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(L.ox + r.x * L.cell, L.oy + r.y * L.cell, r.maxR * L.cell * ease(k), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- frame ----------

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = this.last ? Math.min(50, now - this.last) : 16;
    this.last = now;

    this.ctl.advance(dt);
    const m = this.ctl.state.match;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawBackdrop(ctx, this.w, this.h);
    if (!m) return;

    const a = m.anim;
    if (a && a.id !== this.lastAnimId) {
      this.lastAnimId = a.id;
      this.lastSim = 0;
      if (a.replay) {
        this.particles = [];
        this.rings = [];
      }
    }
    const simDt = a ? Math.max(0, a.simMs - this.lastSim) : dt;
    if (a) this.lastSim = a.simMs;
    this.updateEffects(simDt);

    if (m.phase === 'planning' && m.turn !== this.bannerTurn) {
      this.bannerTurn = m.turn;
      if (m.turn === SUDDEN_DEATH_TURN) this.banner('SUDDEN DEATH', PALETTE.danger, 1700, 0.095, 0.5, 'Every hit is a knockout');
      else if (m.turn === MAX_TURNS) this.banner('FINAL TURN', PALETTE.brand, 1500, 0.095, 0.5, 'Most HP wins if nobody falls');
      else this.banner(`TURN ${m.turn}`, PALETTE.ink, 950, 0.075, 0.5);
    }

    const base = this.baseLayout(m);
    const L = this.camera(m, a, base, dt);
    ctx.save();
    if (this.shake > 0) {
      const s = this.shake * base.cell * 0.18;
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }
    drawArena(ctx, m.arena, L, now);
    if (a) this.drawAnim(m, a, L, now);
    else this.drawStatic(m, L, now);
    this.drawEffects(L);
    ctx.restore();

    if (this.flash.a > 0) {
      ctx.fillStyle = hexA(this.flash.color, this.flash.a * 0.18);
      ctx.fillRect(0, 0, this.w, this.h);
    }
    if (a?.replay) this.drawReplayChrome(m, a, now);
    if (m.phase === 'intro') this.drawIntro(m, now);
    if (m.phase === 'ended' && !a && m.summary) this.drawWinnerBanner(m, now);
    this.drawBanners(now);
  };

  private camera(m: MatchState, a: AnimState | null, base: Layout, dt: number): Layout {
    const cx = m.arena.w / 2;
    const cy = m.arena.h / 2;
    let tx = cx;
    let ty = cy;
    let tz = 1;
    if (a?.replay && a.focusBeam != null) {
      const beam = a.res.beams[a.focusBeam];
      const tick = (a.simMs - ANIM.moveMs) / ANIM.tickMs;
      if (beam && tick > 0) {
        const pts = beamPointsUntil(beam.points, Math.min(tick, beam.endTick));
        const head = pts[pts.length - 1];
        if (head) {
          const near = a.focusTick != null ? Math.max(0, 1 - Math.abs(a.focusTick - tick) / 10) : 0;
          tz = 1.12 + 0.38 * near;
          tx = cx + (head.x - cx) * 0.65;
          ty = cy + (head.y - cy) * 0.65;
        }
      }
    }
    if (!this.cam.init) this.cam = { x: tx, y: ty, z: tz, init: true };
    const k = 1 - Math.exp(-dt / 220);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
    this.cam.z += (tz - this.cam.z) * k;
    // keep the board covering the view when zoomed
    const cell = base.cell * this.cam.z;
    const half = (m.arena.w / 2) * (1 - 1 / this.cam.z);
    const fx = Math.min(cx + half, Math.max(cx - half, this.cam.x));
    const fy = Math.min(cy + half, Math.max(cy - half, this.cam.y));
    return { cell, ox: this.w / 2 - fx * cell, oy: this.h / 2 - fy * cell };
  }

  private tokenFor(m: MatchState, p: PlayerPublic): TokenStyle {
    return {
      color: p.color,
      country: p.country,
      hp: p.hp,
      isYou: p.id === m.youId,
      locked: m.phase === 'planning' && m.lockedIds.includes(p.id),
      connected: p.connected,
      overchargeReady: !p.overchargeUsed,
    };
  }

  private drawStatic(m: MatchState, L: Layout, now: number) {
    const ctx = this.ctx;
    const me = m.players.find((p) => p.id === m.youId);
    const planning = m.phase === 'planning' && me?.alive;

    if (planning && me) {
      const dest = applyPlanMove(me.pos, m.plan.move);
      const occupied = new Set(m.players.filter((p) => p.alive && p.id !== me.id).map((p) => `${p.pos.x},${p.pos.y}`));
      if (!m.locked) {
        for (const d of Object.keys(MOVE_VECS) as MoveDir[]) {
          const x = me.pos.x + MOVE_VECS[d].x;
          const y = me.pos.y + MOVE_VECS[d].y;
          if (!isWalkable(m.arena, x, y) || occupied.has(`${x},${y}`)) continue;
          const hovered = this.hover?.x === x && this.hover?.y === y;
          const chosen = m.plan.move === d;
          const inset = L.cell * 0.08;
          ctx.fillStyle = hexA(me.color, chosen ? 0.3 : hovered ? 0.24 : 0.13);
          roundRect(ctx, L.ox + x * L.cell + inset, L.oy + y * L.cell + inset, L.cell - inset * 2, L.cell - inset * 2, L.cell * 0.14);
          ctx.fill();
          ctx.strokeStyle = hexA(me.color, chosen ? 0.9 : 0.55);
          ctx.lineWidth = Math.max(1, L.cell * 0.035);
          if (!chosen) ctx.setLineDash([L.cell * 0.09, L.cell * 0.07]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      if (m.plan.aim != null) {
        const overcharge = m.plan.overcharge && !me.overchargeUsed;
        const targets = m.players
          .filter((p) => p.alive)
          .map((p) => ({ id: p.id, ...centre(p.id === me.id ? dest : p.pos) }));
        const path = traceRay(m.arena, dest, m.plan.aim, overcharge, { targets, shooterId: me.id });
        drawAimPreview(ctx, L, path.points, me.color, overcharge, now);
        this.drawProtractor(m, L, dest, m.plan.aim, me.color, now);
        if (path.end === 'hit' && path.hitId) {
          const self = path.hitId === me.id;
          const tgt = self ? dest : m.players.find((p) => p.id === path.hitId)!.pos;
          this.drawReticle(L, tgt.x + 0.5, tgt.y + 0.5, self ? PALETTE.danger : PALETTE.ink, now, self ? 'HITS YOU' : '');
        }
      }
      if (m.plan.move) {
        drawToken(ctx, L, dest.x + 0.5, dest.y + 0.5, { ...this.tokenFor(m, me), alpha: 0.45, showHp: false, locked: false }, now);
      }
    }

    for (const p of m.players) {
      if (!p.alive) continue;
      drawToken(ctx, L, p.pos.x + 0.5, p.pos.y + 0.5, this.tokenFor(m, p), now);
    }
  }

  /**
   * Aim ring around the shooter: compass ticks, a handle on the aim angle and a degree
   * readout. Fully visible while aiming, then fades to a faint ring.
   */
  private drawProtractor(m: MatchState, L: Layout, at: Vec, aim: number, color: string, now: number) {
    if (m.locked) return;
    const ctx = this.ctx;
    const since = now - this.ctl.aimTouchedAt;
    const active = this.dragging || since < 900;
    const k = active ? 1 : Math.max(0.28, 1 - (since - 900) / 500);
    const cx = L.ox + (at.x + 0.5) * L.cell;
    const cy = L.oy + (at.y + 0.5) * L.cell;
    const r = L.cell * 0.95;
    const rad = (aim * Math.PI) / 180;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.strokeStyle = hexA(PALETTE.ink, 0.28);
    ctx.lineWidth = Math.max(1, L.cell * 0.025);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 24; i++) {
      const a = (i * Math.PI) / 12;
      const major = i % 6 === 0;
      const r0 = r - L.cell * (major ? 0.16 : 0.08);
      ctx.strokeStyle = hexA(PALETTE.ink, major ? 0.55 : 0.3);
      ctx.lineWidth = Math.max(1, L.cell * (major ? 0.035 : 0.022));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    // handle
    const hx = cx + Math.cos(rad) * r;
    const hy = cy + Math.sin(rad) * r;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(hx, hy, L.cell * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(hx, hy, L.cell * 0.105, 0, Math.PI * 2);
    ctx.fill();
    if (active) {
      // readout on the far side of the ring from the beam, so the finger and line stay clear
      const label = `${Number.isInteger(aim) ? aim : aim.toFixed(1)}°`;
      ctx.font = `700 ${Math.round(L.cell * 0.3)}px ${UI_FONT}`;
      const tw = ctx.measureText(label).width + L.cell * 0.24;
      const th = L.cell * 0.42;
      // keep the pill on the board
      const minX = L.ox + tw / 2 + L.cell * 0.1;
      const maxX = L.ox + m.arena.w * L.cell - tw / 2 - L.cell * 0.1;
      const minY = L.oy + th / 2 + L.cell * 0.1;
      const maxY = L.oy + m.arena.h * L.cell - th / 2 - L.cell * 0.1;
      const lx = Math.min(maxX, Math.max(minX, cx - Math.cos(rad) * (r + L.cell * 0.45)));
      const ly = Math.min(maxY, Math.max(minY, cy - Math.sin(rad) * (r + L.cell * 0.45)));
      ctx.fillStyle = PALETTE.ink;
      roundRect(ctx, lx - tw / 2, ly - th / 2, tw, th, th / 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly + L.cell * 0.01);
    }
    ctx.restore();
  }

  private drawReticle(L: Layout, x: number, y: number, color: string, now: number, label: string) {
    const ctx = this.ctx;
    const px = L.ox + x * L.cell;
    const py = L.oy + y * L.cell;
    const r = L.cell * (0.48 + 0.04 * Math.sin(now / 150));
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, L.cell * 0.06);
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const a0 = (i * Math.PI) / 2 + now / 900;
      ctx.beginPath();
      ctx.arc(px, py, r, a0, a0 + Math.PI / 4);
      ctx.stroke();
    }
    ctx.restore();
    if (label) drawPlate(ctx, label, px, py - r - L.cell * 0.32, L.cell * 0.3, color, 1, 1);
  }

  private drawAnim(m: MatchState, a: AnimState, L: Layout, now: number) {
    const ctx = this.ctx;
    const res = a.res;
    const moveK = a.simMs / ANIM.moveMs;
    const tick = (a.simMs - ANIM.moveMs) / ANIM.tickMs;
    const fire = (key: string, fn: () => void) => {
      if (a.fired.has(key)) return;
      a.fired.add(key);
      fn();
    };
    const byId = new Map(m.players.map((p) => [p.id, p]));

    // positions
    const pos = new Map<string, { x: number; y: number }>();
    for (const b of a.base) {
      if (!b.alive) continue;
      const mv = res.moves.find((x) => x.id === b.id);
      if (!mv) {
        pos.set(b.id, { x: b.pos.x + 0.5, y: b.pos.y + 0.5 });
        continue;
      }
      if (mv.bumped && mv.attempt) {
        const v = MOVE_VECS[mv.attempt];
        const k = Math.sin(Math.PI * Math.min(1, Math.max(0, moveK))) * 0.32;
        pos.set(b.id, { x: mv.from.x + 0.5 + v.x * k, y: mv.from.y + 0.5 + v.y * k });
        if (moveK > 0.5) fire(`bump:${b.id}`, () => this.burst(mv.from.x + 0.5 + v.x * 0.4, mv.from.y + 0.5 + v.y * 0.4, '#7A808A', 6, 1.5));
      } else {
        const e = ease(moveK);
        pos.set(b.id, { x: mv.from.x + 0.5 + (mv.to.x - mv.from.x) * e, y: mv.from.y + 0.5 + (mv.to.y - mv.from.y) * e });
      }
    }

    // beams
    if (tick >= 0) {
      fire('fire', () => {
        const oc = res.beams.some((b) => b.overcharge);
        sfx.play(oc ? 'overcharge' : 'zap');
        if (oc) {
          this.banner('OVERCHARGE', PALETTE.overcharge, 1000, 0.085, 0.2);
          this.flash = { a: 0.6, color: PALETTE.overcharge };
        }
      });
    }
    const tailAlpha = tick <= res.maxTick ? 1 : Math.max(0, 1 - ((tick - res.maxTick) * ANIM.tickMs) / (ANIM.tailMs * 0.85));
    res.beams.forEach((b, i) => {
      if (tick <= 0) return;
      const shooter = byId.get(b.shooterId);
      const color = shooter?.color ?? '#FFFFFF';
      const focus = a.replay && a.focusBeam != null;
      const isFocus = a.focusBeam === i;
      const alpha = tailAlpha * (focus && !isFocus ? 0.35 : 1);
      drawBeam(ctx, L, b.points, Math.min(tick, b.endTick), {
        color,
        overcharge: b.overcharge,
        alpha,
        time: now,
        head: tick < b.endTick,
        widthScale: isFocus ? 1.2 : 1,
      });
      b.points.forEach((p: BeamPoint, k) => {
        if (p.bounce && p.t <= tick)
          fire(`b${i}:${k}`, () => {
            this.burst(p.x, p.y, color, 7, 2.2, 0.05);
            this.ring(p.x, p.y, color, 0.45, 0.3);
            sfx.play('bounce');
          });
      });
      if (tick >= b.endTick && b.end !== 'hit') {
        fire(`end${i}`, () => {
          const last = b.points[b.points.length - 1];
          if (b.end === 'blocked' || b.end === 'clash') {
            this.burst(last.x, last.y, PALETTE.ink, 14, 3.5, 0.055);
            this.burst(last.x, last.y, PALETTE.brand, 10, 3, 0.05);
            this.ring(last.x, last.y, PALETTE.ink, 0.7, 0.35);
            sfx.play('clash');
          } else if (b.end === 'absorbed') {
            this.burst(last.x, last.y, color, 8, 1.8, 0.05);
          }
        });
      }
    });

    // hits & HP
    const hp = new Map(a.base.map((b) => [b.id, b.hp]));
    const koAt = new Map<string, number>();
    for (const h of res.hits) {
      if (tick < h.tick) continue;
      hp.set(h.targetId, Math.max(0, (hp.get(h.targetId) ?? 0) - h.damage));
      if (h.ko) koAt.set(h.targetId, h.tick);
      const target = byId.get(h.targetId);
      fire(`hit${h.beamIndex}`, () => {
        const p = pos.get(h.targetId) ?? { x: 0, y: 0 };
        const color = target?.color ?? '#FFFFFF';
        this.burst(p.x, p.y, color, h.ko ? 60 : 28, h.ko ? 6 : 4, h.ko ? 0.09 : 0.07);
        this.burst(p.x, p.y, PALETTE.ink, h.ko ? 18 : 8, h.ko ? 4 : 3, 0.045);
        this.ring(p.x, p.y, color, h.ko ? 2.2 : 1.2, h.ko ? 0.8 : 0.5);
        this.shake = h.ko ? 1.2 : 0.6;
        this.flash = { a: h.ko ? 0.8 : 0.35, color: h.overcharge ? PALETTE.overcharge : '#FFFFFF' };
        sfx.play(h.ko ? 'ko' : 'hit');
        if (h.ko) {
          const self = h.shooterId === h.targetId;
          const name = target ? countryName(target.country).toUpperCase() : '';
          this.banner(
            self ? 'SELF K.O.' : h.overcharge ? 'OVERCHARGE K.O.' : 'K.O.',
            h.overcharge ? PALETTE.overcharge : PALETTE.danger,
            1400,
            0.13,
            0.5,
            self ? `${name} hit their own shot` : `${name} is out`,
          );
        } else if (h.damage > 0) {
          this.banner('HIT', color, 650, 0.07, 0.34);
        }
      });
    }

    for (const b of a.base) {
      if (!b.alive) continue;
      const p = byId.get(b.id);
      const at = pos.get(b.id);
      if (!p || !at) continue;
      const ko = koAt.get(b.id);
      let scale = 1;
      let alpha = 1;
      if (ko != null) {
        const k = (tick - ko) / 10;
        if (k >= 1) continue;
        scale = 1 + k * 0.8;
        alpha = 1 - k;
      }
      drawToken(ctx, L, at.x, at.y, { ...this.tokenFor(m, p), hp: hp.get(b.id) ?? 0, locked: false, scale, alpha }, now);
    }
  }

  private drawBanners(now: number) {
    const size = Math.min(this.w, this.h);
    this.banners = this.banners.filter((b) => now - b.start < b.dur);
    for (const b of this.banners) {
      const k = (now - b.start) / b.dur;
      const pop = k < 0.12 ? 0.85 + (k / 0.12) * 0.2 : k < 0.2 ? 1.05 - ((k - 0.12) / 0.08) * 0.05 : 1;
      const alpha = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
      drawPlate(this.ctx, b.text, this.w / 2, this.h * b.y, size * b.size, b.color, alpha, pop, {
        textColor: textOn(b.color),
        sub: b.sub,
      });
    }
  }

  private drawIntro(m: MatchState, now: number) {
    const ctx = this.ctx;
    const remaining = m.deadline - now;
    const elapsed = m.totalMs - remaining;
    const fadeOut = remaining < 400 ? remaining / 400 : 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, fadeOut);
    ctx.fillStyle = hexA(PALETTE.table, 0.94);
    ctx.fillRect(0, 0, this.w, this.h);

    const n = m.players.length;
    const size = Math.min(this.w, this.h);
    const cols = 2;
    const rows = Math.ceil(n / cols);
    const fw = Math.min(size * (n > 2 ? 0.3 : 0.36), 240);
    const fh = fw * 0.75;
    const cardPad = fw * 0.07;
    const cardW = fw + cardPad * 2;
    const cardH = fh + cardPad * 2 + fw * 0.42;
    const gapX = Math.max(size * 0.12, fw * 0.32);
    const gapY = fw * 0.18;

    ctx.fillStyle = PALETTE.muted;
    ctx.font = `700 ${Math.round(Math.max(11, size * 0.03))}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const top = this.h / 2 - (rows * cardH + (rows - 1) * gapY) / 2;
    const mapName = m.arena.mapName ? ` · ${m.arena.mapName.toUpperCase()}` : '';
    ctx.fillText(`${m.mode === 'bots' ? 'PRACTICE MATCH' : 'MATCH FOUND'}${mapName}`, this.w / 2, top - size * 0.07);

    m.players.forEach((p, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const dir = col === 0 ? -1 : 1;
      const slide = ease(elapsed / 520 - i * 0.1);
      const restX = this.w / 2 + dir * (gapX / 2 + cardW / 2);
      const x = restX + dir * (1 - slide) * this.w * 0.6;
      const y = top + row * (cardH + gapY);
      ctx.save();
      ctx.globalAlpha *= Math.min(1, slide * 1.5);
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = fw * 0.15;
      ctx.shadowOffsetY = fw * 0.04;
      ctx.fillStyle = '#1B1E24';
      roundRect(ctx, x - cardW / 2, y, cardW, cardH, fw * 0.08);
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha *= Math.min(1, slide * 1.5);
      ctx.fillStyle = p.color;
      roundRect(ctx, x - cardW / 2, y, cardW, fw * 0.035, fw * 0.02);
      ctx.fill();
      drawFlagRect(ctx, p.country, x - fw / 2, y + cardPad, fw, fh, fw * 0.05);
      ctx.fillStyle = PALETTE.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      let label = countryName(p.country).toUpperCase();
      let fs = Math.round(fw * 0.16);
      ctx.font = `800 ${fs}px ${DISPLAY_FONT}`;
      while (ctx.measureText(label).width > fw && fs > 10) {
        fs -= 1;
        ctx.font = `800 ${fs}px ${DISPLAY_FONT}`;
      }
      ctx.fillText(label, x, y + cardPad + fh + fw * 0.2);
      ctx.fillStyle = p.id === m.youId ? p.color : PALETTE.muted;
      ctx.font = `600 ${Math.round(fw * 0.085)}px ${UI_FONT}`;
      label = p.id === m.youId ? `${p.name} · You` : p.name;
      ctx.fillText(label, x, y + cardPad + fh + fw * 0.33);
      ctx.restore();
    });

    const vsK = ease((elapsed - 380) / 280);
    if (vsK > 0) {
      const r = fw * 0.17 * (0.7 + vsK * 0.3);
      const cy = top + (rows * cardH + (rows - 1) * gapY) / 2;
      ctx.save();
      ctx.globalAlpha *= vsK;
      ctx.fillStyle = PALETTE.brand;
      ctx.beginPath();
      ctx.arc(this.w / 2, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.ink;
      ctx.font = `italic 800 ${Math.round(r * 0.95)}px ${DISPLAY_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VS', this.w / 2 - r * 0.03, cy + r * 0.04);
      ctx.restore();
    }
    ctx.restore();
    if (remaining < 750 && remaining > 0) {
      const k = 1 - remaining / 750;
      drawPlate(ctx, 'GO', this.w / 2, this.h * 0.86, size * 0.09, PALETTE.brand, Math.min(1, k * 4), 0.9 + Math.min(1, k * 4) * 0.1, {
        textColor: PALETTE.ink,
      });
    }
  }

  private drawReplayChrome(m: MatchState, a: AnimState, now: number) {
    const ctx = this.ctx;
    const bar = Math.max(34, this.h * 0.065);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.w, bar);
    ctx.fillRect(0, this.h - bar, this.w, bar);
    const fs = Math.round(Math.max(14, bar * 0.42));
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const blink = Math.floor(now / 600) % 2 === 0;
    ctx.fillStyle = blink ? PALETTE.danger : hexA(PALETTE.danger, 0.35);
    ctx.beginPath();
    ctx.arc(bar * 0.55, bar / 2, bar * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `italic 800 ${fs}px ${DISPLAY_FONT}`;
    ctx.fillText('INSTANT REPLAY', bar * 0.85, bar / 2 + 1);
    ctx.textAlign = 'right';
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `700 ${Math.round(fs * 0.8)}px ${DISPLAY_FONT}`;
    ctx.fillText(`TURN ${a.res.turn}`, this.w - bar * 0.5, bar / 2 + 1);
    const beam = a.focusBeam != null ? a.res.beams[a.focusBeam] : null;
    if (beam) {
      const shooter = m.players.find((p) => p.id === beam.shooterId);
      ctx.textAlign = 'center';
      const country = shooter ? countryName(shooter.country).toUpperCase() : '';
      const shot = `${beam.bounces}-BOUNCE ${beam.overcharge ? 'OVERCHARGE ' : ''}SHOT`;
      ctx.font = `800 ${fs}px ${DISPLAY_FONT}`;
      const w1 = ctx.measureText(country + '  ').width;
      const w2 = ctx.measureText(shot).width;
      const x0 = this.w / 2 - (w1 + w2) / 2;
      ctx.textAlign = 'left';
      ctx.fillStyle = shooter?.color ?? '#FFFFFF';
      ctx.fillText(country, x0, this.h - bar / 2 + 1);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(shot, x0 + w1, this.h - bar / 2 + 1);
    }
    ctx.restore();
  }

  private drawWinnerBanner(m: MatchState, _now: number) {
    const s = m.summary!;
    const w = m.players.find((p) => p.id === s.winnerId) ?? s.players.find((p) => p.id === s.winnerId);
    const size = Math.min(this.w, this.h);
    const text = w ? `${countryName(w.country).toUpperCase()} WINS` : 'DRAW';
    const color = w?.color ?? PALETTE.ink;
    drawPlate(this.ctx, text, this.w / 2, this.h * 0.1, size * 0.075, color, 1, 1, { textColor: textOn(color) });
  }
}
