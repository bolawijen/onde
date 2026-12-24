import { nodeLength, typeAnnotationText } from "../../node_modules/ast";
import { test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { lastChildIndices } from "../harness";

test("records declaration nodes and source spans", () => {
  const ast = parse(toBytes("const x=7;"));
  expect(Array.from(ast.kinds)).toEqual([
    SyntaxKind.SourceFile, SyntaxKind.VariableStatement, SyntaxKind.VariableDeclaration,
    SyntaxKind.Identifier, SyntaxKind.NumericLiteral, SyntaxKind.ConstKeyword,
  ]);
  expect(Array.from(ast.starts)).toEqual([0, 0, 6, 6, 8, 0]);
  expect(Array.from(ast.firstChildren)).toEqual([1, 2, 3, -1, -1, -1]);
  expect(lastChildIndices(ast)).toEqual([1, 5, 4, -1, -1, -1]);
});

test("uses a line break as a variable statement terminator", () => {
  const ast = parse(toBytes("const first = call()\nconst second = 2;"));
  const first = ast.firstChildren[0];
  const second = ast.nextSiblings[first];
  expect(ast.kinds[first]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[second]).toBe(SyntaxKind.VariableStatement);
  expect(nodeLength(ast, first)).toBe(20);
});


test("parses generic type aliases with nested object and intersection types", () => {
  const source = "type OptimizedBytes<T> = Record<number, T> & { push(value: T): void; length: number };";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.TypeAliasDeclaration);
  const name = ast.firstChildren[declaration];
  expect(ast.kinds[name]).toBe(SyntaxKind.Identifier);
  expect(source.slice(ast.starts[name], ast.starts[name] + nodeLength(ast, name))).toBe("OptimizedBytes");
  expect(nodeLength(ast, declaration)).toBe(source.length);
});

test("parses nested generic closers in type alias constraints and values", () => {
  const source = "type Nested<T extends Map<string, Set<number>>> = Map<string, Map<string, T>>;";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.TypeAliasDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length);
});

test("parses nested generic closers in annotations, assertions, arrows, and heritage clauses", () => {
  const source = [
    "const value: Map<string, Map<number, string>> = new Map();",
    "const cast = value as Map<string, Map<number, string>>;",
    "const mapper = (input: Map<string, Map<number, string>>): Map<string, Map<number, string>> => input;",
    "interface Nested extends Map<string, Map<number, string>> {}",
    "class NestedCollection extends Map<string, Map<number, string>> {}",
  ].join("\n");
  expect(() => parse(toBytes(source))).not.toThrow();
});

test("continues a union type alias across lines around the union operator", () => {
  for (const source of [
    'type NameLocation =\n  | { kind: "local"; slot: number }\n  | { kind: "global"; offset: number };',
    'type Value = number |\n string;',
  ]) {
    const ast = parse(toBytes(source));
    const declaration = ast.firstChildren[0];
    expect(ast.kinds[declaration]).toBe(SyntaxKind.TypeAliasDeclaration);
    expect(nodeLength(ast, declaration)).toBe(source.length);
  }
});

test("parses exported type aliases before runtime declarations", () => {
  const ast = parse(toBytes("export type ByteView = Uint8Array; const size = 4;"));
  const exported = ast.firstChildren[0];
  const variable = ast.nextSiblings[exported];
  expect(ast.kinds[exported]).toBe(SyntaxKind.TypeAliasDeclaration);
  expect(ast.kinds[variable]).toBe(SyntaxKind.VariableStatement);
});

test("distinguishes a type identifier assignment from a type alias", () => {
  const ast = parse(toBytes("type = number;"));
  const statement = ast.firstChildren[0];
  expect(ast.kinds[statement]).toBe(SyntaxKind.ExpressionStatement);
  expect(() => parse(toBytes("type Value number;"))).toThrow(/expected '='/);
});

test("rejects incomplete nested type aliases", () => {
  expect(() => parse(toBytes("type Value = Record<string, number;"))).toThrow(/incomplete type alias/);
  expect(() => parse(toBytes("type Value = ;"))).toThrow(/incomplete type alias/);
});


test("parses exported class declarations as one top-level AST node", () => {
  const source = "export class Bytes { length = 0; constructor(size: number) { this.length = size; } } const done = 1;";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.ClassDeclaration);
  const name = ast.firstChildren[declaration];
  expect(source.slice(ast.starts[name], ast.starts[name] + nodeLength(ast, name))).toBe("Bytes");
  expect(nodeLength(ast, declaration)).toBe(source.lastIndexOf("}") + 1 - ast.starts[declaration]);
  expect(ast.kinds[ast.nextSiblings[declaration]]).toBe(SyntaxKind.VariableStatement);
});

