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

/** Convert the manifest expectation to the runtime's captured output format. */
export function expectedResultStdout(
  stage: ArenaRunStage, resultType: ArenaResultType, expectedOutput: string,
): string {
  if (resultType === "direct") return expectedOutput;
  if (stage !== "validation") return "";
  if (resultType === "boolean") {
    const value = expectedOutput.trim();
    if (value === "true") return "1\n";
    if (value === "false") return "0\n";
    throw new Error("Invalid boolean Arena expectation: " + expectedOutput);
  }
  return expectedOutput;
}
