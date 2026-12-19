import fs from 'node:fs';
import path from 'node:path';
import { LeaderboardEntry } from '../shared/types';

/**
 * Country leaderboard persisted to a JSON file with debounced atomic writes.
 * Good enough for a single VPS; swap for Redis/Postgres when you scale horizontally.
 */
export class Leaderboard {
  private data = new Map<string, LeaderboardEntry>();
  private saveTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<() => void>();

  constructor(private file: string) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as LeaderboardEntry[];
      for (const e of raw) this.data.set(e.country, { country: e.country, wins: e.wins | 0, matches: e.matches | 0 });
      console.log(`[leaderboard] loaded ${this.data.size} countries from ${file}`);
    } catch {
      console.log(`[leaderboard] starting fresh (${file})`);
    }
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  recordMatch(participantCountries: string[], winnerCountry: string | null) {
    for (const c of new Set(participantCountries)) this.entry(c).matches++;
    if (winnerCountry) this.entry(winnerCountry).wins++;
    this.scheduleSave();
    for (const fn of this.listeners) fn();
  }

  top(limit = 25): LeaderboardEntry[] {
    return [...this.data.values()]
      .sort((a, b) => b.wins - a.wins || a.matches - b.matches || a.country.localeCompare(b.country))
      .slice(0, limit);
  }

  private entry(country: string) {
    let e = this.data.get(country);
    if (!e) {
      e = { country, wins: 0, matches: 0 };
      this.data.set(country, e);
    }
    return e;
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 2000);
  }

  flush() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...this.data.values()]));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[leaderboard] save failed', err);
    }
  }
}
