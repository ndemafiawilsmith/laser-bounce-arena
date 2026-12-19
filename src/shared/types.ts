// ---------- Grid primitives ----------

export interface Vec {
  x: number;
  y: number;
}

/** Cell contents. Players can only stand on EMPTY cells. */
export const Cell = {
  Empty: 0,
  /** Solid block: blocks movement and absorbs lasers. */
  Pillar: 1,
  /** Mirror running bottom-left → top-right: "/" */
  MirrorSlash: 2,
  /** Mirror running top-left → bottom-right: "\" */
  MirrorBack: 3,
} as const;
export type Cell = (typeof Cell)[keyof typeof Cell];

export interface Arena {
  w: number;
  h: number;
  /** Row-major cell grid, length w*h. */
  cells: Cell[];
  spawns: Vec[];
  seed: number;
}

/** Orthogonal moves (plus "stay" = null). */
export type MoveDir = 'N' | 'E' | 'S' | 'W';
/** Laser aim: 8 directions. */
export type AimDir = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export const MOVE_VECS: Record<MoveDir, Vec> = {
  N: { x: 0, y: -1 },
  E: { x: 1, y: 0 },
  S: { x: 0, y: 1 },
  W: { x: -1, y: 0 },
};

export const AIM_DIRS: AimDir[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const AIM_VECS: Record<AimDir, Vec> = {
  N: { x: 0, y: -1 },
  NE: { x: 1, y: -1 },
  E: { x: 1, y: 0 },
  SE: { x: 1, y: 1 },
  S: { x: 0, y: 1 },
  SW: { x: -1, y: 1 },
  W: { x: -1, y: 0 },
  NW: { x: -1, y: -1 },
};

// ---------- Players & plans ----------

export interface PlayerPublic {
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2, uppercase. */
  country: string;
  color: string;
  slot: number;
  isBot: boolean;
  pos: Vec;
  hp: number;
  alive: boolean;
  overchargeUsed: boolean;
  connected: boolean;
}

/** A player's secret plan for one turn. */
export interface Plan {
  move: MoveDir | null;
  aim: AimDir | null;
  overcharge: boolean;
}

// ---------- Turn resolution (what every client animates) ----------

export interface BeamPoint {
  x: number;
  y: number;
  /** Time in ticks since the laser phase began. */
  t: number;
  /** True for a ricochet point (wall or mirror). */
  bounce?: boolean;
}

export type BeamEnd =
  | 'hit' // struck a player
  | 'blocked' // ran into an opponent's laser trail
  | 'clash' // met another beam head-on in the same cell
  | 'absorbed' // hit a pillar
  | 'fizzle'; // ran out of length / bounces

export interface BeamResult {
  shooterId: string;
  overcharge: boolean;
  points: BeamPoint[];
  end: BeamEnd;
  endTick: number;
  bounces: number;
  hitPlayerId?: string;
}

export interface HitResult {
  shooterId: string;
  targetId: string;
  tick: number;
  damage: number;
  overcharge: boolean;
  beamIndex: number;
  /** True if this hit knocked the target out. */
  ko: boolean;
}

export interface MoveResult {
  id: string;
  from: Vec;
  to: Vec;
  /** Tried to move but was bumped back (collision or blocked cell). */
  bumped: boolean;
  /** Direction the player tried to move (for bump animation). */
  attempt: MoveDir | null;
}

export interface TurnResolution {
  turn: number;
  moves: MoveResult[];
  beams: BeamResult[];
  hits: HitResult[];
  /** HP of every player after the turn. */
  hp: Record<string, number>;
  eliminated: string[];
  suddenDeath: boolean;
  /** Last laser tick in this turn (for animation length). */
  maxTick: number;
  /** Total client animation duration in ms. */
  animMs: number;
}

// ---------- Match lifecycle ----------

export type MatchMode = 'quick' | 'bots' | 'private';
export type BotDifficulty = 'easy' | 'normal' | 'hard';

export type EndReason = 'knockout' | 'photo-finish' | 'timeout' | 'forfeit' | 'draw';

export interface MatchSummary {
  matchId: string;
  mode: MatchMode;
  winnerId: string | null;
  reason: EndReason;
  turns: number;
  durationMs: number;
  /** Turn number whose resolution contains the winning shot (for replay + victory card). */
  winningTurn: number | null;
  /** Index into that turn's beams of the decisive shot, if any. */
  winningBeam: number | null;
  players: PlayerPublic[];
  /** Order players were knocked out (first → last). */
  koOrder: string[];
  ranked: boolean;
}

export interface MatchStartPayload {
  matchId: string;
  mode: MatchMode;
  arena: Arena;
  players: PlayerPublic[];
  youId: string;
}

export interface TurnStartPayload {
  turn: number;
  /** Remaining planning time measured on the server at send time (clock-skew free). */
  remainingMs: number;
  totalMs: number;
  suddenDeath: boolean;
}

export interface MatchSyncPayload extends MatchStartPayload {
  turn: number;
  phase: 'planning' | 'resolving' | 'ended';
  remainingMs: number;
  history: TurnResolution[];
  summary: MatchSummary | null;
}

export interface LeaderboardEntry {
  country: string;
  wins: number;
  matches: number;
}

export interface LobbyStats {
  online: number;
  inQueue: number;
  liveMatches: number;
}

export interface RoomState {
  code: string;
  hostId: string;
  players: { id: string; name: string; country: string }[];
}

// ---------- Socket event maps ----------

export interface HelloPayload {
  sessionId: string;
  name: string;
  country: string;
}

export interface PlanPayload extends Plan {
  turn: number;
  locked: boolean;
}

export interface ClientToServer {
  hello: (p: HelloPayload, ack: (r: { ok: boolean; playerId: string; inMatch: boolean }) => void) => void;
  'queue:quick': () => void;
  'queue:bots': (p: { bots: number; difficulty: BotDifficulty }) => void;
  'queue:leave': () => void;
  'room:create': (ack: (r: { code: string }) => void) => void;
  'room:join': (p: { code: string }, ack: (r: { ok: boolean; error?: string }) => void) => void;
  'room:start': () => void;
  plan: (p: PlanPayload) => void;
  'match:leave': () => void;
  ping: (ack: (serverTime: number) => void) => void;
}

export interface ServerToClient {
  'lobby:stats': (s: LobbyStats) => void;
  leaderboard: (entries: LeaderboardEntry[]) => void;
  'queue:status': (s: { mode: MatchMode | null; waiting: number; startsInMs: number | null }) => void;
  'room:update': (r: RoomState | null) => void;
  'match:start': (p: MatchStartPayload) => void;
  'match:sync': (p: MatchSyncPayload) => void;
  'turn:start': (p: TurnStartPayload) => void;
  'turn:locked': (p: { turn: number; lockedIds: string[] }) => void;
  'turn:resolve': (r: TurnResolution) => void;
  'match:end': (s: MatchSummary) => void;
  'player:status': (p: { id: string; connected: boolean }) => void;
  notice: (msg: string) => void;
}
