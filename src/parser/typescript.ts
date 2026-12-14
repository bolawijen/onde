import * as ts from "../../lib/typescript.js";
// import { Bytes } from "../bytes";
import { AstTable } from "./ast";
import { parse } from "./parse";
import { Bytes } from "../bytes";

export function parseTypeScriptSource(fileOrSource: string | Bytes, text?: string): ts.SourceFile | AstTable {
  if (typeof fileOrSource === "string")
    return ts.createSourceFile(fileOrSource, text ?? "", ts.ScriptTarget.Latest, true);
  return parse(fileOrSource);
}

export function identifierText(identifier: { escapedText: string }): string {
  const text = identifier.escapedText;
  return text.startsWith("__") && !text.startsWith("___") ? text.slice(1) : text;
}

function isCompilerSource(input: string): boolean {
  const normalized = input.replaceAll("\\", "/");
  return normalized === "src/onde.ts" || normalized.endsWith("/src/onde.ts");
}

// The checked-in bin/onde launcher and Bun-launched TypeScript scripts are
// the bootstrap compiler: they keep using the TypeScript frontend. Generated
// compiler executables use Onde's parser for every input.
export function usesNativeParser(argv: readonly string[]): boolean {
  const launcher = (argv[1] ?? "").replaceAll("\\", "/");
  const runningBootstrap = launcher.endsWith(".ts") ||
    launcher === "bin/onde" || launcher.endsWith("/bin/onde");
  return !runningBootstrap;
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
