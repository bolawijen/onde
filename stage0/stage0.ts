import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import "../node_modules/global/index";
import { createContext, configureBuildContext } from "../node_modules/codegen/context";
import { parseModuleGraph } from "../node_modules/compiler/modules";
import { finishBuild } from "../node_modules/compiler/build-internals";
import { readModuleSync } from "./parse";
import {
  STAGE0_USAGE, stage0Targets, validateStage0Args,
} from "./entry";

try {
  validateStage0Args(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(STAGE0_USAGE);
  process.exit(2);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { inputPath, outputPath } = stage0Targets(repoRoot);

async function main(): Promise<void> {
  const compileCtx = createContext();
  configureBuildContext(compileCtx);
  await parseModuleGraph(inputPath, compileCtx, readModuleSync);
  finishBuild(compileCtx, outputPath);
  if (process.env.NODE_ENV !== "test") console.log("Stage0 built bin/onde.");
}

export const build = main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Stage0 compile error: ${message}`);
  process.exitCode = 1;
});
