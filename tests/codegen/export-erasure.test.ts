import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compile, parse } from "../harness";
import { SyntaxKind } from "../../node_modules/syntax";
import { parseStage0 } from "../support/stage0";

test("native parser represents export clauses as ExportDeclaration", () => {
  const ast = parse("export { value as result }; export * from './dependency';");
  expect(Array.from(ast.kinds).slice(0, ast.nodeCount)).toContain(SyntaxKind.ExportDeclaration);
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
