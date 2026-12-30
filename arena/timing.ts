export const TIMER_CALIBRATION_PAIRS = 8;

export function executionObservation(stdout: string, targetKey: string): {
  stdout: string;
  elapsedMs: number;
  timerPairAverageNs: number;
} {
  const lines = stdout.replace(/\r\n/g, "\n").split("\n");
  if (lines.pop() !== "")
    throw new Error("timed benchmark output must end with a newline");
  const calibrationText = lines.pop();
  const elapsedText = lines.pop();
  if (calibrationText === undefined || elapsedText === undefined)
    throw new Error("timed benchmark omitted elapsed time or timer calibration");
  const elapsedValue = Number(elapsedText);
  const calibrationTotal = Number(calibrationText);
  // Onde emits nanoseconds; performance.now() emits milliseconds.
  const elapsedMs = targetKey === "onde" ? elapsedValue / 1e6 : elapsedValue;
  const timerPairAverageNs = targetKey === "onde"
    ? calibrationTotal / TIMER_CALIBRATION_PAIRS
    : calibrationTotal * 1e6 / TIMER_CALIBRATION_PAIRS;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0)
    throw new Error("timed benchmark returned an invalid elapsed time: " + elapsedText);
  if (!Number.isFinite(timerPairAverageNs) || timerPairAverageNs < 0)
    throw new Error("timed benchmark returned an invalid timer calibration: " + calibrationText);
  return {
    stdout: lines.length === 0 ? "" : lines.join("\n") + "\n",
    elapsedMs,
    timerPairAverageNs,
  };
}
