/**
 * Raise quiet speech to a steady level without turning noise into speech
 * and without letting the signal clip.
 */

export const GAIN_TARGET_RMS = 0.08;
export const GAIN_CEILING = 0.95;
export const GAIN_MAX = 12;
export const GAIN_NOISE_RMS = 0.007;

export function sampleStats(samples) {
  let sum = 0;
  let peak = 0;
  const list = samples || [];
  for (let index = 0; index < list.length; index += 1) {
    const value = list[index];
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
    sum += value * value;
  }
  return {
    rms: list.length ? Math.sqrt(sum / list.length) : 0,
    peak,
  };
}

/**
 * Quiet speech is boosted toward the target. Silence and fan noise under
 * the noise floor stay at unity. A peak that would pass the ceiling
 * reduces the gain instead.
 */
export function gainForLevel(rms, peak, {
  targetRms = GAIN_TARGET_RMS,
  ceiling = GAIN_CEILING,
  maxGain = GAIN_MAX,
  noiseRms = GAIN_NOISE_RMS,
} = {}) {
  const level = Number(rms) || 0;
  const top = Number(peak) || 0;
  if (level <= noiseRms) return 1;
  const toward = targetRms / level;
  const headroom = top > 0 ? ceiling / top : maxGain;
  const wanted = Math.min(Math.max(toward, 1), headroom, maxGain);
  return wanted;
}

export function applyGain(samples, gain, ceiling = GAIN_CEILING) {
  const output = new Float32Array(samples?.length || 0);
  const scale = Number(gain) || 1;
  for (let index = 0; index < output.length; index += 1) {
    let value = samples[index] * scale;
    if (value > ceiling) value = ceiling;
    if (value < -ceiling) value = -ceiling;
    output[index] = value;
  }
  return output;
}

export function createAutoGain(options = {}) {
  let targetRms = options.targetRms ?? GAIN_TARGET_RMS;
  return {
    setTarget(value) {
      const number = Number(value);
      if (Number.isFinite(number) && number > 0) targetRms = number;
    },
    apply(samples) {
      const { rms, peak } = sampleStats(samples);
      const gain = gainForLevel(rms, peak, { ...options, targetRms });
      return applyGain(samples, gain, options.ceiling ?? GAIN_CEILING);
    },
  };
}
