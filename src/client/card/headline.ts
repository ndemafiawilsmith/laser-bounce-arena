import { headlineName, headlineNameStart } from '../../shared/countries';
import { BeamResult, MatchSummary, PlayerPublic, TurnResolution } from '../../shared/types';

export interface HeadlinePart {
  text: string;
  color: string | null;
}

export interface Headline {
  parts: HeadlinePart[];
  text: string;
  winner: PlayerPublic | null;
  losers: PlayerPublic[];
  shot: BeamResult | null;
  chips: string[];
  vsCpu: boolean;
}

function joinList(items: HeadlinePart[]): HeadlinePart[] {
  const out: HeadlinePart[] = [];
  items.forEach((it, i) => {
    if (i > 0) out.push({ text: i === items.length - 1 ? ' & ' : ', ', color: null });
    out.push(it);
  });
  return out;
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * "Nigeria just knocked out the USA in 3 rounds" — country-vs-country framing is the
 * viral hook. Falls back to player names when countries collide.
 */
export function buildHeadline(summary: MatchSummary, history: TurnResolution[]): Headline {
  const winner = summary.players.find((p) => p.id === summary.winnerId) ?? null;
  const losers = summary.players.filter((p) => p.id !== summary.winnerId);
  const rounds = `${summary.turns} round${summary.turns === 1 ? '' : 's'}`;
  const vsCpu = summary.players.some((p) => p.isBot);

  const res = summary.winningTurn != null ? history.find((r) => r.turn === summary.winningTurn) : undefined;
  const shot = res && summary.winningBeam != null ? (res.beams[summary.winningBeam] ?? null) : null;

  const selfKo = !!shot && shot.end === 'hit' && shot.hitPlayerId === shot.shooterId;
  const chips: string[] = [];
  if (shot) {
    if (selfKo) chips.push('🤦 SELF K.O.');
    else {
      if (shot.overcharge) chips.push('⚡ OVERCHARGE KO');
      chips.push(shot.bounces > 0 ? `${shot.bounces}-BOUNCE BANK SHOT` : 'DIRECT HIT');
    }
  }
  if (summary.reason === 'photo-finish') chips.push('PHOTO FINISH');
  chips.push(`TURN ${summary.turns}`, formatDuration(summary.durationMs));

  if (!winner) {
    const names = joinList(summary.players.map((p) => ({ text: headlineNameStart(p.country), color: p.color })));
    const parts = [...names, { text: ` fought to a draw in ${rounds}`, color: null }];
    return { parts, text: parts.map((p) => p.text).join(''), winner, losers, shot, chips, vsCpu };
  }

  const clash = losers.some((l) => l.country === winner.country);
  const winLabel = clash ? winner.name : headlineNameStart(winner.country);
  const seen = new Set<string>();
  const loserParts: HeadlinePart[] = [];
  for (const l of losers) {
    const label = l.country === winner.country ? l.name : headlineName(l.country);
    if (seen.has(label)) continue;
    seen.add(label);
    loserParts.push({ text: label, color: l.color });
  }

  const winnerLandedIt = !!shot && shot.shooterId === winner.id && !selfKo;
  const verb =
    (summary.reason === 'knockout' || summary.reason === 'photo-finish') && winnerLandedIt
      ? ' just knocked out '
      : ' just outlasted ';
  const parts: HeadlinePart[] = [
    { text: winLabel, color: winner.color },
    { text: verb, color: null },
    ...joinList(loserParts),
    { text: ` in ${rounds}`, color: null },
  ];
  return { parts, text: parts.map((p) => p.text).join(''), winner, losers, shot, chips, vsCpu };
}
