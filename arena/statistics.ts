export type NoiseLevel = "low" | "moderate" | "high";

export interface SampleSummary {
  mean: number;
  median: number;
  stddev: number;
  p95: number;
  mad: number;
  cvPercent: number;
  noise: NoiseLevel;
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

/** Summarize samples with population deviation and nearest-rank P95. */
export function summarizeSamples(
  values: number[], moderateNoisePercent = 5, highNoisePercent = 10,
): SampleSummary {
  if (values.length === 0 || values.some(value => !Number.isFinite(value) || value < 0))
    throw new Error("Sample summary requires finite, non-negative measurements");
  if (moderateNoisePercent < 0 || highNoisePercent <= moderateNoisePercent)
    throw new Error("Noise thresholds must be ordered and non-negative");
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const medianValue = median(values);
  const stddev = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  const cvPercent = mean === 0 ? 0 : stddev / mean * 100;
  const deviations = values.map(value => Math.abs(value - medianValue));
  const sorted = [...values].sort((left, right) => left - right);
  const p95 = sorted[Math.max(0, Math.ceil(values.length * 0.95) - 1)];
  const noise: NoiseLevel = cvPercent >= highNoisePercent
    ? "high" : cvPercent >= moderateNoisePercent ? "moderate" : "low";
  return { mean, median: medianValue, stddev, p95, mad: median(deviations), cvPercent, noise };
}
