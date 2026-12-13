import { nodeLength } from "../../src/parser/ast";
import { test, expect } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse, statementIndices } from "../harness";

test("stores a side-effect import as a source span", () => {
  const ast = parse('import "./plugins/index";');
  expect(Array.from(ast.kinds)).toEqual([SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.StringLiteral]);
  expect(ast.starts[2]).toBe(7);
  expect(nodeLength(ast, 1)).toBe(25);
});

test("stores named import bindings", () => {
  const ast = parse('import { openSync, closeSync } from "fs";');
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.ImportSpecifier,
    SyntaxKind.ImportSpecifier, SyntaxKind.StringLiteral,
  ]);
  expect(Array.from(ast.starts.slice(2))).toEqual([9, 19, 36]);
  expect(Array.from({ length: ast.nodeCount - 2 }, (_, i) => nodeLength(ast, i + 2))).toEqual([8, 9, 4]);
});

test("stores a default import binding", () => {
  const ast = parse('import path from "path";');
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.ImportSpecifier, SyntaxKind.StringLiteral,
  ]);
  expect(Array.from(ast.starts.slice(2))).toEqual([7, 17]);
});

test("stores a namespace import binding", () => {
  const ast = parse('import * as internals from "./internals";');
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.ImportSpecifier, SyntaxKind.StringLiteral,
  ]);
  expect(ast.starts[2]).toBe(7);
  expect(nodeLength(ast, 2)).toBe(14);
});

test("links import bindings to their module string", () => {
  const ast = parse('import { openSync, closeSync } from "fs";');
  const children: number[] = [];
  for (let child = ast.firstChildren[statementIndices(ast)[0]]; child !== -1; child = ast.nextSiblings[child])
    children.push(child);
  const text = (id: number) => Array.from(
    { length: nodeLength(ast, id) },
    (_, i) => String.fromCharCode(ast.source.getUint8(ast.starts[id] + i)),
  ).join("");
  expect(children.filter((id) => ast.kinds[id] === SyntaxKind.ImportSpecifier).map(text)).toEqual(["openSync", "closeSync"]);
  expect(text(children.find((id) => ast.kinds[id] === SyntaxKind.StringLiteral)!)).toBe('"fs"');
});
