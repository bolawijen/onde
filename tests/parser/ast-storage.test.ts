import { expect, test } from "bun:test";
import { Bytes } from "../../src/bytes";
import { appendNode, attachChild, createAstTable, finalizeAstTable, lastChild } from "../../src/parser/ast";
import { SyntaxKind } from "../../src/parser/syntax";

test("AST storage stays in typed columns and grows past its initial capacity", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, 0);

  for (let i = 0; i < 32; i++) appendNode(ast, SyntaxKind.Identifier, root, i, 1);

  expect(ast.kinds).toBeInstanceOf(Uint16Array);
  expect(ast.firstChildren).toBeInstanceOf(Int32Array);
  expect(ast.nextSiblings).toBeInstanceOf(Int32Array);
  expect(ast.starts).toBeInstanceOf(Uint32Array);
  expect(ast.nodeCount).toBe(33);
  expect(ast.firstChildren[root]).toBe(1);
  expect(lastChild(ast, root)).toBe(32);
});

test("finalized AST trims columns and rejects mutation", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, 0);
  const child = appendNode(ast, SyntaxKind.Identifier, root, 0, 0);

  finalizeAstTable(ast);

  expect(ast.kinds.length).toBe(2);
  expect(ast.firstChildren.length).toBe(2);
  expect(ast.nextSiblings.length).toBe(2);
  expect(ast.starts.length).toBe(2);
  expect("parents" in ast).toBe(false);
  expect("lastChildren" in ast).toBe(false);
  expect("statements" in ast).toBe(false);
  expect(lastChild(ast, root)).toBe(child);
  expect(() => attachChild(ast, root, child)).toThrow("cannot modify a finalized AST");
});

test("empty AST parent has no last child", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, 0);

  expect(lastChild(ast, root)).toBe(-1);
});
