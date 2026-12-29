import * as ts from "../../stage0/compiler/_namespaces/ts.ts";
import createContext from "../../stage0/internals/context";
import { loadModules } from "../../stage0/plugin";
import "../../stage0/plugins";
import zimmerframe from "../../stage0/zimmerframe";

export function compileStage0(source: string) {
  const ctx = createContext();
  ctx.modules = loadModules();
  const file = ts.createSourceFile(
    "fixture.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS,
  );
  zimmerframe(ctx).walk(file);
  return ctx;
}
