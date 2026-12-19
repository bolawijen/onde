import { nodeLength } from "../../node_modules/ast";
import { test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { parse, statementIndices } from "../harness";

test("stores a side-effect import as a source span", () => {
  const ast = parse('import "./plugins/index";');
  expect(Array.from(ast.kinds)).toEqual([SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.StringLiteral]);
  expect(ast.starts[2]).toBe(7);
  expect(nodeLength(ast, 1)).toBe(25);
});

test("stores named import bindings", () => {
  const ast = parse('import { openSync, closeSync } from "fs";');
  expect(Array.from(ast.kinds.slice(0, ast.nodeCount))).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.ImportSpecifier, SyntaxKind.Identifier,
    SyntaxKind.ImportSpecifier, SyntaxKind.Identifier, SyntaxKind.StringLiteral,
  ]);
  expect(Array.from(ast.starts.slice(2, ast.nodeCount))).toEqual([9, 9, 19, 19, 36]);
  expect(Array.from({ length: ast.nodeCount - 2 }, (_, i) => nodeLength(ast, i + 2))).toEqual([8, 8, 9, 9, 4]);
});

test("stores a default import binding", () => {
  const ast = parse('import path from "path";');
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.DefaultClause, SyntaxKind.Identifier, SyntaxKind.StringLiteral,
  ]);
  expect(Array.from(ast.starts.slice(2, ast.nodeCount))).toEqual([7, 7, 17]);
  expect(nodeLength(ast, 2)).toBe(4);
});

test("stores a namespace import binding", () => {
  const ast = parse('import * as internals from "./internals";');
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.ImportDeclaration, SyntaxKind.NamespaceImport, SyntaxKind.Identifier, SyntaxKind.StringLiteral,
  ]);
  expect(ast.starts[2]).toBe(7);
  expect(nodeLength(ast, 2)).toBe(14);
  expect(ast.starts[3]).toBe(12);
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

test("accepts aliases, spacing, and a trailing comma in named imports", () => {
  const ast = parse('import { openSync as open, closeSync, } from "fs";');
  const bindings = Array.from({ length: ast.nodeCount }, (_, id) => id)
    .filter((id) => ast.kinds[id] === SyntaxKind.ImportSpecifier);

  expect(bindings.map((id) => nodeLength(ast, id))).toEqual([16, 9]);
  expect(ast.kinds[ast.nodeCount - 1]).toBe(SyntaxKind.StringLiteral);
});

test("rejects empty and incomplete named imports", () => {
  for (const source of [
    'import {} from "fs";',
    'import { openSync as } from "fs";',
    'import { openSync',
  ]) expect(() => parse(source)).toThrow(SyntaxError);
});

test("rejects imports without a module string", () => {
  for (const source of [
    'import { openSync } from;',
    'import path from 42;',
    'import * as path from',
  ]) expect(() => parse(source)).toThrow(SyntaxError);
});


test("parses an identifier default export as a default export specifier", () => {
  const ast = parse("const createContext = 1; export default createContext;");
  const exported = ast.nextSiblings[ast.firstChildren[0]];
  expect(ast.kinds[exported]).toBe(SyntaxKind.ExportDeclaration);
  const named = ast.firstChildren[exported];
  const specifier = ast.firstChildren[named];
  const original = ast.firstChildren[specifier];
  const alias = ast.nextSiblings[original];
  expect(ast.kinds[alias]).toBe(SyntaxKind.Identifier);
  expect("const createContext = 1; export default createContext;".slice(
    ast.starts[alias], ast.starts[alias] + nodeLength(ast, alias),
  )).toBe("default");
});

test("rejects anonymous default export expressions until expression exports are supported", () => {
  expect(() => parse("export default 42;")).toThrow(/expected identifier in default export/);
});

test("erases type-only named re-exports from the runtime AST", () => {
  const ast = parse('export type { LinkedImport, LinkedSource as Source } from "./module-resolution";');
  expect(ast.nodeCount).toBe(1);
  expect(ast.kinds[0]).toBe(SyntaxKind.SourceFile);
});

test("erases type-only namespace re-exports from the runtime AST", () => {
  const ast = parse('export type * as Types from "./types";');
  expect(ast.nodeCount).toBe(1);
  expect(ast.kinds[0]).toBe(SyntaxKind.SourceFile);
});

test("keeps exported type aliases on the ordinary declaration path", () => {
  const ast = parse("export type Linked = string;");
  expect(ast.kinds[ast.firstChildren[0]]).toBe(SyntaxKind.TypeAliasDeclaration);
});
