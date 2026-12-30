import * as ts from "../../stage0/compiler/typescript";
import createContext from "../../stage0/internals/context";
import { loadModules } from "../../stage0/plugin";
import "../../stage0/plugins";
import zimmerframe from "../../stage0/zimmerframe";

export function parseStage0(source: string) {
  return ts.createSourceFile("fixture.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

export function compileStage0(source: string) {
  const ctx = createContext();
  ctx.modules = loadModules();
  zimmerframe(ctx).walk(parseStage0(source));
  return ctx;
}
