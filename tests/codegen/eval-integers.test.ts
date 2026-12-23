import { expect, test } from "bun:test";
import createContext from "../../node_modules/codegen/context";
import { isIntegerExpression } from "../../node_modules/codegen/eval-integers";
import { collectFunctions, functionParameterType, functionReturnType } from "../../node_modules/codegen/functions";
import { identifierTextForId } from "../../node_modules/ast";
import { writeIntern } from "../../node_modules/codegen/name";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

function expressionIndex(source: string, kind: SyntaxKind): { ast: ReturnType<typeof parse>; index: number } {
  const ast = parse(source);
  return { ast, index: ast.kinds.findIndex((nodeKind) => nodeKind === kind) };
}

test("BigInt function annotations retain their AST parameter and return types", () => {
  const ast = parse("function identity(value: bigint): bigint { return value; }");
  const declaration = ast.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
  expect(declaration).toBeGreaterThanOrEqual(0);

  const name = ast.firstChildren[declaration];
  const parameter = ast.nextSiblings[name];
  expect(identifierTextForId(ast.parameterTypes[parameter])).toBe("bigint");
  expect(identifierTextForId(ast.returnTypes[declaration])).toBe("bigint");
  expect(functionParameterType(ast, declaration, 0)).toBe("bigint");
  expect(functionReturnType(ast, declaration)).toBe("bigint");
});

test("integer analysis accepts safe integer arithmetic", () => {
  const { ast, index } = expressionIndex("const value = 1 + 2 * 3;", SyntaxKind.BinaryExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, createContext())).toBe(true);
});

test("integer analysis rejects fractional arithmetic", () => {
  const { ast, index } = expressionIndex("const value = 1.5 + 2;", SyntaxKind.BinaryExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, createContext())).toBe(false);
});

test("integer analysis recognizes AST integer columns through scoped table properties", () => {
  const ast = parse(
    "function inspect(scope) { return scope.table.kinds[0]; }",
  );
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  const ctx = createContext();
  const scopeId = writeIntern("scope", ctx);
  ctx.activeFunction = 0;
  ctx.funcParamStarts[0] = 0;
  ctx.funcParamCounts[0] = 1;
  ctx.funcParamNames[0] = scopeId;

  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, ctx)).toBe(true);
});

test("integer analysis recognizes length properties", () => {
  const { ast, index } = expressionIndex("const value = input.length;", SyntaxKind.PropertyAccessExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, createContext())).toBe(true);
});


test("integer call analysis proves arithmetic return paths despite thrown error messages", () => {
  const ast = parse(
    'function align(value: number): number { ' +
    'if (value < 0) throw "invalid value"; ' +
    'return value + (4096 - value % 4096) % 4096; ' +
    '} align(2048);',
  );
  const ctx = createContext();
  collectFunctions(ast, ctx, false);
  let call = -1;
  for (let node = ast.kinds.length - 1; node >= 0; node--) {
    if (ast.kinds[node] === SyntaxKind.CallExpression) {
      call = node;
      break;
    }
  }

  expect(call).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, call, ctx)).toBe(true);
});

test("integer call analysis handles recursive integer returns", () => {
  const ast = parse(
    "function countDown(value: number): number { " +
    "if (value <= 0) return 0; " +
    "return 1 + countDown(value - 1); " +
    "} countDown(3);",
  );
  const ctx = createContext();
  collectFunctions(ast, ctx, false);
  let call = -1;
  for (let node = ast.kinds.length - 1; node >= 0; node--) {
    if (ast.kinds[node] === SyntaxKind.CallExpression) {
      call = node;
      break;
    }
  }

  expect(call).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, call, ctx)).toBe(true);
});

test("integer call analysis rejects a function with fractional return values", () => {
  const ast = parse(
    'function half(value: number): number { return value / 2; } half(8);',
  );
  const ctx = createContext();
  collectFunctions(ast, ctx, false);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);

  expect(call).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, call, ctx)).toBe(false);
});

test("integer analysis recognizes activeFunction on a CompilerContext parameter", () => {
  const ast = parse("function inspect(ctx) { return ctx.activeFunction; }");
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.PropertyAccessExpression);
  const ctx = createContext();
  const nameId = writeIntern("ctx", ctx);
  ctx.activeFunction = 0;
  ctx.funcParamStarts[0] = 0;
  ctx.funcParamCounts[0] = 1;
  ctx.funcParamNames[0] = nameId;

  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, ctx)).toBe(true);
});

test("integer analysis accepts nullish coalescing of safe integers", () => {
  const { ast, index } = expressionIndex("const value = 0 ?? 5;", SyntaxKind.BinaryExpression);
  const ctx = createContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, ctx)).toBe(true);
});

test("integer analysis rejects nullish coalescing with a fractional fallback", () => {
  const { ast, index } = expressionIndex("const value = 0 ?? 5.5;", SyntaxKind.BinaryExpression);
  const ctx = createContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, ctx)).toBe(false);
});


test("integer analysis recognizes AstTable numeric-literal metadata columns", () => {
  const ast = parse(
    "function inspect(table, node) { return table.numericLiteralSafeIntegers[node]; }",
  );
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  const ctx = createContext();
  const tableId = writeIntern("table", ctx);
  const nodeId = writeIntern("node", ctx);

  ctx.activeFunction = 0;
  ctx.funcParamStarts[0] = 0;
  ctx.funcParamCounts[0] = 2;
  ctx.funcParamNames[0] = tableId;
  ctx.funcParamNames[1] = nodeId;

  expect(index).toBeGreaterThanOrEqual(0);
  expect(isIntegerExpression(ast, index, ctx)).toBe(true);
});
