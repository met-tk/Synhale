import { describe, it, expect } from 'vitest';
import {
  WAVETABLE_DEFINITIONS,
  computeWavetableTimeDomain
} from '../../../src/audio/dsp/wavetableData';

describe('Wavetable Waveform Preview System', () => {
  it('places basic waveforms at the forefront (Sinusoid, Triangle, Square, Sawtooth)', () => {
    expect(WAVETABLE_DEFINITIONS[0].name).toBe('Pure Sinusoid');
    expect(WAVETABLE_DEFINITIONS[1].name).toBe('Pure Triangle');
    expect(WAVETABLE_DEFINITIONS[2].name).toBe('Pure Square');
    expect(WAVETABLE_DEFINITIONS[3].name).toBe('Pure Sawtooth');

    expect(WAVETABLE_DEFINITIONS[0].category).toBe('Pure Roots');
    expect(WAVETABLE_DEFINITIONS[1].category).toBe('Pure Roots');
    expect(WAVETABLE_DEFINITIONS[2].category).toBe('Pure Roots');
    expect(WAVETABLE_DEFINITIONS[3].category).toBe('Pure Roots');
  });

  it('computes normalized time domain points for wavetable slice', () => {
    const points = computeWavetableTimeDomain(0, 0, 1.0, 32);
    expect(points).toHaveLength(32);

    let maxVal = 0;
    for (const p of points) {
      if (Math.abs(p) > maxVal) maxVal = Math.abs(p);
    }
    // Normalization ensures peak within [0.9, 0.96]
    expect(maxVal).toBeLessThanOrEqual(0.96);
    expect(maxVal).toBeGreaterThan(0.8);
  });

  it('clamps out-of-bounds slice indices without crashing', () => {
    expect(computeWavetableTimeDomain(-1, 0, 1.0, 32)).toHaveLength(32);
    expect(computeWavetableTimeDomain(999, 0, 1.0, 32)).toHaveLength(32);
  });
});
