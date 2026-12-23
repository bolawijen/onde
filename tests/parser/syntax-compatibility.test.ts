import { test, expect } from "bun:test";
import { SyntaxKind, syntaxKindName, syntaxKindNames, UpstreamSyntaxKind, upstreamSyntaxKindName } from "../../node_modules/syntax";
import { parseBuffer } from "../../node_modules/parser/parse";

test("native syntax IDs resolve through Onde's syntax-name table", () => {
  expect(syntaxKindName(SyntaxKind.SourceFile)).toBe("SourceFile");
  expect(syntaxKindName(SyntaxKind.Identifier)).toBe("Identifier");
  expect(syntaxKindName(SyntaxKind.ReturnStatement)).toBe("ReturnStatement");
});



test("function overload signatures do not consume the implementation body", () => {
  const ast = parseBuffer(new TextEncoder().encode(
    "function format(value: string): string; function format(value: number): number; function format(value: any): any { return value; }",
  ));
  const declarations = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .filter((index) => ast.kinds[index] === SyntaxKind.FunctionDeclaration);

  expect(declarations).toHaveLength(3);
  expect(declarations.map((index) => {
    for (let child = ast.firstChildren[index]; child !== -1; child = ast.nextSiblings[child])
      if (ast.kinds[child] === SyntaxKind.Block) return true;
    return false;
  })).toEqual([false, false, true]);
});

test("if statements accept a single return statement body", () => {
  const ast = parseBuffer(new TextEncoder().encode("function read(value: string) { if (value) return value; }"));
  const branch = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.IfStatement);

  expect(branch).toBeDefined();
  const body = ast.firstChildren[branch!];
  const statement = ast.nextSiblings[body];
  expect(ast.kinds[statement]).toBe(SyntaxKind.ReturnStatement);
});

test("postfix access continues after a parenthesized expression", () => {
  const ast = parseBuffer(new TextEncoder().encode('const launcher = (argv[1] ?? "").replaceAll("\\\\", "/");'));
  const access = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.PropertyAccessExpression);

  expect(access).toBeDefined();
  const property = ast.nextSiblings[ast.firstChildren[access!]];
  expect(ast.kinds[property]).toBe(SyntaxKind.Identifier);
});

test("new expressions retain their constructor call and arguments in the AST", () => {
  const ast = parseBuffer(new TextEncoder().encode("const value = new Bytes(32);"));
  const expression = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.NewExpression);

  expect(expression).toBeDefined();
  const call = ast.firstChildren[expression!];
  expect(ast.kinds[call]).toBe(SyntaxKind.CallExpression);
  const callee = ast.firstChildren[call];
  const argument = ast.nextSiblings[callee];
  expect(ast.kinds[callee]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[argument]).toBe(SyntaxKind.NumericLiteral);
});

test("while statements retain condition and body", () => {
  const ast = parseBuffer(new TextEncoder().encode("while (cursor < end) cursor++;"));
  const loop = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.WhileStatement);

  expect(loop).toBeDefined();
  const condition = ast.firstChildren[loop!];
  const body = ast.nextSiblings[condition];
  expect(ast.kinds[condition]).toBe(SyntaxKind.BinaryExpression);
  expect(ast.kinds[body]).toBe(SyntaxKind.ExpressionStatement);
});

test("contextual type keyword can be used as an expression identifier", () => {
  const ast = parseBuffer(new TextEncoder().encode("const type = 1; const result = type === 1;"));
  const identifiers = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .filter((index) => ast.kinds[index] === SyntaxKind.Identifier);

  expect(identifiers.length).toBeGreaterThanOrEqual(3);
});

test("type assertions are skipped before parenthesized postfix access", () => {
  const ast = parseBuffer(new TextEncoder().encode("const size = (value as ts.StringLiteral).length;"));
  const access = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.PropertyAccessExpression);

  expect(access).toBeDefined();
  const property = ast.nextSiblings[ast.firstChildren[access!]];
  expect(ast.kinds[property]).toBe(SyntaxKind.Identifier);
});


test("all native syntax kinds are unique uint8 IDs with matching names", () => {
  const entries = Object.entries(SyntaxKind);
  expect(new Set(entries.map(([, kind]) => kind)).size).toBe(entries.length);
  for (const [name, kind] of entries) {
    expect(Number.isInteger(kind) && kind >= 0 && kind <= 255).toBe(true);
    expect(syntaxKindName(kind)).toBe(name);
    expect(syntaxKindNames[kind]).toBe(name);
  }
});


test("upstream object-AST IDs and native packed IDs use distinct named kinds", () => {
  for (const [name, kind] of Object.entries(UpstreamSyntaxKind)) {
    expect(upstreamSyntaxKindName(kind)).toBe(name);
    expect(SyntaxKind[name as keyof typeof SyntaxKind]).not.toBe(kind);
    expect(syntaxKindName(SyntaxKind[name as keyof typeof SyntaxKind])).toBe(name);
  }
});
