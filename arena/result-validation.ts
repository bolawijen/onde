export type ArenaResultType = "number" | "boolean" | "string" | "direct";
export type ArenaRunStage = "validation" | "benchmark";

/** Add output instrumentation only to validation builds, never assertions. */
export function arenaRunSource(
  source: string, resultType: ArenaResultType, stage: ArenaRunStage,
): string {
  if (resultType === "direct" || stage === "benchmark") return source;
  return source + "\nconsole.log(result);\n";
}

/** Computed results exit normally; only direct cases specify a process status. */
export function expectedResultExitCode(
  resultType: ArenaResultType, expectedExitCode: number,
): number {
  return resultType === "direct" ? expectedExitCode : 0;
}

/** Return the manifest's canonical output expectation for the selected run stage. */
export function expectedResultStdout(
  stage: ArenaRunStage, resultType: ArenaResultType, expectedOutput: string,
): string {
  if (resultType === "direct") return expectedOutput;
  if (stage !== "validation") return "";
  return expectedOutput;
}

/**
 * Boolean results have equivalent native (1/0) and JavaScript (true/false)
 * console representations. All other result types remain byte-exact.
 */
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
