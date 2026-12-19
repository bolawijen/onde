import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";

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

test("re-export declarations are left to module linking", () => {
  const plain = compile("");
  const withReExport = compile("export * from './dependency';");

  expect(Array.from(withReExport.instructs)).toEqual(Array.from(plain.instructs));
  expect(Array.from(withReExport.warnings)).toEqual([]);
});
