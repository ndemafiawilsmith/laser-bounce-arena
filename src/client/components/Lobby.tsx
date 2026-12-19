import { useEffect, useMemo, useState } from 'react';
import { COUNTRY_CODES, countryName } from '../../shared/countries';
import { BotDifficulty } from '../../shared/types';
import { controller } from '../game/controller';
import { IS_OFFLINE } from '../net/socket';
import { useGame } from '../game/useGame';
import { Flag } from './Flag';
import { Leaderboard } from './Leaderboard';

function CountrySelect({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const options = useMemo(
    () => COUNTRY_CODES.map((c) => ({ c, n: countryName(c) })).sort((a, b) => a.n.localeCompare(b.n)),
    [],
  );
  return (
    <label className="country-select">
      <Flag code={value} size={22} />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Your country">
        {options.map((o) => (
          <option key={o.c} value={o.c}>
            {o.n}
          </option>
        ))}
      </select>
    </label>
  );
}

function QueuePanel() {
  const queue = useGame((s) => s.queue);
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 250);
    return () => clearInterval(t);
  }, []);
  if (!queue.mode) return null;
  const waitedS = Math.floor((Date.now() - queue.since) / 1000);
  const startsIn = queue.startsAt ? Math.max(0, Math.ceil((queue.startsAt - performance.now()) / 1000)) : null;
  return (
    <div className="panel queue-panel">
      <div className="radar" />
      <h3>Finding rivals worldwide…</h3>
      <p>
        {queue.waiting} player{queue.waiting === 1 ? '' : 's'} in queue · {waitedS}s
        {startsIn != null && <> · starting in {startsIn}s</>}
      </p>
      <p className="muted small">If nobody shows up in 20s we'll match you with a bot.</p>
      <button className="btn ghost" onClick={() => controller.leaveQueue()}>
        Cancel
      </button>
    </div>
  );
}

function RoomPanel() {
  const room = useGame((s) => s.room);
  const playerId = useGame((s) => s.playerId);
  const [copied, setCopied] = useState(false);
  if (!room) return null;
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  const isHost = room.hostId === playerId;
  const copy = async () => {
    try {
      if (navigator.share && /Mobi/i.test(navigator.userAgent)) {
        await navigator.share({ title: 'Laser Bounce Arena', text: `Join my Laser Bounce Arena room ${room.code}`, url: link });
      } else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    } catch {
      /* cancelled */
    }
  };
  return (
    <div className="panel room-panel">
      <div className="muted small">PRIVATE ROOM</div>
      <div className="room-code">{room.code}</div>
      <button className="btn ghost small" onClick={copy}>
        {copied ? 'Link copied!' : 'Share invite link'}
      </button>
      <ul className="room-members">
        {room.players.map((p) => (
          <li key={p.id}>
            <Flag code={p.country} size={18} /> {p.name}
            {p.id === room.hostId && <span className="tag">HOST</span>}
          </li>
        ))}
        {Array.from({ length: 4 - room.players.length }).map((_, i) => (
          <li key={`e${i}`} className="muted">
            waiting for player…
          </li>
        ))}
      </ul>
      <div className="row">
        {isHost ? (
          <button className="btn primary" onClick={() => controller.startRoom()}>
            {room.players.length < 2 ? 'Start with a bot' : `Start match (${room.players.length})`}
          </button>
        ) : (
          <span className="muted">Waiting for host to start…</span>
        )}
        <button className="btn ghost" onClick={() => controller.leaveQueue()}>
          Leave
        </button>
      </div>
    </div>
  );
}

