import { useEffect, useRef } from 'react';
import { MAX_HP, MAX_TURNS } from '../../shared/constants';
import { countryName } from '../../shared/countries';
import { AIM_DIRS, AimDir, MoveDir } from '../../shared/types';
import { controller } from '../game/controller';
import { useGame } from '../game/useGame';
import { Renderer } from '../render/renderer';
import { Flag } from './Flag';
import { Results } from './Results';

const AIM_ARROWS: Record<AimDir, string> = { N: '↑', NE: '↗', E: '→', SE: '↘', S: '↓', SW: '↙', W: '←', NW: '↖' };
const AIM_GRID: (AimDir | null)[] = ['NW', 'N', 'NE', 'W', null, 'E', 'SW', 'S', 'SE'];
const MOVE_GRID: (MoveDir | 'stay' | null)[] = [null, 'N', null, 'W', 'stay', 'E', null, 'S', null];
const MOVE_ARROWS: Record<MoveDir, string> = { N: '↑', E: '→', S: '↓', W: '←' };

function TimerBar() {
  const ref = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const m = controller.state.match;
      if (!ref.current || !label.current || !m) return;
      const planning = m.phase === 'planning';
      const remaining = Math.max(0, m.deadline - performance.now());
      const k = planning ? remaining / m.totalMs : 0;
      ref.current.style.transform = `scaleX(${k})`;
      ref.current.classList.toggle('urgent', planning && remaining < 3000);
      label.current.textContent = planning ? `${Math.ceil(remaining / 1000)}` : '';
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="timer">
      <div className="timer-fill" ref={ref} />
      <span className="timer-label" ref={label} />
    </div>
  );
}

function PlayerChips() {
  const m = useGame((s) => s.match)!;
  return (
    <div className="chips">
      {m.players.map((p) => {
        const locked = m.phase === 'planning' && m.lockedIds.includes(p.id);
        return (
          <div
            key={p.id}
            className={`chip ${p.alive ? '' : 'dead'} ${p.id === m.youId ? 'you' : ''}`}
            style={{ '--c': p.color } as React.CSSProperties}
          >
            <Flag code={p.country} size={16} round />
            <span className="chip-name" title={countryName(p.country)}>
              {p.id === m.youId ? 'You' : p.name}
            </span>
            <span className="chip-hp">
              {Array.from({ length: MAX_HP }).map((_, i) => (
                <i key={i} className={i < p.hp ? 'on' : ''} />
              ))}
            </span>
            {!p.overchargeUsed && p.alive && <span className="chip-oc" title="Overcharge ready">⚡</span>}
            {locked && <span className="chip-lock">✓</span>}
            {!p.connected && <span className="chip-dc" title="Reconnecting… (autopilot)">⚠</span>}
          </div>
        );
      })}
    </div>
  );
}

function Controls() {
  const m = useGame((s) => s.match)!;
  const me = m.players.find((p) => p.id === m.youId);
  const canPlan = m.phase === 'planning' && !m.locked && !!me?.alive;
  const valid = canPlan ? controller.validMoves() : [];
  const waitingOn = m.players.filter((p) => p.alive && !m.lockedIds.includes(p.id)).length;

  let status = '';
  if (m.phase === 'intro') status = 'Get ready…';
  else if (!me?.alive) status = m.phase === 'ended' ? 'Match over' : 'Knocked out — spectating';
  else if (m.phase === 'planning') status = m.locked ? `Locked in · waiting for ${waitingOn}` : 'Move + aim, then lock in';
  else if (m.phase === 'resolving') status = 'Resolving…';
  else status = 'Match over';

  const ocReady = !!me && !me.overchargeUsed;
  const lowHp = !!me && me.hp < MAX_HP;

  return (
    <footer className="controls">
      <div className="status">{status}</div>
      <div className={`pads ${m.phase === 'ended' ? 'hidden' : ''}`}>
        <div className="pad">
          <div className="pad-label">MOVE</div>
          <div className="grid3">
            {MOVE_GRID.map((d, i) =>
              d === null ? (
                <span key={i} />
              ) : d === 'stay' ? (
                <button
                  key={i}
                  className={`pbtn ${m.plan.move === null ? 'on' : ''}`}
                  disabled={!canPlan}
                  onClick={() => controller.setMove(null)}
                  title="Stay"
                >
                  •
                </button>
              ) : (
                <button
                  key={i}
                  className={`pbtn ${m.plan.move === d ? 'on' : ''}`}
                  disabled={!canPlan || !valid.includes(d)}
                  onClick={() => controller.setMove(m.plan.move === d ? null : d)}
                >
                  {MOVE_ARROWS[d]}
                </button>
              ),
            )}
          </div>
        </div>

        <div className="pad">
          <div className="pad-label">AIM</div>
          <div className="grid3">
            {AIM_GRID.map((d, i) =>
              d === null ? (
                <span key={i} className="aim-core" style={{ '--c': me?.color ?? '#fff' } as React.CSSProperties} />
              ) : (
                <button
                  key={i}
                  className={`pbtn ${m.plan.aim === d ? 'on' : ''}`}
                  disabled={!canPlan}
                  onClick={() => controller.setAim(d)}
                >
                  {AIM_ARROWS[d]}
                </button>
              ),
            )}
          </div>
        </div>

        <div className="pad actions">
          <button
            className={`btn overcharge ${m.plan.overcharge ? 'on' : ''} ${ocReady && lowHp ? 'pulse' : ''}`}
            disabled={!canPlan || !ocReady}
            onClick={() => controller.toggleOvercharge()}
            title="Once per match: slices through laser trails, instant KO"
          >
            ⚡ {ocReady ? (m.plan.overcharge ? 'OVERCHARGED' : 'Overcharge') : 'Used'}
          </button>
          <button className="btn primary lock" disabled={!canPlan} onClick={() => controller.lockIn()}>
            {m.locked ? 'LOCKED ✓' : 'LOCK IN'}
          </button>
        </div>
      </div>
    </footer>
  );
}

export function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const m = useGame((s) => s.match)!;
  const clean = useGame((s) => s.cleanMode);
  const ping = useGame((s) => s.ping);
  const muted = useGame((s) => s.muted);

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
        const i = AIM_DIRS.indexOf(st.plan.aim ?? 'N');
        controller.setAim(AIM_DIRS[(i + (k === 'e' ? 1 : 7)) % 8]);
      } else if (k === 'o' || k === 'shift') {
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
      <header className="hud-top">
        <PlayerChips />
        <div className="hud-meta">
          <span className="turn">
            {m.turn > 0 ? `Turn ${m.turn}/${MAX_TURNS}` : 'Get ready'}
            {m.suddenDeath && <b className="sd"> SUDDEN DEATH</b>}
          </span>
          {ping != null && <span className={`ping ${ping > 250 ? 'slow' : ''}`}>{ping}ms</span>}
          <button className="icon-btn" onClick={() => controller.toggleMute()} title="Sound">
            {muted ? '🔇' : '🔊'}
          </button>
          <button
            className="icon-btn"
            onClick={() => {
              if (m.phase === 'ended' || confirm('Leave this match? It counts as a forfeit.')) controller.leaveMatch();
            }}
            title="Leave"
          >
            ✕
          </button>
        </div>
      </header>
      <TimerBar />
      <div className="stage" onClick={exitClean}>
        <canvas ref={canvasRef} />
      </div>
      <Controls />
      {m.showResults && m.summary && !clean && <Results />}
      {clean && <div className="clean-hint">Recording mode · tap to exit</div>}
    </div>
  );
}
