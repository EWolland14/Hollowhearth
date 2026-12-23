// M9 / Section 22: Atmospheric Audio Manager for Hollowhearth.
// Uses warm filtered hearth crackle and subtle low-passed ambient drone pads (no harsh oscillators).
// TODO(TBD): Swap procedural ambience with final recorded studio music and SFX assets when supplied.

import type { UserSettings } from './settings';

export type MusicMood = 'silent' | 'campfire' | 'exploration' | 'boss';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private settings: UserSettings;
  private mood: MusicMood = 'silent';

  private droneOscs: OscillatorNode[] = [];
  private droneFilter: BiquadFilterNode | null = null;
  private crackleTimer: number | null = null;

  constructor(settings: UserSettings) {
    this.settings = settings;
  }

  public unlock(): void {
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applyVolumes();

      if (this.mood !== 'silent') {
        this.startMoodAudio(this.mood);
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public updateSettings(settings: UserSettings): void {
    this.settings = settings;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.soundVolume, now, 0.12);
    // Keep background ambience very warm, subtle, and non-fatiguing
    this.musicGain.gain.setTargetAtTime(this.settings.musicVolume * 0.085, now, 0.25);
    this.sfxGain.gain.setTargetAtTime(this.settings.effectsVolume * 0.22, now, 0.06);
  }

  public setMusicMood(mood: MusicMood): void {
    if (this.mood === mood) return;
    this.mood = mood;
    if (this.ctx) {
      this.startMoodAudio(mood);
    }
  }

  private stopAmbient(): void {
    for (const o of this.droneOscs) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // ignore
      }
    }
    this.droneOscs = [];
    if (this.droneFilter) {
      try {
        this.droneFilter.disconnect();
      } catch {
        // ignore
      }
      this.droneFilter = null;
    }
    if (this.crackleTimer !== null) {
      window.clearInterval(this.crackleTimer);
      this.crackleTimer = null;
    }
  }

  private startMoodAudio(mood: MusicMood): void {
    this.stopAmbient();
    if (!this.ctx || !this.musicGain || mood === 'silent') return;

    // Warm low-passed cello-like sine fifth drone (gentle, cinematic, zero harsh buzzing)
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = mood === 'boss' ? 320 : 240;
    filter.connect(this.musicGain);
    this.droneFilter = filter;

    const chord =
      mood === 'campfire'
        ? [73.42, 110.0, 146.83] // Warm open D5
        : mood === 'exploration'
          ? [65.41, 98.0, 146.83] // Mystical Csus2
          : [55.0, 82.41, 116.54]; // Deep ominous A diminished drone

    for (const freq of chord) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.22;
      osc.connect(gain);
      gain.connect(filter);
      osc.start();
      this.droneOscs.push(osc);
    }

    // Soft organic campfire ember crackle in campfire & exploration moods
    if (mood === 'campfire' || mood === 'exploration') {
      this.crackleTimer = window.setInterval(() => {
        if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;
        if (Math.random() > 0.55) return;
        this.playSoftCrackle();
      }, 360);
    }
  }

  private playSoftCrackle(): void {
    if (!this.ctx || !this.musicGain) return;
    const len = Math.floor(this.ctx.sampleRate * 0.025);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400 + Math.random() * 1400;
    const g = this.ctx.createGain();
    g.gain.value = 0.14 + Math.random() * 0.14;
    src.connect(bp);
    bp.connect(g);
    g.connect(this.musicGain);
    src.start();
  }

  public playSfx(kind: 'click' | 'explore' | 'combat' | 'build' | 'major' | 'error'): void {
    if (!this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    filter.type = 'lowpass';
    filter.frequency.value = 1100;

    if (kind === 'combat') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.18);
    } else if (kind === 'explore') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(293.66, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.22);
    } else if (kind === 'build') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(130, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
    } else if (kind === 'major') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(110, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.55);
    } else if (kind === 'error') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(185, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.15);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(390, now + 0.055);
    }

    env.gain.setValueAtTime(0.001, now);
    env.gain.exponentialRampToValueAtTime(0.45, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, now + (kind === 'major' ? 0.58 : 0.2));

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.62);
  }
}
