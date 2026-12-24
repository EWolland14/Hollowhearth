// Hollowhearth Stage 4 Web Audio Sound Synthesizer (short < 1s, non-looping cues, settings toggle).

export type SoundCueId =
  | 'hit'
  | 'miss_or_block'
  | 'heal'
  | 'arc_gain'
  | 'card_played'
  | 'pet_action'
  | 'monster_move'
  | 'monster_ambush'
  | 'beast_phase'
  | 'gamble_result';

export interface SoundCueSpec {
  id: SoundCueId;
  durationMs: number;
  loop: false;
  tones: Array<{ freqStart: number; freqEnd: number; delayMs: number; durationMs: number; type: OscillatorType; gain: number }>;
}

export const SOUND_CUES: Readonly<Record<SoundCueId, SoundCueSpec>> = {
  hit: {
    id: 'hit',
    durationMs: 240,
    loop: false,
    tones: [
      { freqStart: 190, freqEnd: 68, delayMs: 0, durationMs: 140, type: 'sawtooth', gain: 0.22 },
      { freqStart: 420, freqEnd: 160, delayMs: 20, durationMs: 120, type: 'triangle', gain: 0.14 }
    ]
  },
  miss_or_block: {
    id: 'miss_or_block',
    durationMs: 220,
    loop: false,
    tones: [
      { freqStart: 540, freqEnd: 380, delayMs: 0, durationMs: 110, type: 'square', gain: 0.1 },
      { freqStart: 320, freqEnd: 240, delayMs: 70, durationMs: 110, type: 'triangle', gain: 0.1 }
    ]
  },
  heal: {
    id: 'heal',
    durationMs: 420,
    loop: false,
    tones: [
      { freqStart: 440, freqEnd: 554, delayMs: 0, durationMs: 180, type: 'sine', gain: 0.14 },
      { freqStart: 554, freqEnd: 659, delayMs: 120, durationMs: 220, type: 'sine', gain: 0.14 }
    ]
  },
  arc_gain: {
    id: 'arc_gain',
    durationMs: 320,
    loop: false,
    tones: [
      { freqStart: 660, freqEnd: 880, delayMs: 0, durationMs: 120, type: 'triangle', gain: 0.15 },
      { freqStart: 880, freqEnd: 1175, delayMs: 90, durationMs: 160, type: 'sine', gain: 0.13 }
    ]
  },
  card_played: {
    id: 'card_played',
    durationMs: 190,
    loop: false,
    tones: [
      { freqStart: 300, freqEnd: 480, delayMs: 0, durationMs: 90, type: 'triangle', gain: 0.12 },
      { freqStart: 480, freqEnd: 620, delayMs: 55, durationMs: 100, type: 'sine', gain: 0.1 }
    ]
  },
  pet_action: {
    id: 'pet_action',
    durationMs: 280,
    loop: false,
    tones: [
      { freqStart: 580, freqEnd: 780, delayMs: 0, durationMs: 110, type: 'sine', gain: 0.13 },
      { freqStart: 780, freqEnd: 940, delayMs: 95, durationMs: 120, type: 'triangle', gain: 0.12 }
    ]
  },
  monster_move: {
    id: 'monster_move',
    durationMs: 210,
    loop: false,
    tones: [
      { freqStart: 125, freqEnd: 82, delayMs: 0, durationMs: 160, type: 'triangle', gain: 0.16 }
    ]
  },
  monster_ambush: {
    id: 'monster_ambush',
    durationMs: 420,
    loop: false,
    tones: [
      { freqStart: 220, freqEnd: 620, delayMs: 0, durationMs: 140, type: 'sawtooth', gain: 0.18 },
      { freqStart: 580, freqEnd: 140, delayMs: 110, durationMs: 240, type: 'sawtooth', gain: 0.2 }
    ]
  },
  beast_phase: {
    id: 'beast_phase',
    durationMs: 680,
    loop: false,
    tones: [
      { freqStart: 130, freqEnd: 58, delayMs: 0, durationMs: 480, type: 'sawtooth', gain: 0.24 },
      { freqStart: 98, freqEnd: 46, delayMs: 140, durationMs: 460, type: 'triangle', gain: 0.22 }
    ]
  },
  gamble_result: {
    id: 'gamble_result',
    durationMs: 380,
    loop: false,
    tones: [
      { freqStart: 392, freqEnd: 523, delayMs: 0, durationMs: 110, type: 'triangle', gain: 0.14 },
      { freqStart: 523, freqEnd: 659, delayMs: 100, durationMs: 120, type: 'triangle', gain: 0.14 },
      { freqStart: 659, freqEnd: 784, delayMs: 200, durationMs: 140, type: 'sine', gain: 0.14 }
    ]
  }
};

const STORAGE_SOUND_KEY = 'hollowhearth_sound_enabled_v1';

export class SoundManager {
  private enabled: boolean;
  private ctx: AudioContext | null = null;
  public playedHistory: SoundCueId[] = [];

  constructor(initialEnabled?: boolean) {
    if (typeof initialEnabled === 'boolean') {
      this.enabled = initialEnabled;
    } else {
      this.enabled = SoundManager.readStoredPreference();
    }
  }

  private static readStoredPreference(): boolean {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return true;
      const raw = window.localStorage.getItem(STORAGE_SOUND_KEY);
      if (raw === '0' || raw === 'false') return false;
      return true; // Sound is ON by default
    } catch {
      return true;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = Boolean(next);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_SOUND_KEY, this.enabled ? '1' : '0');
      }
    } catch {
      // ignore
    }
  }

  public toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public play(cueId: SoundCueId): boolean {
    if (!this.enabled) return false;
    const spec = SOUND_CUES[cueId];
    if (!spec) return false;
    this.playedHistory.push(cueId);
    if (this.playedHistory.length > 50) this.playedHistory.shift();

    const ctx = this.ensureContext();
    if (!ctx) return true; // headless / Node test mode records playback cleanly

    const now = ctx.currentTime;
    for (const t of spec.tones) {
      const start = now + t.delayMs / 1000;
      const dur = Math.min(0.95, t.durationMs / 1000);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freqStart, start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, t.freqEnd), start + dur);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(t.gain, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }
    return true;
  }
}
