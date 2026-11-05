/** Fade only the splice edges; arbitrary recording endpoints need not share a zero crossing. */
export function fadeLoopBoundary(data: Float32Array, sampleRate: number): void {
  const fadeSamples = Math.min(Math.max(1, Math.floor(sampleRate * 0.005)), Math.floor(data.length / 2));
  for (let i = 0; i < fadeSamples; i++) {
    const gain = i / fadeSamples;
    data[i] *= gain;
    data[data.length - 1 - i] *= gain;
  }
}
