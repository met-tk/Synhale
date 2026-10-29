import { describe, it, expect } from 'vitest';
import {
  getStageBadgeText,
  formatCountdown,
  getLedGlow
} from '../../../src/visuals/statusCapsule';
import type { BreathStage } from '../../../src/types';

describe('StatusCapsule Unit Tests', () => {
  const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

  describe('Mathematical & String Utilities', () => {
    it('maps all 4 BreathStage enum values to uppercase text with zero emojis', () => {
      const stages: BreathStage[] = ['inhale', 'holdIn', 'exhale', 'holdOut'];
      const expected = ['INHALE', 'HOLD IN', 'EXHALE', 'HOLD OUT'];

      stages.forEach((stage, idx) => {
        const text = getStageBadgeText(stage);
        expect(text).toBe(expected[idx]);
        expect(EMOJI_REGEX.test(text)).toBe(false);
      });

      expect(getStageBadgeText('unknown' as BreathStage)).toBe('STANDBY');
    });

    it('formats countdown numbers to 1 decimal place with boundary protection', () => {
      expect(formatCountdown(4.23)).toBe('4.2s');
      expect(formatCountdown(0.05)).toBe('0.1s');
      expect(formatCountdown(0.0)).toBe('0.0s');
      expect(formatCountdown(-0.5)).toBe('0.0s');
      expect(formatCountdown(-10.2)).toBe('0.0s');
      expect(formatCountdown(99.99)).toBe('100.0s');
    });

    it('calculates LED glow opacity across stages with 0.15 - 1.0 clamping', () => {
      // Inhale: 0.2 -> 1.0
      expect(getLedGlow('inhale', 0.0)).toBeCloseTo(0.2, 2);
      expect(getLedGlow('inhale', 0.5)).toBeCloseTo(0.6, 2);
      expect(getLedGlow('inhale', 1.0)).toBeCloseTo(1.0, 2);

      // Hold In: 1.0
      expect(getLedGlow('holdIn', 0.0)).toBe(1.0);
      expect(getLedGlow('holdIn', 0.5)).toBe(1.0);
      expect(getLedGlow('holdIn', 1.0)).toBe(1.0);

      // Exhale: 1.0 -> 0.25
      expect(getLedGlow('exhale', 0.0)).toBeCloseTo(1.0, 2);
      expect(getLedGlow('exhale', 0.5)).toBeCloseTo(0.625, 2);
      expect(getLedGlow('exhale', 1.0)).toBeCloseTo(0.25, 2);

      // Hold Out: 0.15
      expect(getLedGlow('holdOut', 0.0)).toBe(0.15);
      expect(getLedGlow('holdOut', 0.5)).toBe(0.15);
      expect(getLedGlow('holdOut', 1.0)).toBe(0.15);

      // Out of bounds progress clamping
      expect(getLedGlow('inhale', -0.5)).toBeCloseTo(0.2, 2);
      expect(getLedGlow('inhale', 1.5)).toBeCloseTo(1.0, 2);
    });
  });

});
