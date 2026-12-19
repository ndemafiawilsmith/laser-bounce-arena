/**
 * Tiny procedural sound kit (WebAudio, no assets). Punchy cues make screen-recorded
 * clips land harder on TikTok/Reels, where most viewers watch with sound on.
 */
type Cue = 'tick' | 'lock' | 'turn' | 'start' | 'zap' | 'overcharge' | 'bounce' | 'hit' | 'ko' | 'clash' | 'charge' | 'win' | 'lose';

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private lastPlayed = new Map<Cue, number>();

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  /** Must be called from a user gesture on iOS/Safari. */
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, filterFreq: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(this.master!);
    src.start();
  }

  play(cue: Cue) {
    if (!this.ctx || this.muted) return;
    const now = performance.now();
    const minGap = cue === 'bounce' ? 45 : cue === 'tick' ? 30 : 0;
    if (now - (this.lastPlayed.get(cue) ?? 0) < minGap) return;
    this.lastPlayed.set(cue, now);
    switch (cue) {
      case 'tick':
        return this.tone(1400, 0.04, 'square', 0.05);
      case 'lock':
        this.tone(660, 0.06, 'square', 0.08);
        return this.tone(990, 0.08, 'square', 0.08, undefined, 0.06);
      case 'turn':
        return this.tone(520, 0.12, 'triangle', 0.12, 780);
      case 'start':
        this.tone(220, 0.3, 'sawtooth', 0.1, 880);
        return this.tone(440, 0.4, 'triangle', 0.12, 1320, 0.15);
      case 'zap':
        return this.tone(1800, 0.22, 'sawtooth', 0.07, 300);
      case 'overcharge':
        this.tone(90, 0.6, 'sawtooth', 0.18, 1600);
        return this.noise(0.5, 0.25, 3000);
      case 'charge':
        return this.tone(200, 0.25, 'sawtooth', 0.1, 1200);
      case 'bounce':
        return this.tone(2400 + Math.random() * 600, 0.05, 'sine', 0.06);
      case 'hit':
        this.noise(0.35, 0.5, 1800);
        return this.tone(160, 0.3, 'square', 0.15, 50);
      case 'ko':
        this.noise(0.8, 0.7, 1200);
        this.tone(120, 0.7, 'sawtooth', 0.2, 30);
        return this.tone(880, 0.5, 'triangle', 0.08, 220, 0.1);
      case 'clash':
        this.noise(0.15, 0.25, 6000);
        return this.tone(3000, 0.08, 'square', 0.05, 1500);
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.14, undefined, i * 0.12));
        return;
      case 'lose':
        [392, 330, 262].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.12, undefined, i * 0.16));
        return;
    }
  }
}

export const sfx = new Sfx();
