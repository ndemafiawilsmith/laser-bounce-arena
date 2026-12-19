import { countryName } from '../../shared/countries';
import { useGame } from '../game/useGame';
import { IS_OFFLINE } from '../net/socket';
import { Flag } from './Flag';

export function Leaderboard({ highlight }: { highlight?: string }) {
  const entries = useGame((s) => s.leaderboard);
  const max = Math.max(1, ...entries.map((e) => e.wins));
  return (
    <section className="card leaderboard">
      <div className="section-head">
        <h2 className="section-title">{IS_OFFLINE ? 'Your record' : 'World rankings'}</h2>
        {!IS_OFFLINE && (
          <span className="live">
            <span className="dot" /> Live
          </span>
        )}
      </div>
      <p className="section-sub">
        {IS_OFFLINE ? 'Wins against bots, saved on this device.' : 'Country wins in ranked matches (2+ humans).'}
      </p>
      {entries.length === 0 ? (
        <div className="empty-state">
          <Flag code={highlight ?? 'UN'} size={28} />
          <p>{IS_OFFLINE ? 'Win a match to put your country on the board.' : 'No ranked wins yet. Put your country on the board first.'}</p>
        </div>
      ) : (
        <ol className="lb">
          {entries.map((e, i) => (
            <li key={e.country} className={`${e.country === highlight ? 'me' : ''} ${i < 3 ? `top top${i + 1}` : ''}`}>
              <span className="lb-rank">{i + 1}</span>
              <Flag code={e.country} size={22} />
              <span className="lb-name">{countryName(e.country)}</span>
              <span className="lb-bar" aria-hidden>
                <span style={{ width: `${(e.wins / max) * 100}%` }} />
              </span>
              <span className="lb-wins">{e.wins.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