export function Lobby() {
  const profile = useGame((s) => s.profile);
  const stats = useGame((s) => s.stats);
  const queue = useGame((s) => s.queue);
  const room = useGame((s) => s.room);
  const connected = useGame((s) => s.connected);
  const [name, setName] = useState(profile.name);
  const [bots, setBots] = useState(1);
  const [difficulty, setDifficulty] = useState<BotDifficulty>('normal');
  const [code, setCode] = useState('');
  const busy = !!queue.mode || !!room;

  const commitProfile = (patch: Partial<typeof profile>) => controller.setProfile({ ...profile, name, ...patch });

  return (
    <div className="lobby">
      <header className="lobby-header">
        <h1 className="logo">
          <span>LASER</span> <span>BOUNCE</span> <span>ARENA</span>
        </h1>
        <p className="tagline">Bank your shot. Knock out a country. Every turn is simultaneous — no lag, no excuses.</p>
        {IS_OFFLINE && (
          <div className="offline-note">
            Offline demo build — matches run in your browser against bots. Online multiplayer, private rooms and the
            global leaderboard need the game server.
          </div>
        )}
        <div className="live-stats">
          <span className="live-dot" /> {stats.online} online · {stats.liveMatches} live matches
        </div>
      </header>

      <main className="lobby-grid">
        <section className="panel profile-panel">
          <h2>Represent</h2>
          <div className="profile-row">
            <input
              className="input"
              placeholder="Your name"
              maxLength={16}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => commitProfile({})}
            />
            <CountrySelect value={profile.country} onChange={(country) => commitProfile({ country })} />
          </div>

          {queue.mode ? (
            <QueuePanel />
          ) : room ? (
            <RoomPanel />
          ) : (
            <>
              <button
                className="btn primary big"
                disabled={!connected || busy}
                onClick={() => {
                  commitProfile({});
                  controller.quickMatch();
                }}
              >
                ⚡ Quick Match
              </button>

              <div className="sub-panel">
                <div className="sub-title">Practice vs Bots — start instantly</div>
                <div className="seg">
                  {[1, 2, 3].map((n) => (
                    <button key={n} className={bots === n ? 'on' : ''} onClick={() => setBots(n)}>
                      {n} bot{n > 1 ? 's' : ''}
                    </button>
                  ))}
                </div>
                <div className="seg">
                  {(['easy', 'normal', 'hard'] as BotDifficulty[]).map((d) => (
                    <button key={d} className={difficulty === d ? 'on' : ''} onClick={() => setDifficulty(d)}>
                      {d}
                    </button>
                  ))}
                </div>
                <button
                  className="btn secondary"
                  disabled={!connected || busy}
                  onClick={() => {
                    commitProfile({});
                    controller.botMatch(bots, difficulty);
                  }}
                >
                  🤖 Play vs Bots
                </button>
              </div>

              <div className="sub-panel">
                <div className="sub-title">Private room — challenge a friend anywhere</div>
                <div className="row">
                  <button
                    className="btn ghost"
                    disabled={!connected}
                    onClick={() => {
                      commitProfile({});
                      controller.createRoom();
                    }}
                  >
                    Create room
                  </button>
                  <input
                    className="input code-input"
                    placeholder="CODE"
                    maxLength={4}
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                  />
                  <button
                    className="btn ghost"
                    disabled={!connected || code.length !== 4}
                    onClick={() => {
                      commitProfile({});
                      controller.joinRoom(code);
                    }}
                  >
                    Join
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        <Leaderboard highlight={profile.country} />

        <section className="panel howto">
          <h2>How to play</h2>
          <ol>
            <li>
              <b>Every turn, everyone plans in secret</b> — tap an adjacent tile to move, tap/drag anywhere else to aim.
            </li>
            <li>
              <b>Lock in.</b> When everyone locks (or the timer ends) the server resolves all moves and lasers at once.
            </li>
            <li>
              Lasers <b>ricochet</b> off walls and mirrors. Opponent laser trails <b>block</b> your beam. 2 hits = KO.
            </li>
            <li>
              <b>⚡ Overcharge</b> (once per match): slices through laser trails — any hit is an instant knockout.
            </li>
            <li>
              From turn 7 it's <b>sudden death</b>: every hit is a KO. Matches end in under 2 minutes.
            </li>
          </ol>
          <p className="muted small">Keys: WASD/arrows move · Q/E rotate aim · O overcharge · Space lock in</p>
        </section>
      </main>
    </div>
  );
}
