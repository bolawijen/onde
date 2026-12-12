import * as ts from "../../lib/typescript.js";
// import { Bytes } from "../bytes";
import { AstTable } from "./ast";
import { parse } from "./native";
import { Bytes } from "../bytes";
import { indexTypeScriptSource } from "./typescript-index";

// Bun-bootstrap frontend only. The native compiler must use the Onde parser;
// keeping this adapter explicitly named makes the upstream dependency visible.
export function parseTypeScriptSource(fileName: string, text: string): ts.SourceFile {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
}

// Native frontend branch: its input stays byte-oriented and the result is the
// parser's flat SoA table. Keep it separate from the Bun bootstrap adapter;
// zimmerframe consumes TypeScript SourceFile nodes and cannot accept AstTable.
export function parseTypeScriptSource(source: Bytes): AstTable {
  return parse(source);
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
  return parseTypeScriptSource(source as any);
}
