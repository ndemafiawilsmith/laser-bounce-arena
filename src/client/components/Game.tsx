import { useEffect, useRef, useState } from 'react';
import { MAX_HP, MAX_TURNS } from '../../shared/constants';
import { countryName } from '../../shared/countries';
import { MoveDir, PlayerPublic } from '../../shared/types';
import { controller } from '../game/controller';
import { useGame } from '../game/useGame';
import { IS_OFFLINE } from '../net/socket';
import { Renderer } from '../render/renderer';
import { Flag } from './Flag';
import { IconBolt, IconCheck, IconClose, IconMute, IconSound, IconWifiOff } from './Icons';
import { Results } from './Results';

const MOVE_WORDS: Record<MoveDir, string> = { N: 'up', E: 'right', S: 'down', W: 'left' };
/** "37.5° ↘" style label for a free aim angle (0 = right, clockwise). */
export function aimLabel(aim: number): string {
  const arrows = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
  const deg = Number.isInteger(aim) ? String(aim) : aim.toFixed(1);
  return `${deg}° ${arrows[Math.round(aim / 45) % 8]}`;
}

/** Seconds left in the planning window, written straight to the DOM every frame. */
function useCountdown(barRef: React.RefObject<HTMLDivElement>, labelRef: React.RefObject<HTMLSpanElement>) {
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const m = controller.state.match;
      if (!m) return;
      const planning = m.phase === 'planning';
      const remaining = Math.max(0, m.deadline - performance.now());
      const k = planning ? remaining / m.totalMs : 0;
      const urgent = planning && remaining < 3000;
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${k})`;
        barRef.current.classList.toggle('urgent', urgent);
      }
      if (labelRef.current) {
        labelRef.current.textContent = planning ? `${Math.ceil(remaining / 1000)}s` : '';
        labelRef.current.classList.toggle('urgent', urgent);
      }
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [barRef, labelRef]);
}

function PlayerCard({ p, isYou, locked, mirrored }: { p: PlayerPublic; isYou: boolean; locked: boolean; mirrored: boolean }) {
  return (
    <div
      className={`pcard ${p.alive ? '' : 'out'} ${isYou ? 'you' : ''} ${mirrored ? 'mirror' : ''}`}
      style={{ '--c': p.color } as React.CSSProperties}
    >
      <div className="pc-flag">
        <Flag code={p.country} size={30} round />
        {locked && (
          <span className="pc-badge" title="Locked in">
            <IconCheck size={10} strokeWidth={3.5} />
          </span>
        )}
      </div>
      <div className="pc-text">
        <div className="pc-name">
          <span className="pc-name-text">{isYou ? 'You' : p.name}</span>
          {!p.connected && (
            <span className="pc-dc" title="Reconnecting · on autopilot">
              <IconWifiOff size={12} />
            </span>
          )}
        </div>
        <div className="pc-country">{p.alive ? countryName(p.country) : 'Knocked out'}</div>
      </div>
      <div className="pc-stats">
        <span className="pc-hp" aria-label={`${p.hp} of ${MAX_HP} health`}>
          {Array.from({ length: MAX_HP }).map((_, i) => (
            <i key={i} className={i < p.hp ? 'on' : ''} />
          ))}
        </span>
        <span
          className={`pc-oc ${p.overchargeUsed || !p.alive ? 'spent' : ''}`}
          title={p.overchargeUsed ? 'Overcharge used' : 'Overcharge ready'}
        >
          <IconBolt size={12} />
        </span>
      </div>
    </div>
  );
}

function Scoreboard() {
  const m = useGame((s) => s.match)!;
  const two = m.players.length === 2;
  return (
    <div className={`scoreboard ${two ? 'duo' : 'quad'}`}>
      {m.players.map((p, i) => (
        <PlayerCard
          key={p.id}
          p={p}
          isYou={p.id === m.youId}
          locked={m.phase === 'planning' && m.lockedIds.includes(p.id)}
          mirrored={two && i === 1}
        />
      ))}
    </div>
  );
}

function Dock() {
  const m = useGame((s) => s.match)!;
  const me = m.players.find((p) => p.id === m.youId);
  const canPlan = m.phase === 'planning' && !m.locked && !!me?.alive;
  const waitingOn = m.players.filter((p) => p.alive && !m.lockedIds.includes(p.id)).length;
  const ocReady = !!me && !me.overchargeUsed;
  const firstTurn = m.turn <= 1;

  let title = '';
  let detail = '';
  if (m.phase === 'intro') title = 'Get ready';
  else if (!me?.alive) {
    title = 'You were knocked out';
    detail = 'Watching the rest of the match';
  } else if (m.phase === 'resolving') title = 'Firing…';
  else if (m.locked) {
    title = 'Locked in';
    detail = waitingOn > 0 ? `Waiting for ${waitingOn} more player${waitingOn > 1 ? 's' : ''}` : 'Resolving';
  } else {
    const move = m.plan.move ? `Move ${MOVE_WORDS[m.plan.move]}` : 'Stay put';
    const aim = m.plan.aim != null ? `aim ${aimLabel(m.plan.aim)}` : 'no aim';
    title = `${move} · ${aim}`;
    detail = m.plan.overcharge
      ? 'Overcharge armed: cuts through trails, one hit is a K.O.'
      : firstTurn
        ? 'Tap a highlighted tile to move. Drag anywhere to aim, any angle.'
        : '';
  }

  if (m.phase === 'ended') return <footer className="dock dock-ended" />;

  return (
    <footer className="dock">
      <div className="dock-status">
        {canPlan && <NudgeButton dir={-1} />}
        <div className="dock-text" aria-live="polite">
          <div className="dock-title">{title}</div>
          {detail && <div className="dock-detail">{detail}</div>}
        </div>
        {canPlan && <NudgeButton dir={1} />}
      </div>
      <div className="dock-actions">
        <button
          className={`btn btn-oc ${m.plan.overcharge ? 'on' : ''}`}
          disabled={!canPlan || !ocReady}
          aria-pressed={m.plan.overcharge}
          onClick={() => controller.toggleOvercharge()}
          title="Once per match: slices through laser trails, any hit is an instant K.O."
        >
          <IconBolt size={18} />
          <span>{ocReady ? (m.plan.overcharge ? 'Armed' : 'Overcharge') : 'Used'}</span>
        </button>
        <button className={`btn btn-primary btn-lock ${m.locked ? 'is-locked' : ''}`} disabled={!canPlan} onClick={() => controller.lockIn()}>
          {m.locked ? (
            <>
              <IconCheck size={20} strokeWidth={3} /> Locked
            </>
          ) : (
            'Lock in'
          )}
        </button>
      </div>
    </footer>
  );
}

/** Fine aim: tap for 0.5°, hold to sweep (speeds up the longer it is held). */
function NudgeButton({ dir }: { dir: 1 | -1 }) {
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    stop();
    controller.rotateAim(dir * 0.5);
    let n = 0;
    const tick = () => {
      n++;
      controller.rotateAim(dir * (n < 8 ? 0.5 : n < 20 ? 1 : 2.5));
      timer.current = window.setTimeout(tick, 70);
    };
    timer.current = window.setTimeout(tick, 380);
  };
  return (
    <button
      className="nudge"
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={dir > 0 ? 'Turn aim clockwise' : 'Turn aim anticlockwise'}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {dir > 0 ? <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" /> : <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5" />}
      </svg>
    </button>
  );
}

function LeaveButton() {
  const m = useGame((s) => s.match)!;
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);
  const ended = m.phase === 'ended';
  return (
    <button
      className={`icon-btn ${confirming ? 'confirm' : ''}`}
      onClick={() => {
        if (ended || confirming) controller.leaveMatch();
        else setConfirming(true);
      }}
      aria-label={confirming ? 'Tap again to forfeit and leave' : 'Leave match'}
    >
      {confirming ? <span className="confirm-text">Forfeit?</span> : <IconClose size={18} />}
    </button>
  );
}

export function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const secRef = useRef<HTMLSpanElement>(null);
  const m = useGame((s) => s.match)!;
  const clean = useGame((s) => s.cleanMode);
  const ping = useGame((s) => s.ping);
  const muted = useGame((s) => s.muted);
  useCountdown(barRef, secRef);

  useEffect(() => {
    const r = new Renderer(canvasRef.current!, controller);
    return () => r.destroy();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const st = controller.state.match;
      if (!st) return;
      const k = e.key.toLowerCase();
      const moves: Record<string, MoveDir> = { w: 'N', arrowup: 'N', d: 'E', arrowright: 'E', s: 'S', arrowdown: 'S', a: 'W', arrowleft: 'W' };
      if (moves[k]) {
        e.preventDefault();
        controller.setMove(st.plan.move === moves[k] ? null : moves[k]);
      } else if (k === 'q' || k === 'e') {
        // Q/E turn 1°, Shift for 5°; holding the key sweeps
        controller.rotateAim((k === 'e' ? 1 : -1) * (e.shiftKey ? 5 : 1));
      } else if (k === 'o') {
        controller.toggleOvercharge();
      } else if (k === ' ' || k === 'enter') {
        e.preventDefault();
        controller.lockIn();
      } else if (k === 'r' && st.phase === 'ended') {
        controller.startReplay();
      } else if (k === 'c' && st.phase === 'ended') {
        controller.setCleanMode(!controller.state.cleanMode);
      } else if (k === 'escape') {
        controller.setCleanMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const exitClean = () => {
    if (clean) controller.setCleanMode(false);
  };

  return (
    <div className={`game ${clean ? 'clean' : ''} ${m.suddenDeath ? 'sudden' : ''}`}>
      <header className="hud">
        <div className="hud-bar">
          <LeaveButton />
          <div className="turn">
            {m.turn > 0 ? (
              <>
                <span className="turn-label">Turn</span>
                <span className="turn-n">{m.turn}</span>
                <span className="turn-of">/ {MAX_TURNS}</span>
              </>
            ) : (
              <span className="turn-label">Match starting</span>
            )}
            {m.suddenDeath && <span className="sd">Sudden death</span>}
            <span className="turn-sec" ref={secRef} />
          </div>
          <div className="hud-right">
            {ping != null && !IS_OFFLINE && <span className={`ping ${ping > 250 ? 'slow' : ''}`}>{ping} ms</span>}
            <button className="icon-btn" onClick={() => controller.toggleMute()} aria-label={muted ? 'Unmute' : 'Mute'}>
              {muted ? <IconMute size={18} /> : <IconSound size={18} />}
            </button>
          </div>
        </div>
        <Scoreboard />
        <div className="timer" aria-hidden>
          <div className="timer-fill" ref={barRef} />
        </div>
      </header>
      <div className="stage" onClick={exitClean}>
        <canvas ref={canvasRef} />
      </div>
      <Dock />
      {m.showResults && m.summary && !clean && <Results />}
      {clean && <div className="clean-hint">Recording mode · tap to exit</div>}
    </div>
  );
}