test("rejects class declarations without a name or body", () => {
  expect(() => parse(toBytes("class { }"))).toThrow(/class name/);
  expect(() => parse(toBytes("class Bytes"))).toThrow(/class body/);
  expect(() => parse(toBytes("class Bytes { method() {"))).toThrow(/unterminated class body/);
});


test("parses variable declarations with array and object type annotations", () => {
  const ast = parse(toBytes("const texts: string[] = []; const options: Record<string, number> = {};"));
  const first = ast.firstChildren[0];
  const second = ast.nextSiblings[first];
  expect(ast.kinds[first]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[second]).toBe(SyntaxKind.VariableStatement);
});

test("parses let and var declarations without initializers", () => {
  const source = "let count: number; var label: string\nlet ready;";
  const ast = parse(toBytes(source));
  const first = ast.firstChildren[0];
  const second = ast.nextSiblings[first];
  const third = ast.nextSiblings[second];
  expect(ast.kinds[first]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[second]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[third]).toBe(SyntaxKind.VariableStatement);
  expect(nodeLength(ast, first)).toBe("let count: number;".length);
  expect(nodeLength(ast, second)).toBe("var label: string".length);
  expect(nodeLength(ast, third)).toBe("let ready;".length);
});

test("rejects uninitialized const declarations", () => {
  for (const source of ["const value;", "const value: number;"])
    expect(() => parse(toBytes(source))).toThrow(/initializer for const/);
});

test("parses comma-separated variable declarations", () => {
  const source = "let first: number, second = 2; const third = 3, fourth = 4;";
  const ast = parse(toBytes(source));
  const first = ast.firstChildren[0];
  const second = ast.nextSiblings[first];
  expect(ast.kinds[first]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[ast.firstChildren[first]]).toBe(SyntaxKind.VariableDeclaration);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[first]]]).toBe(SyntaxKind.VariableDeclaration);
  expect(ast.kinds[second]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[ast.firstChildren[second]]).toBe(SyntaxKind.VariableDeclaration);
  expect(ast.kinds[ast.nextSiblings[ast.firstChildren[second]]]).toBe(SyntaxKind.VariableDeclaration);
});

test("rejects a const without an initializer in a declaration list", () => {
  expect(() => parse(toBytes("const first = 1, second;"))).toThrow(/initializer for const/);
});

test("parses contextual keywords as variable references", () => {
  expect(() => parse(toBytes("const from = 1, of = from;"))).not.toThrow();
});

test("parses object binding declarations", () => {
  const ast = parse(toBytes("const { line, character, } = position;"));
  expect(ast.kinds).toContain(SyntaxKind.ObjectBindingPattern);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.Identifier)).toHaveLength(3);
});

test("parses array binding declarations", () => {
  const ast = parse(toBytes("let [first, , [nested]] = values;"));
  expect(ast.kinds).toContain(SyntaxKind.ArrayBindingPattern);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.Identifier)).toHaveLength(3);
});

test("parses object binding aliases", () => {
  const ast = parse(toBytes("const { value: renamed } = record;"));
  const alias = ast.kinds.indexOf(SyntaxKind.BindingAlias);
  expect(ast.kinds).toContain(SyntaxKind.ObjectBindingPattern);
  expect(alias).toBeGreaterThanOrEqual(0);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.Identifier)).toHaveLength(3);
});

test("rejects incomplete object binding declarations", () => {
  expect(() => parse(toBytes("const { line character } = position;"))).toThrow(/expected ',' in binding pattern/);
  expect(() => parse(toBytes("const { line = position;"))).toThrow(/expected ',' in binding pattern/);
});

test("parses exported generic interfaces as syntax-only declarations", () => {
  const source = "export interface Location<T> extends Base<T> { value: T; nested: { ready: boolean } }";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.InterfaceDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length - "export ".length);
});

test("rejects interfaces without a name or body", () => {
  expect(() => parse(toBytes("interface { value: number }"))).toThrow(/interface name/);
  expect(() => parse(toBytes("interface Location"))).toThrow(/interface body/);
});

test("rejects empty and unbalanced variable type annotations", () => {
  expect(() => parse(toBytes("const value: = 1;"))).toThrow(/incomplete type annotation/);
  expect(() => parse(toBytes("const value: string[] = 1;"))).not.toThrow();
});


