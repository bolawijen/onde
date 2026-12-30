import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile } from "../harness";
import { parseStage0 } from "../support/stage0";
import { Bytes } from "../../node_modules/bytes";
import { createParseContext } from "../../node_modules/parser/parse";
import { scanModuleExports } from "../../node_modules/parser/module-exports";
import { scanModuleSpecifiers } from "../../node_modules/parser/module-specifiers";

test("selfhost scanners retain named export aliases and re-export specifiers", () => {
  const text = "export { value as result }; export * from './dependency';";
  const source = new Bytes(0);
  source.writeUtf8(text);
  const names: string[] = [];
  const targets: string[] = [];
  scanModuleExports(source, names, targets, createParseContext(source));
  expect({ names, targets }).toEqual({ names: ["result"], targets: ["value"] });
  expect(scanModuleSpecifiers(source, createParseContext(source), false)).toEqual(["./dependency"]);
});

test("local export clauses do not emit machine code or lowering warnings", () => {
  const plain = compile("let value = 42;");
  const withExport = compile("let value = 42; export { value as result };");
  expect(Array.from(withExport.instructs)).toEqual(Array.from(plain.instructs));
  expect(Array.from(withExport.warnings)).toEqual([]);
});

test("Stage0 parser preserves re-export declarations for module linking", () => {
  const file = parseStage0("export * from './dependency';");
  const declaration = file.statements[0] as ts.ExportDeclaration;
  expect(declaration.kind).toBe(ts.SyntaxKind.ExportDeclaration);
  expect(file.text.slice(ts.skipTrivia(file.text, declaration.moduleSpecifier!.pos), declaration.moduleSpecifier!.end)).toBe("'./dependency'");
});
