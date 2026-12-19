import { useEffect, useMemo, useState } from 'react';
import { COUNTRY_CODES, countryName } from '../../shared/countries';
import { BotDifficulty } from '../../shared/types';
import { controller } from '../game/controller';
import { IS_OFFLINE } from '../net/socket';
import { useGame } from '../game/useGame';
import { Flag } from './Flag';
import { IconBot, IconGlobe, IconLink, IconUsers, LogoMark } from './Icons';
import { Leaderboard } from './Leaderboard';

function CountrySelect({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const options = useMemo(
    () => COUNTRY_CODES.map((c) => ({ c, n: countryName(c) })).sort((a, b) => a.n.localeCompare(b.n)),
    [],
  );
  return (
    <div className="select">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Your country">
        {options.map((o) => (
          <option key={o.c} value={o.c}>
            {o.n}
          </option>
        ))}
      </select>
      <svg className="select-chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden>
        <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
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
    <div className="card status-card">
      <div className="radar" aria-hidden>
        <span />
      </div>
      <div className="status-text">
        <h3>{startsIn != null ? `Starting in ${startsIn}` : 'Finding opponents'}</h3>
        <p>
          {queue.waiting} in queue · {waitedS}s
        </p>
        <p className="faint">No one around after 20 seconds? We'll fill the seats with bots.</p>
      </div>
      <button className="btn btn-ghost" onClick={() => controller.leaveQueue()}>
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
    <div className="card room-card">
      <div className="eyebrow">Private room</div>
      <div className="room-code" aria-label={`Room code ${room.code.split('').join(' ')}`}>
        {room.code.split('').map((ch, i) => (
          <span key={i}>{ch}</span>
        ))}
      </div>
      <button className="btn btn-secondary btn-block" onClick={copy}>
        <IconLink size={18} /> {copied ? 'Link copied' : 'Share invite link'}
      </button>
      <ul className="seats">
        {room.players.map((p) => (
          <li key={p.id}>
            <Flag code={p.country} size={20} />
            <span className="seat-name">{p.name}</span>
            {p.id === room.hostId && <span className="tag">Host</span>}
          </li>
        ))}
        {Array.from({ length: 4 - room.players.length }).map((_, i) => (
          <li key={`e${i}`} className="empty">
            <span className="seat-dot" />
            <span className="seat-name">Open seat</span>
          </li>
        ))}
      </ul>
      <div className="row">
        {isHost ? (
          <button className="btn btn-primary grow" onClick={() => controller.startRoom()}>
            {room.players.length < 2 ? 'Start with a bot' : `Start match · ${room.players.length} players`}
          </button>
        ) : (
          <span className="faint grow">Waiting for the host to start</span>
        )}
        <button className="btn btn-ghost" onClick={() => controller.leaveQueue()}>
          Leave
        </button>
      </div>
    </div>
  );
}

function HowTo() {
  return (
    <section className="card howto">
      <h2 className="section-title">How it works</h2>
      <ol className="steps">
        <li>
          <span className="step-n">1</span>
          <div>
            <b>Plan in secret</b>
            <p>Tap a highlighted tile to move. Drag anywhere to aim, at any angle. Then lock in.</p>
          </div>
        </li>
        <li>
          <span className="step-n">2</span>
          <div>
            <b>Everyone fires at once</b>
            <p>Lasers bounce off walls and mirrors at true angles. An opponent's trail blocks your beam.</p>
          </div>
        </li>
        <li>
          <span className="step-n">3</span>
          <div>
            <b>Two hits and you're out</b>
            <p>Overcharge once per match to cut through trails for a one-hit K.O. Sudden death from turn 7.</p>
          </div>
        </li>
      </ol>
      <p className="keys">
        <kbd>WASD</kbd> move <kbd>Q</kbd>
        <kbd>E</kbd> aim <kbd>O</kbd> overcharge <kbd>Space</kbd> lock in
      </p>
    </section>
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
      <header className="topbar">
        <div className="brand">
          <LogoMark size={34} />
          <div className="wordmark">
            Laser Bounce <span>Arena</span>
          </div>
        </div>
        <div className="presence">
          {IS_OFFLINE ? (
            <>
              <span className="dot dot-idle" /> Offline demo
            </>
          ) : (
            <>
              <span className="dot" /> {stats.online.toLocaleString()} online
            </>
          )}
        </div>
      </header>

      <main className="lobby-main">
        <section className="col-play">
          <div className="hero">
            <h1>
              Bank the shot.
              <br />
              Knock out a country.
            </h1>
            <p>Simultaneous turns for 2 to 4 players. Every match is over in under two minutes.</p>
          </div>

          <div className="card identity">
            <div className="id-flag">
              <Flag code={profile.country} size={54} />
            </div>
            <div className="id-fields">
              <label className="field">
                <span>Player name</span>
                <input
                  className="input"
                  placeholder="Your name"
                  maxLength={16}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => commitProfile({})}
                />
              </label>
              <label className="field">
                <span>Representing</span>
                <CountrySelect value={profile.country} onChange={(country) => commitProfile({ country })} />
              </label>
            </div>
          </div>

          {queue.mode ? (
            <QueuePanel />
          ) : room ? (
            <RoomPanel />
          ) : (
            <>
              <button
                className="btn btn-primary btn-hero"
                disabled={!connected || busy}
                onClick={() => {
                  commitProfile({});
                  controller.quickMatch();
                }}
              >
                <span className="btn-hero-main">Quick match</span>
                <span className="btn-hero-sub">
                  {IS_OFFLINE ? 'Play bots on this device' : `${stats.liveMatches} live now · matched worldwide`}
                </span>
              </button>

              <div className={`modes ${IS_OFFLINE ? 'single' : ''}`}>
                <div className="card mode">
                  <div className="mode-head">
                    <span className="mode-icon">
                      <IconBot size={20} />
                    </span>
                    <div>
                      <h3>Practice</h3>
                      <p>Starts instantly against bots</p>
                    </div>
                  </div>
                  <Segmented
                    label="Number of bots"
                    value={bots}
                    onChange={setBots}
                    options={[1, 2, 3].map((n) => ({ value: n, label: `${n} bot${n > 1 ? 's' : ''}` }))}
                  />
                  <Segmented
                    label="Difficulty"
                    value={difficulty}
                    onChange={setDifficulty}
                    options={(['easy', 'normal', 'hard'] as BotDifficulty[]).map((d) => ({
                      value: d,
                      label: d[0].toUpperCase() + d.slice(1),
                    }))}
                  />
                  <button
                    className="btn btn-secondary btn-block"
                    disabled={!connected || busy}
                    onClick={() => {
                      commitProfile({});
                      controller.botMatch(bots, difficulty);
                    }}
                  >
                    Start practice
                  </button>
                </div>

                {!IS_OFFLINE && (
                <div className="card mode">
                  <div className="mode-head">
                    <span className="mode-icon">
                      <IconUsers size={20} />
                    </span>
                    <div>
                      <h3>Private room</h3>
                      <p>Invite friends with a code</p>
                    </div>
                  </div>
                  <button
                    className="btn btn-secondary btn-block"
                    disabled={!connected}
                    onClick={() => {
                      commitProfile({});
                      controller.createRoom();
                    }}
                  >
                    Create room
                  </button>
                  <div className="join">
                    <input
                      className="input code-input"
                      placeholder="CODE"
                      aria-label="Room code"
                      maxLength={4}
                      value={code}
                      onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    />
                    <button
                      className="btn btn-ghost"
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
                )}
              </div>
            </>
          )}
        </section>

        <aside className="col-side">
          <Leaderboard highlight={profile.country} />
          <HowTo />
        </aside>
      </main>

      {!IS_OFFLINE && (
        <footer className="lobby-foot">
          <IconGlobe size={14} /> Every turn resolves on the server at the same moment for everyone, so a slow
          connection never costs you a shot.
        </footer>
      )}
    </div>
  );
}
