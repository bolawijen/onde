import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";

test("native parser represents interface and type alias as syntax-only nodes", () => {
  const ast = parse("interface Shape { value: number } type Count = number;");
  expect(Array.from(ast.kinds).slice(0, ast.nodeCount)).toContain(SyntaxKind.InterfaceDeclaration);
  expect(Array.from(ast.kinds).slice(0, ast.nodeCount)).toContain(SyntaxKind.TypeAliasDeclaration);
});

test("interface and type alias declarations are erased before native lowering", () => {
  const plain = compile("let answer = 40 + 2;");
  const withTypes = compile(
    "interface Shape { value: number } type Count = number; let answer = 40 + 2;",
  );

  expect(Array.from(withTypes.instructs)).toEqual(Array.from(plain.instructs));
  expect(Array.from(withTypes.warnings)).toEqual([]);
});
