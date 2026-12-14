import * as ts from "../../lib/typescript.js";
// import { Bytes } from "../bytes";
import { AstTable } from "./ast";
import { parse } from "./parse";
import { Bytes } from "../bytes";

export function identifierText(identifier: { escapedText: string }): string {
  const text = identifier.escapedText;
  return text.startsWith("__") && !text.startsWith("___") ? text.slice(1) : text;
}

export function parseTypeScriptSource(fileName: string, text: string): ts.SourceFile;
export function parseTypeScriptSource(source: Bytes): AstTable;
export function parseTypeScriptSource(fileOrSource: string | Bytes, text?: string): ts.SourceFile | AstTable {
  if (typeof fileOrSource === "string")
    return ts.createSourceFile(fileOrSource, text ?? "", ts.ScriptTarget.Latest, true);
  return parse(fileOrSource);
}

function isCompilerSource(input: string): boolean {
  const normalized = input.replaceAll("\\", "/");
  return normalized === "src/onde.ts" || normalized.endsWith("/src/onde.ts");
}

// Bun's TypeScript entry point is the bootstrap path. A compiled Onde binary
// uses the native parser for every input; the Bun bootstrap uses it only when
// compiling Onde itself.
export function usesNativeParser(argv: readonly string[]): boolean {
  const launcher = (argv[1] ?? "").replaceAll("\\", "/");
  const input = argv[2] ?? "";
  const runningBunSource = launcher.endsWith(".ts");
  return !runningBunSource || isCompilerSource(input);
}

export function isSelfhostBuildInvocation(argv: readonly string[]): boolean {
  return isCompilerSource(argv[2] ?? "");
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
