import { describe, expect, it } from 'vitest';
import { SOUND_CUES, SoundManager, type SoundCueId } from './sound.js';

describe('Hollowhearth Stage 4 — Sound System', () => {
  const requiredCues: SoundCueId[] = [
    'hit',
    'miss_or_block',
    'heal',
    'arc_gain',
    'card_played',
    'pet_action',
    'monster_move',
    'monster_ambush',
    'beast_phase',
    'gamble_result'
  ];

  it('defines a distinct short (< 1s), non-looping cue for every required game event', () => {
    for (const id of requiredCues) {
      const spec = SOUND_CUES[id];
      expect(spec).toBeDefined();
      expect(spec.durationMs).toBeGreaterThan(0);
      expect(spec.durationMs).toBeLessThan(1000);
      expect(spec.loop).toBe(false);
      expect(spec.tones.length).toBeGreaterThan(0);
    }
  });

  it('defaults to Sound ON and silences all playback when toggled OFF', () => {
    const sm = new SoundManager();
    expect(sm.isEnabled()).toBe(true);
    expect(sm.play('hit')).toBe(true);
    expect(sm.playedHistory).toContain('hit');

    sm.toggle();
    expect(sm.isEnabled()).toBe(false);
    expect(sm.play('beast_phase')).toBe(false);
    expect(sm.playedHistory).not.toContain('beast_phase');

    sm.setEnabled(true);
    expect(sm.isEnabled()).toBe(true);
    expect(sm.play('gamble_result')).toBe(true);
    expect(sm.playedHistory).toContain('gamble_result');
  });
});
