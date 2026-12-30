export const TIMER_CALIBRATION_PAIRS = 8;
export const MAX_TIMER_CALIBRATION_PAIRS = 128;

export function executionObservation(
  stdout: string, targetKey: string, calibrationPairs = TIMER_CALIBRATION_PAIRS,
): {
  stdout: string;
  elapsedMs: number;
  timerPairSamplesNs: number[];
} {
  if (!Number.isSafeInteger(calibrationPairs) ||
      calibrationPairs <= 0 || calibrationPairs > MAX_TIMER_CALIBRATION_PAIRS)
    throw new Error("Timer calibration pair count must be between 1 and " +
      MAX_TIMER_CALIBRATION_PAIRS);
  const lines = stdout.replace(/\r\n/g, "\n").split("\n");
  if (lines.pop() !== "")
    throw new Error("timed benchmark output must end with a newline");
  const calibrationText = lines.pop();
  const elapsedText = lines.pop();
  if (calibrationText === undefined || elapsedText === undefined)
    throw new Error("timed benchmark omitted elapsed time or timer calibration");
  const elapsedValue = Number(elapsedText);
  const calibrationValues = calibrationText.split(",");
  if (calibrationValues.some(value => value.trim() === ""))
    throw new Error("timed benchmark returned an empty timer calibration sample");
  if (calibrationValues.length !== calibrationPairs)
    throw new Error("timed benchmark returned " + calibrationValues.length +
      " timer calibration samples; expected " + calibrationPairs);
  // Onde emits nanoseconds; performance.now() emits milliseconds.
  const elapsedMs = targetKey === "onde" ? elapsedValue / 1e6 : elapsedValue;
  const timerPairSamplesNs = calibrationValues.map(value => {
    const sample = Number(value);
    return targetKey === "onde" ? sample : sample * 1e6;
  });
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0)
    throw new Error("timed benchmark returned an invalid elapsed time: " + elapsedText);
  if (timerPairSamplesNs.some(value => !Number.isFinite(value) || value < 0))
    throw new Error("timed benchmark returned an invalid timer calibration: " + calibrationText);
  return {
    stdout: lines.length === 0 ? "" : lines.join("\n") + "\n",
    elapsedMs,
    timerPairSamplesNs,
  };
}
