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

// Compiling the compiler itself always uses Onde's parser, whether launched
// by the Bun bootstrap or by the native executable. Other inputs use TS.
export function isSelfhostBuildInvocation(argv: readonly string[]): boolean {
  const input = argv[2] ?? "";
  const normalizedInput = input.replaceAll("\\", "/");
  return normalizedInput === "src/onde.ts" || normalizedInput.endsWith("/src/onde.ts");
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
