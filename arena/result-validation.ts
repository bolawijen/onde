export type ArenaResultType = "number" | "boolean" | "string" | "direct";
export type ArenaRunStage = "validation" | "benchmark";

import { MAX_TIMER_CALIBRATION_PAIRS, TIMER_CALIBRATION_PAIRS } from "./timing";

const TIMED_START = "// @arena:time-start";
const TIMED_END = "// @arena:time-end";

/** Validation and benchmark programs both expose computed results once. */
export function arenaRunSource(
  source: string, resultType: ArenaResultType, stage: ArenaRunStage,
  targetKey?: string, timed = false, calibrationPairs = TIMER_CALIBRATION_PAIRS,
): string {
  if (stage === "validation")
    return resultType === "direct" ? source : source + "\nconsole.log(result);\n";

  let output = source;
  if (timed) {
    if (!Number.isSafeInteger(calibrationPairs) || calibrationPairs <= 0 ||
        calibrationPairs > MAX_TIMER_CALIBRATION_PAIRS)
      throw new Error("Timer calibration pair count must be between 1 and " + MAX_TIMER_CALIBRATION_PAIRS);
    if (output.split(TIMED_START).length !== 2 || output.split(TIMED_END).length !== 2)
      throw new Error("Timed Arena case must have exactly one start and end marker");
    const now = targetKey === "onde" ? "Bun.nanoseconds()" : "performance.now()";
    const calibration = Array.from({ length: calibrationPairs }, (_, index) =>
      "const __arenaTimerStart" + index + " = " + now + ";\n" +
      "const __arenaTimerEnd" + index + " = " + now + ";\n" +
      "const __arenaTimerPair" + index + " = __arenaTimerEnd" + index +
        " - __arenaTimerStart" + index + ";",
    ).join("\n");
    output = output.replace(TIMED_START, calibration + "\nconst __arenaStart = " + now + ";");
    output = output.replace(TIMED_END, "const __arenaElapsed = " + now + " - __arenaStart;");
    const calibrationValues = Array.from({ length: calibrationPairs }, (_, index) =>
      "__arenaTimerPair" + index,
    ).join(' + "," + ');
    output += "\nconsole.log(__arenaElapsed);\nconsole.log(" + calibrationValues + ");\n";
  }
  if (resultType !== "direct") output += "\nconsole.log(result);\n";
  return output;
}

/** Only direct cases use process status as their result channel. */
export function expectedResultExitCode(resultType: ArenaResultType, expectedExitCode: number): number {
  return resultType === "direct" ? expectedExitCode : 0;
}

/** Return the manifest's canonical output expectation for the selected run stage. */
export function expectedResultStdout(
  _stage: ArenaRunStage, _resultType: ArenaResultType, expectedOutput: string,
): string {
  return expectedOutput;
}

/** Boolean results have equivalent native (1/0) and JavaScript (true/false) console representations. */
export function matchesExpectedResultStdout(
  resultType: ArenaResultType, actualOutput: string, expectedOutput: string,
): boolean {
  if (resultType !== "boolean" || expectedOutput === "")
    return actualOutput === expectedOutput;
  if (expectedOutput === "true\n")
    return actualOutput === "true\n" || actualOutput === "1\n";
  if (expectedOutput === "false\n")
    return actualOutput === "false\n" || actualOutput === "0\n";
  return false;
}
