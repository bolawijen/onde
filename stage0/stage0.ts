import path from "node:path";
import "../node_modules/global/index";
import { createContext, configureBuildContext } from "../node_modules/codegen/context";
import { parseModuleGraph } from "../node_modules/compiler/modules";
import { finishBuild } from "../node_modules/compiler/build-internals";
import { readModule } from "./parse";
import { parseStage0Args, STAGE0_USAGE } from "./args";

let options: ReturnType<typeof parseStage0Args>;
try {
  options = parseStage0Args(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  if (message !== STAGE0_USAGE) console.error(STAGE0_USAGE);
  process.exit(2);
}

const inputPath = path.resolve(options.inputPath);
const out = options.outputPath;

async function main(): Promise<void> {
  if (options.legacy) {
    const { buildLegacy } = await import("./legacy.ts");
    return buildLegacy(inputPath, out);
  }
  const compileCtx = createContext();
  configureBuildContext(compileCtx);
  await parseModuleGraph(inputPath, compileCtx, readModule);
  finishBuild(compileCtx, out);
  if (process.env.NODE_ENV !== "test") console.log("Stage0 ELF written.");
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Compile error: ${message}`);
  process.exitCode = 1;
});
