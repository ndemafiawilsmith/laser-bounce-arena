import { countryName } from '../../shared/countries';
import { useGame } from '../game/useGame';
import { IS_OFFLINE } from '../net/socket';
import { Flag } from './Flag';

export function Leaderboard({ highlight }: { highlight?: string }) {
  const entries = useGame((s) => s.leaderboard);
  const max = Math.max(1, ...entries.map((e) => e.wins));
  return (
    <section className="panel leaderboard">
      <h2>
        <span className="live-dot" /> {IS_OFFLINE ? 'Your Country Record' : 'Global Country Leaderboard'}
      </h2>
      <p className="muted small">
        {IS_OFFLINE
          ? 'Offline demo: your wins vs bots, saved on this device.'
          : 'Total ranked wins (matches with 2+ humans). Updates live.'}
      </p>
      {entries.length === 0 ? (
        <p className="muted">
          {IS_OFFLINE ? 'Win a match to put your country on the board.' : 'No ranked wins yet — be the first to put your country on the board.'}
        </p>
      ) : (
        <ol className="lb-list">
          {entries.map((e, i) => (
            <li key={e.country} className={e.country === highlight ? 'me' : ''}>
              <span className="lb-rank">{i + 1}</span>
              <Flag code={e.country} size={20} />
              <span className="lb-name">{countryName(e.country)}</span>
              <span className="lb-bar">
                <span style={{ width: `${(e.wins / max) * 100}%` }} />
              </span>
              <span className="lb-wins">{e.wins}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
