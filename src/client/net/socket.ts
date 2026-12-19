import { io, Socket } from 'socket.io-client';
import { guessCountryFromLocale, isValidCountry } from '../../shared/countries';
import { ClientToServer, ServerToClient } from '../../shared/types';
import { LocalSocket } from './localServer';

export type GameSocket = Socket<ServerToClient, ClientToServer>;

const LS_SESSION = 'lba.session';
const LS_PROFILE = 'lba.profile';

export interface Profile {
  name: string;
  country: string;
}

export function getSessionId(): string {
  let id = localStorage.getItem(LS_SESSION);
  if (!id) {
    id = (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^a-zA-Z0-9-]/g, '');
    localStorage.setItem(LS_SESSION, id);
  }
  return id;
}

export function loadProfile(): Profile {
  try {
    const p = JSON.parse(localStorage.getItem(LS_PROFILE) ?? 'null') as Profile | null;
    if (p && typeof p.name === 'string' && isValidCountry(p.country)) return p;
  } catch {
    /* ignore */
  }
  return { name: '', country: guessCountryFromLocale(navigator.languages ?? [navigator.language]) };
}

export function saveProfile(p: Profile) {
  localStorage.setItem(LS_PROFILE, JSON.stringify(p));
}

/**
 * Offline mode: static builds (GitHub Pages) run matches in-browser against bots.
 * Enabled with VITE_OFFLINE=1 at build time, or ?offline in the URL.
 */
export const IS_OFFLINE =
  import.meta.env.VITE_OFFLINE === '1' || new URLSearchParams(location.search).has('offline');

/**
 * Same-origin connection (Vite proxies /socket.io in dev). WebSocket first, with polling
 * fallback and aggressive reconnection so flaky mobile links recover mid-match.
 */
export function createSocket(): GameSocket {
  if (IS_OFFLINE) return new LocalSocket() as unknown as GameSocket;
  const url = import.meta.env.VITE_SERVER_URL as string | undefined;
  return io(url ?? '/', {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
    timeout: 15000,
  });
}
