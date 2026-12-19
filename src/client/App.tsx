import { useEffect, useState } from 'react';
import { controller } from './game/controller';
import { useGame } from './game/useGame';
import { Game } from './components/Game';
import { Lobby } from './components/Lobby';

export function App() {
  const inMatch = useGame((s) => !!s.match);
  const connected = useGame((s) => s.connected);
  const notice = useGame((s) => s.notice);
  const [visibleNotice, setVisibleNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    setVisibleNotice(notice.text);
    const t = setTimeout(() => setVisibleNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <>
      {inMatch ? <Game /> : <Lobby />}
      {!connected && <div className="conn-banner">Connecting to arena…</div>}
      {visibleNotice && (
        <div className="toast" onClick={() => setVisibleNotice(null)}>
          {visibleNotice}
        </div>
      )}
    </>
  );
}

// handy for debugging in devtools
(window as unknown as { lba: typeof controller }).lba = controller;
