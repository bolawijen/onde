import type { AstTable } from "./ast";
import { parse } from "./parse";
import { Bytes } from "../bytes";

export function identifierText(identifier) {
  return identifier.escapedText;
}

export function parseTypeScriptSource(fileOrSource: string | Bytes, text?: string): AstTable {
  if (typeof fileOrSource === "string") {
    const sourceText = text || "";
    const source = new Bytes(sourceText.length);
    source.writeUtf8(sourceText);
    return parse(source);
  }
  return parse(fileOrSource);
}

function isCompilerSource(input: string): boolean {
  return input === "src/onde.ts" || input.endsWith("/src/onde.ts");
}

export function usesNativeParser(argv: readonly string[]): boolean {
  const launcher = argv[1] || "";
  const input = argv[2] || "";
  const runningBunSource = launcher.endsWith(".ts");
  return !runningBunSource || isCompilerSource(input);
}

export function isSelfhostBuildInvocation(argv: readonly string[]): boolean {
  return isCompilerSource(argv[2] || "");
}

export function parseCompilerSource(
  fileName: string,
  text: string,
  useNative: boolean,
): AstTable {
  return parseTypeScriptSource(text);
}
