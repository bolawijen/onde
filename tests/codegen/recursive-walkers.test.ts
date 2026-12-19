import { expect, test } from "bun:test";
import { appendNode, attachChild } from "../../node_modules/ast";
import createContext from "../../node_modules/codegen/context";
import { collectFunctions } from "../../node_modules/codegen/functions";
import { parse } from "../harness";
import { SyntaxKind } from "../../node_modules/syntax";

test("function metadata scanners handle deeply nested AST iteratively", () => {
  const table = parse("function f() { return 1; }");
  const functionNode = table.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
  let body = table.firstChildren[functionNode];
  while (body !== -1 && table.kinds[body] !== SyntaxKind.Block) body = table.nextSiblings[body];
  expect(body).toBeGreaterThanOrEqual(0);
  let parent = body;
  for (let depth = 0; depth < 2048; depth++) {
    const nested = appendNode(table, SyntaxKind.Block, -1, table.starts[body], 1);
    attachChild(table, parent, nested);
    parent = nested;
  }
  const pending = [body];
  let expected = 0;
  while (pending.length > 0) {
    const node = pending.pop()!;
    expected++;
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child]) pending.push(child);
  }
  const ctx = createContext();
  collectFunctions(table, ctx);
  expect(ctx.funcNames.length).toBe(1);
  expect(ctx.funcLocalCounts[0]).toBe(expected);
});

import { constantNumber } from "../../node_modules/codegen/eval-constants";
import { isBooleanConditionSupported, isStringValue, knownTruthiness } from "../../node_modules/codegen/eval-predicates";

test("static constant analysis stops safely on deeply nested expressions", () => {
  const table = parse("const value = 1;");
  const literal = table.kinds.findIndex(kind => kind === SyntaxKind.NumericLiteral);
  let expression = literal;
  for (let depth = 0; depth < 256; depth++) {
    const parent = appendNode(table, SyntaxKind.ParenthesizedExpression, -1, table.starts[literal], 1);
    attachChild(table, parent, expression);
    expression = parent;
  }
  expect(constantNumber(table, expression, createContext())).toBeUndefined();
});

test("string-value analysis is bounded on deeply nested expressions", () => {
  const table = parse("const value = 1;");
  const literal = table.kinds.findIndex(kind => kind === SyntaxKind.NumericLiteral);
  let expression = literal;
  for (let depth = 0; depth < 256; depth++) {
    const parent = appendNode(table, SyntaxKind.ParenthesizedExpression, -1, table.starts[literal], 1);
    attachChild(table, parent, expression);
    expression = parent;
  }
  expect(isStringValue(table, expression, createContext())).toBe(false);
});

test("known truthiness unwraps deeply parenthesized expressions iteratively", () => {
  const table = parse("const value = true;");
  const literal = table.kinds.findIndex(kind => kind === SyntaxKind.TrueKeyword);
  let expression = literal;
  for (let depth = 0; depth < 2048; depth++) {
    const parent = appendNode(table, SyntaxKind.ParenthesizedExpression, -1, table.starts[literal], 1);
    attachChild(table, parent, expression);
    expression = parent;
  }
  expect(knownTruthiness(table, expression, createContext())).toBe(true);
});

test("boolean condition inference rejects excessive logical nesting without overflowing", () => {
  const table = parse("const value = true;");
  const literal = table.kinds.findIndex(kind => kind === SyntaxKind.TrueKeyword);
  let expression = literal;
  for (let depth = 0; depth < 256; depth++) {
    const right = appendNode(table, SyntaxKind.TrueKeyword, -1, table.starts[literal], 4);
    const parent = appendNode(table, SyntaxKind.BinaryExpression, -1, table.starts[literal], 8);
    table.operatorKinds[parent] = SyntaxKind.BarBarToken;
    attachChild(table, parent, expression);
    attachChild(table, parent, right);
    expression = parent;
  }
  expect(isBooleanConditionSupported(table, expression, createContext())).toBe(false);
});
