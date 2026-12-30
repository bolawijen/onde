export type ArenaResultType = "number" | "boolean" | "string" | "direct";
export type ArenaRunStage = "validation" | "benchmark";

const TIMED_START = "// @arena:time-start";
const TIMED_END = "// @arena:time-end";

/** Validation and benchmark programs both expose computed results once. */
export function arenaRunSource(
  source: string, resultType: ArenaResultType, stage: ArenaRunStage,
  targetKey?: string, timed = false,
): string {
  if (stage === "validation")
    return resultType === "direct" ? source : source + "\nconsole.log(result);\n";

  let output = source;
  if (timed) {
    if (output.split(TIMED_START).length !== 2 || output.split(TIMED_END).length !== 2)
      throw new Error("Timed Arena case must have exactly one start and end marker");
    const now = targetKey === "onde" ? "Bun.nanoseconds()" : "performance.now()";
    output = output.replace(TIMED_START, "const __arenaStart = " + now + ";");
    output = output.replace(TIMED_END, "const __arenaElapsed = " + now + " - __arenaStart;");
    output += "\nconsole.log(__arenaElapsed);\n";
  }
  if (resultType !== "direct") output += "\nconsole.log(result);\n";
  return output;
}

export function executionObservation(stdout: string, targetKey: string): { stdout: string; elapsedMs: number } {
  const normalized = stdout.replace(/\r\n/g, "\n");
  if (!normalized.endsWith("\n"))
    throw new Error("timed benchmark did not end with an elapsed-time line");
  const end = normalized.length - 1;
  const separator = normalized.lastIndexOf("\n", end - 1);
  const elapsedText = normalized.slice(separator + 1, end);
  // Onde emits integer nanoseconds. performance.now() already reports milliseconds.
  const elapsedMs = targetKey === "onde" ? Number(elapsedText) / 1e6 : Number(elapsedText);
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0)
    throw new Error("timed benchmark returned an invalid elapsed time: " + elapsedText);
  return {
    stdout: separator < 0 ? "" : normalized.slice(0, separator + 1),
    elapsedMs,
  };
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
