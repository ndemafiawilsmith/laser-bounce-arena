import { useEffect, useMemo, useState } from 'react';
import { controller } from '../game/controller';
import { useGame } from '../game/useGame';
import { buildHeadline } from '../card/headline';
import { CardFormat, canvasToBlob, renderVictoryCard } from '../card/victoryCard';
import { IconCopy, IconDownload, IconFilm, IconReplay, IconShare } from './Icons';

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
  const draw = summary.winnerId == null;
  const canReplay = summary.winningTurn != null;

  useEffect(() => {
    let alive = true;
    let url = '';
    setCard(null);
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

  const caption = `${headline.text}. Think you can bank a better shot? ${pageUrl()} #LaserBounceArena`;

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

  const kicker = draw ? 'Draw' : won ? 'Victory' : 'Defeat';

  return (
    <div className="results-backdrop">
      <div className={`results ${draw ? 'is-draw' : won ? 'is-win' : 'is-loss'}`} role="dialog" aria-label={kicker}>
        <header className="res-head">
          <div className="res-kicker">{kicker}</div>
          <h2 className="res-title">{headline.text}</h2>
          {!summary.ranked && <p className="res-note">Unranked · ranked wins need two or more human players</p>}
        </header>

        <div className="res-body">
          <div className="res-card">
            <div className={`card-frame ${format}`}>
              {card ? <img src={card.url} alt={headline.text} className="card-img" /> : <div className="card-loading" />}
            </div>
            <div className="seg seg-small" role="radiogroup" aria-label="Card format">
              <button role="radio" aria-checked={format === 'portrait'} className={format === 'portrait' ? 'on' : ''} onClick={() => setFormat('portrait')}>
                Post 4:5
              </button>
              <button role="radio" aria-checked={format === 'story'} className={format === 'story' ? 'on' : ''} onClick={() => setFormat('story')}>
                Story 9:16
              </button>
            </div>
          </div>

          <div className="res-actions">
            <div className="row">
              <button className="btn btn-primary btn-big grow" onClick={() => controller.rematch()}>
                Play again
              </button>
              <button className="btn btn-secondary btn-big" disabled={!canReplay} onClick={() => controller.startReplay()}>
                <IconReplay size={20} /> Replay
              </button>
            </div>

            <div className="share">
              <div className="section-title">Share the moment</div>
              <button className="list-btn" disabled={!card} onClick={share}>
                <IconShare size={20} />
                <span>
                  <b>Share card</b>
                  <small>Send the image to any app</small>
                </span>
              </button>
              <button className="list-btn" disabled={!card} onClick={download}>
                <IconDownload size={20} />
                <span>
                  <b>Save image</b>
                  <small>PNG, ready to post</small>
                </span>
              </button>
              <button className="list-btn" onClick={copyCaption}>
                <IconCopy size={20} />
                <span>
                  <b>{copied ? 'Caption copied' : 'Copy caption'}</b>
                  <small>Headline, link and hashtag</small>
                </span>
              </button>
              <button
                className="list-btn"
                disabled={!canReplay}
                onClick={() => {
                  controller.setCleanMode(true);
                  controller.startReplay();
                }}
              >
                <IconFilm size={20} />
                <span>
                  <b>Record a clip</b>
                  <small>Hides the interface and loops the winning shot</small>
                </span>
              </button>
            </div>

            <button className="btn btn-ghost btn-block" onClick={() => controller.leaveMatch()}>
              Back to lobby
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
