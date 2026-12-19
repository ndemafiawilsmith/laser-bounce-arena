/**
 * Tunables shared by server (authoritative) and client (animation timing / previews).
 * Matches are designed to finish in < 2 minutes:
 *   ~8s planning + ~2–3s animation per turn, max 10 turns, sudden death from turn 7.
 */
export const GRID_W = 11;
export const GRID_H = 11;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

export const MAX_HP = 2;
export const MAX_TURNS = 10;
/** From this turn on, every normal hit is a knockout. */
export const SUDDEN_DEATH_TURN = 7;

export const PLAN_MS = 8000;
export const FIRST_TURN_PLAN_MS = 10000;
/** Extra server-side window for plans that were sent in time but arrive late (high RTT links). */
export const NETWORK_GRACE_MS = 600;

export const LASER = {
  maxBounces: 5,
  maxLength: 36,
} as const;

export const OVERCHARGE = {
  maxBounces: 8,
  maxLength: 60,
} as const;

/** Animation timing — the server uses these to know how long clients spend animating a turn. */
export const ANIM = {
  moveMs: 380,
  tickMs: 42,
  tailMs: 1100,
  /** Small pause before the next planning phase so players can read the result. */
  interTurnMs: 250,
} as const;

/** Quick match: once 2+ players are queued, wait this long for more before starting. */
export const QUICK_FILL_MS = 6000;
/** Quick match: if a player waits alone this long, a bot is added so nobody is stuck. */
export const QUICK_BOT_FALLBACK_MS = 20000;
/** Disconnected players are piloted by a bot; after this long they forfeit. */
export const RECONNECT_WINDOW_MS = 45000;

export const PLAYER_COLORS = ['#3A7BFF', '#FF5247', '#14A874', '#9D6BFF'] as const;