test("parses typed function parameters with default initializers", () => {
  const ast = parse(toBytes("function process(ctx: Context, code: number = 0) {}"));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.FunctionDeclaration);
  const name = ast.firstChildren[declaration];
  const firstParameter = ast.nextSiblings[name];
  const secondParameter = ast.nextSiblings[firstParameter];
  expect(ast.kinds[firstParameter]).toBe(SyntaxKind.Parameter);
  expect(ast.kinds[secondParameter]).toBe(SyntaxKind.Parameter);
  const annotation = ast.nextSiblings[ast.firstChildren[secondParameter]];
  expect(ast.kinds[annotation]).toBe(SyntaxKind.TypeReference);
  expect(ast.kinds[ast.nextSiblings[annotation]]).toBe(SyntaxKind.NumericLiteral);
});

test("classifies Uint8Array parameters as byte-buffer storage", () => {
  const ast = parse(toBytes("function writeByte(bytes: Uint8Array) {}"));
  const declaration = ast.firstChildren[0];
  const name = ast.firstChildren[declaration];
  const parameter = ast.nextSiblings[name];

  expect(typeAnnotationText(ast, parameter)).toBe("Uint8Array");
});

test("parses generic function declarations", () => {
  const source = "function grow<T extends Uint8Array | Uint16Array>(column: T): T { return column; }";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.FunctionDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length);
});

test("parses nested generic closers in function parameter types", () => {
  const source = "function link(edges: Map<string, Map<string, string | null>>, values: Map<string, Set<Map<number, string>>>) {}";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.FunctionDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length);
});

test("parses async function declarations", () => {
  const source = "async function resolve<T>(value: T): Promise<T> { return value; }";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.FunctionDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length);
});

test("rejects incomplete generic function parameters", () => {
  expect(() => parse(toBytes("function grow<T(value: T) { return value; }")))
    .toThrow(/expected '>' in function type parameters/);
});

test("parses function declarations with object return types", () => {
  const source = "function location(): { kind: string; offset: number } { return { kind: 'global', offset: 0 }; }";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.FunctionDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length);
});

test("rejects an unterminated object return type", () => {
  expect(() => parse(toBytes("function location(): { kind: string { return 1; }")))
    .toThrow(/unterminated object return type/);
});

test("parses numeric enum members and preserves the enum span", () => {
  const source = "export enum AstColumn { source = 0, kinds = 2, firstChildren = 4 }";
  const ast = parse(toBytes(source));
  const declaration = ast.firstChildren[0];
  expect(ast.kinds[declaration]).toBe(SyntaxKind.EnumDeclaration);
  expect(nodeLength(ast, declaration)).toBe(source.length - "export ".length);
  expect(Array.from(ast.kinds).filter((kind) => kind === SyntaxKind.EnumMember)).toHaveLength(3);
});

test("rejects malformed enum declarations and members", () => {
  for (const source of ["enum { Source }", "enum AstColumn { Source = }", "enum AstColumn { Source"])
    expect(() => parse(toBytes(source))).toThrow(SyntaxError);
});

test("rejects incomplete default parameter initializers", () => {
  expect(() => parse(toBytes("function process(code: number = ) {}"))).toThrow();
});


test("still parses generic type aliases", () => {
  const ast = parse(toBytes("type Alias<T> = T;"));
  expect(ast.kinds[ast.firstChildren[0]]).toBe(SyntaxKind.TypeAliasDeclaration);
});

test("parses mixed top-level declaration dispatch after type-only exports", () => {
  const source = [
    'export type { LinkedImport, LinkedSource as Source } from "./module-resolution";',
    'export * as Runtime from "./runtime";',
    "export const value = 1;",
    "class Example {}",
    "interface Shape {}",
    "enum Status { Ready }",
    "type Label = string;",
    "function run() {}",
  ].join("\n");
  const ast = parse(toBytes(source));
  const kinds = Array.from(ast.kinds.slice(0, ast.nodeCount[0]));

  for (const kind of [
    SyntaxKind.ExportDeclaration,
    SyntaxKind.VariableStatement,
    SyntaxKind.ClassDeclaration,
    SyntaxKind.InterfaceDeclaration,
    SyntaxKind.EnumDeclaration,
    SyntaxKind.TypeAliasDeclaration,
    SyntaxKind.FunctionDeclaration,
  ]) expect(kinds).toContain(kind);
});


test("type annotations use source-token children without an ID pool", () => {
  const ast = parse(toBytes("function read(values: Map<string, Array<number>>, count: number = 1): number { return count; }"));
  const fn = ast.firstChildren[0];
  const name = ast.firstChildren[fn];
  const first = ast.nextSiblings[name];
  const second = ast.nextSiblings[first];
  expect(typeAnnotationText(ast, first)).toBe("Map<string,Array<number>>");
  expect(typeAnnotationText(ast, second)).toBe("number");
  expect(typeAnnotationText(ast, fn)).toBe("number");
});
