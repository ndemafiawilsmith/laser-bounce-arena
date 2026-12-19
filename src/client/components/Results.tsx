import { useEffect, useMemo, useState } from 'react';
import { controller } from '../game/controller';
import { useGame } from '../game/useGame';
import { buildHeadline } from '../card/headline';
import { CardFormat, canvasToBlob, renderVictoryCard } from '../card/victoryCard';

const pageUrl = () => `${location.origin}${location.pathname}`.replace(/\/$/, '');
const shareUrl = () => pageUrl().replace(/^https?:\/\//, '') || 'laserbounce.gg';

export function Results() {
  const m = useGame((s) => s.match)!;
  const summary = m.summary!;
  const [format, setFormat] = useState<CardFormat>('portrait');
  const [card, setCard] = useState<{ url: string; canvas: HTMLCanvasElement } | null>(null);
  const [copied, setCopied] = useState(false);
  const headline = useMemo(() => buildHeadline(summary, m.history), [summary, m.history]);
  const won = summary.winnerId === m.youId;
  const canReplay = summary.winningTurn != null;

  useEffect(() => {
    let alive = true;
    let url = '';
    renderVictoryCard({ summary, history: m.history, arena: m.arena, format, url: shareUrl() }).then(async (canvas) => {
      const blob = await canvasToBlob(canvas);
      url = URL.createObjectURL(blob);
      if (alive) setCard({ url, canvas });
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [summary, m.history, m.arena, format]);

  const caption = `${headline.text} 🔥 Think you can bank a better shot? ${pageUrl()} #LaserBounceArena`;

  const download = () => {
    if (!card) return;
    const a = document.createElement('a');
    a.href = card.url;
    a.download = `laser-bounce-${summary.matchId}.png`;
    a.click();
  };

  const share = async () => {
    if (!card) return;
    try {
      const blob = await canvasToBlob(card.canvas);
      const file = new File([blob], 'laser-bounce-victory.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Laser Bounce Arena', text: caption });
        return;
      }
    } catch {
      /* user cancelled or unsupported */
      return;
    }
    download();
  };

  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(caption);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  const title = summary.winnerId == null ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';

  return (
    <div className="results-backdrop">
      <div className="results">
        <div className={`results-title ${won ? 'win' : summary.winnerId ? 'lose' : ''}`}>{title}</div>
        <div className="results-headline">{headline.text}</div>
        {!summary.ranked && <div className="muted small">Unranked match · ranked wins need 2+ human players</div>}

        <div className="card-wrap">
          {card ? <img src={card.url} alt={headline.text} className="card-img" /> : <div className="card-loading">Rendering card…</div>}
        </div>

        <div className="seg center">
          <button className={format === 'portrait' ? 'on' : ''} onClick={() => setFormat('portrait')}>
            Post 4:5
          </button>
          <button className={format === 'story' ? 'on' : ''} onClick={() => setFormat('story')}>
            Story 9:16
          </button>
        </div>

        <div className="results-actions">
          <button className="btn primary" disabled={!canReplay} onClick={() => controller.startReplay()}>
            ▶ Instant Replay
          </button>
          <button
            className="btn secondary"
            disabled={!canReplay}
            onClick={() => {
              controller.setCleanMode(true);
              controller.startReplay();
            }}
            title="Hides all UI and loops the winning shot in slow-mo — start your screen recorder"
          >
            🎬 Creator Mode
          </button>
          <button className="btn secondary" disabled={!card} onClick={share}>
            Share card
          </button>
          <button className="btn ghost" disabled={!card} onClick={download}>
            Download PNG
          </button>
          <button className="btn ghost" onClick={copyCaption}>
            {copied ? 'Copied!' : 'Copy caption'}
          </button>
        </div>
        <div className="results-actions">
          <button className="btn primary" onClick={() => controller.rematch()}>
            Play again
          </button>
          <button className="btn ghost" onClick={() => controller.leaveMatch()}>
            Lobby
          </button>
        </div>
      </div>
    </div>
  );
}
