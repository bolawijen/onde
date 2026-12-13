import * as ts from "../../lib/typescript.js";
// import { Bytes } from "../bytes";
import { AstTable } from "./ast";
import { parse } from "./parse";
import { Bytes } from "../bytes";

export function parseTypeScriptSource(fileName: string, text: string): ts.SourceFile;
export function parseTypeScriptSource(source: Bytes): AstTable;
export function parseTypeScriptSource(fileOrSource: string | Bytes, text?: string): ts.SourceFile | AstTable {
  if (typeof fileOrSource === "string")
    return ts.createSourceFile(fileOrSource, text ?? "", ts.ScriptTarget.Latest, true);
  return parse(fileOrSource);
}

// Keep the self-host invocation branch explicit: it is the handoff point from
// Bun's upstream frontend to Onde's byte/SoA frontend once the native backend
// is selected by its caller.
export function isSelfhostBuildInvocation(argv: readonly string[]): boolean {
  const launcher = argv[1] ?? "";
  const input = argv[2] ?? "";
  return (launcher.endsWith("src/onde.ts") || launcher.includes("bin/onde")) &&
    input.endsWith("src/onde.ts") && argv[3] === "-o";
}

export function parseCompilerSource(
  fileName: string,
  text: string,
  useNative: boolean,
): ts.SourceFile | AstTable {
  if (!useNative) return parseTypeScriptSource(fileName, text);
  const source = new Bytes(text.length);
  source.writeUtf8(text);
  return parseTypeScriptSource(source);
}
