import * as ts from "../../stage0/compiler/typescript";
import "../../node_modules/global/index";
import { createContext, configureBuildContext } from "../../node_modules/codegen/context";
import { parseModuleGraph } from "../../node_modules/compiler/modules";
import { adaptSourceFile } from "../../stage0/parse";

export function parseStage0(source: string) {
  return ts.createSourceFile("fixture.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

export async function compileStage0(source: string) {
  const file = parseStage0(source);
  const context = createContext();
  configureBuildContext(context);
  await parseModuleGraph(
    "/stage0-fixture.ts",
    context,
    async () => adaptSourceFile(file),
  );
  return context;
}
