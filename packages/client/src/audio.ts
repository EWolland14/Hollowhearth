// M9 / Section 22: Audio manager with independent Sound/Music/Effects sliders & Exploration vs Boss Fight music shift.
// TODO(TBD): Replace synthesized placeholder loops and SFX with final designer sound/music/VO assets.

import type { UserSettings } from './settings';

export type MusicMood = 'silent' | 'campfire' | 'exploration' | 'boss';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private settings: UserSettings;
  private mood: MusicMood = 'silent';
  private loopTimer: number | null = null;
  private step = 0;

  constructor(settings: UserSettings) {
    this.settings = settings;
  }

  public unlock(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain.connect(this.ctx.destination);
      this.sfxGain.connect(this.ctx.destination);
      this.applyVolumes();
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
    if (!this.ctx || !this.musicGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.musicGain.gain.setTargetAtTime(this.settings.soundVolume * this.settings.musicVolume * 0.14, now, 0.1);
    this.sfxGain.gain.setTargetAtTime(this.settings.soundVolume * this.settings.effectsVolume * 0.35, now, 0.05);
  }

  public setMusicMood(mood: MusicMood): void {
    if (this.mood === mood) return;
    this.mood = mood;
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (mood === 'silent') return;

    const tempoMs = mood === 'boss' ? 420 : mood === 'exploration' ? 760 : 980;
    this.loopTimer = window.setInterval(() => this.playMusicNote(), tempoMs);
  }

  private playMusicNote(): void {
    if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;
    // Distinct scales: Campfire (warm D major), Exploration (mystical D Dorian), Boss (intense D Phrygian)
    const scales: Record<Exclude<MusicMood, 'silent'>, number[]> = {
      campfire: [146.83, 185.0, 220.0, 293.66, 220.0, 185.0],
      exploration: [146.83, 174.61, 220.0, 246.94, 261.63, 220.0],
      boss: [110.0, 116.54, 146.83, 155.56, 116.54, 110.0, 174.61, 146.83]
    };
    if (this.mood === 'silent') return;
    const notes = scales[this.mood];
    const freq = notes[this.step % notes.length];
    this.step += 1;

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = this.mood === 'boss' ? 'sawtooth' : 'triangle';
    osc.frequency.value = freq;

    const now = this.ctx.currentTime;
    env.gain.setValueAtTime(0.001, now);
    env.gain.exponentialRampToValueAtTime(0.45, now + 0.06);
    env.gain.exponentialRampToValueAtTime(0.001, now + (this.mood === 'boss' ? 0.35 : 0.65));

    osc.connect(env);
    env.connect(this.musicGain);
    osc.start(now);
    osc.stop(now + 0.7);
  }

  public playSfx(kind: 'click' | 'explore' | 'combat' | 'build' | 'major' | 'error'): void {
    if (!this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();

    if (kind === 'combat') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.18);
    } else if (kind === 'explore') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.22);
    } else if (kind === 'build') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.setValueAtTime(270, now + 0.08);
    } else if (kind === 'major') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.45);
    } else if (kind === 'error') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.setValueAtTime(120, now + 0.09);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(360, now + 0.07);
    }

    env.gain.setValueAtTime(0.001, now);
    env.gain.exponentialRampToValueAtTime(0.6, now + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, now + (kind === 'major' ? 0.48 : 0.22));

    osc.connect(env);
    env.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.5);
  }
}
