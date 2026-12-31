import { resolve } from "node:path";

export const STAGE0_USAGE = "Usage: stage0 (no arguments)";
export const STAGE0_ARGUMENT_ERROR =
  "Stage0 is bootstrap-only; it does not accept source or output arguments";

export type Stage0Targets = {
  inputPath: string;
  outputPath: string;
};

export function validateStage0Args(args: readonly string[]): void {
  if (args.length !== 0) throw new Error(STAGE0_ARGUMENT_ERROR);
}

export function stage0Targets(repoRoot: string): Stage0Targets {
  return {
    inputPath: resolve(repoRoot, "node_modules", "onde", "index.ts"),
    outputPath: resolve(repoRoot, "bin", "onde"),
  };
}
