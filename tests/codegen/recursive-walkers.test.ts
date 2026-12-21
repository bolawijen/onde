import { expect, test } from "bun:test";
import { appendNode, attachChild, nodeLength } from "../../node_modules/ast";
import createContext from "../../node_modules/codegen/context";
import { collectFunctions } from "../../node_modules/codegen/functions";
import { tableTypeof } from "../../node_modules/codegen/call-types";
import { registerObjectLiteral, materializeObjectLiteral } from "../../node_modules/codegen/object-literal";
import { makeAstTableMutableForTest, parse } from "../harness";
import { SyntaxKind } from "../../node_modules/syntax";

test("function metadata scanners handle deeply nested AST iteratively", () => {
  const table = makeAstTableMutableForTest(parse("function f() { return 1; }"));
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
  // Put a real local at the end of the deep block chain. The metadata
  // scanner must reach it iteratively without treating every AST node as a
  // local stack slot.
  const declaration = appendNode(table, SyntaxKind.VariableDeclaration, -1, table.starts[body], 1);
  const name = appendNode(table, SyntaxKind.Identifier, -1, table.starts[body], 1);
  attachChild(table, parent, declaration);
  attachChild(table, declaration, name);

  const ctx = createContext();
  collectFunctions(table, ctx);
  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcLocalCounts[0]).toBe(1);
  expect(expected).toBeGreaterThan(2000);
});

import { constantNumber } from "../../node_modules/codegen/eval-constants";
import { isBooleanConditionSupported, isStringValue, knownTruthiness } from "../../node_modules/codegen/eval-predicates";

test("static constant analysis stops safely on deeply nested expressions", () => {
  const table = makeAstTableMutableForTest(parse("const value = 1;"));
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
  const table = makeAstTableMutableForTest(parse("const value = 1;"));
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
  const table = makeAstTableMutableForTest(parse("const value = true;"));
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
  const table = makeAstTableMutableForTest(parse("const value = true;"));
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

import { literalNullish, typeofExpression } from "../../node_modules/codegen/call-types";

test("TypeScript return type inference is bounded on deeply nested conditionals", () => {
  let expression: any = { kind: SyntaxKind.TrueKeyword };
  for (let depth = 0; depth < 160; depth++) {
    expression = {
      kind: SyntaxKind.ConditionalExpression,
      condition: { kind: SyntaxKind.TrueKeyword },
      whenTrue: expression,
      whenFalse: { kind: SyntaxKind.TrueKeyword },
    };
  }
  expect(typeofExpression(expression, createContext())).toBeUndefined();
});

test("literal nullishness shares its depth budget with truthiness analysis", () => {
  const table = makeAstTableMutableForTest(parse("const value = null;"));
  const nil = table.kinds.findIndex(kind => kind === SyntaxKind.NullKeyword);
  let expression = nil;
  for (let depth = 0; depth < 160; depth++) {
    const right = appendNode(table, SyntaxKind.NullKeyword, -1, table.starts[nil], 4);
    const parent = appendNode(table, SyntaxKind.BinaryExpression, -1, table.starts[nil], 8);
    table.operatorKinds[parent] = SyntaxKind.QuestionQuestionToken;
    attachChild(table, parent, expression);
    attachChild(table, parent, right);
    expression = parent;
  }
  expect(literalNullish(table, expression, createContext())).toBeUndefined();
});

test("table typeof inference is bounded on deep acyclic conditional trees", () => {
  const table = makeAstTableMutableForTest(parse("const value = true;"));
  const literal = table.kinds.findIndex(kind => kind === SyntaxKind.TrueKeyword);
  const start = table.starts[literal];
  const length = nodeLength(table, literal);
  const makeTrue = () => appendNode(table, SyntaxKind.TrueKeyword, -1, start, length, false);
  let expression = makeTrue();
  for (let depth = 0; depth < 160; depth++) {
    const parent = appendNode(table, SyntaxKind.ConditionalExpression, -1, start, length, false);
    attachChild(table, parent, makeTrue());
    attachChild(table, parent, expression);
    attachChild(table, parent, makeTrue());
    expression = parent;
  }
  expect(tableTypeof(table, expression, createContext())).toBeUndefined();
});

function appendNestedObjectProperties(table: ReturnType<typeof parse>, root: number, count: number): void {
  const property = table.firstChildren[root];
  const name = property < 0 ? -1 : table.firstChildren[property];
  const nested = name < 0 ? -1 : table.nextSiblings[name];
  if (property < 0 || name < 0 || nested < 0) throw new Error("expected { child: {} } object fixture");
  const nameStart = table.starts[name];
  const nameLength = nodeLength(table, name);
  const propertyStart = table.starts[property];
  const propertyLength = nodeLength(table, property);
  const nestedStart = table.starts[nested];
  const nestedLength = nodeLength(table, nested);
  const nameId = table.nameIds[name];
  let current = nested;
  for (let depth = 0; depth < count; depth++) {
    const nextProperty = appendNode(table, SyntaxKind.PropertyAssignment, -1, propertyStart, propertyLength, false);
    const nextName = appendNode(table, SyntaxKind.Identifier, -1, nameStart, nameLength, false);
    table.nameIds[nextName] = nameId;
    const nextObject = appendNode(table, SyntaxKind.ObjectLiteralExpression, -1, nestedStart, nestedLength, false);
    attachChild(table, nextProperty, nextName);
    attachChild(table, nextProperty, nextObject);
    attachChild(table, current, nextProperty);
    current = nextObject;
  }
}


test("object layout registration accepts exactly the configured recursion depth", () => {
  const table = makeAstTableMutableForTest(parse("const value = { child: {} };"));
  const root = table.kinds.findIndex(kind => kind === SyntaxKind.ObjectLiteralExpression);
  appendNestedObjectProperties(table, root, 62);
  expect(registerObjectLiteral(table, root, createContext())).toBeDefined();
});

test("object materialization accepts exactly the configured recursion depth", () => {
  const table = makeAstTableMutableForTest(parse("const value = { child: {} };"));
  const root = table.kinds.findIndex(kind => kind === SyntaxKind.ObjectLiteralExpression);
  appendNestedObjectProperties(table, root, 62);
  expect(materializeObjectLiteral(0, table, root, createContext(), () => true)).toBeDefined();
});

test("reentrant object materialization has an independent recursion budget", () => {
  const outerTable = makeAstTableMutableForTest(parse("const value = { child: fallback };"));
  const outerRoot = outerTable.kinds.findIndex(kind => kind === SyntaxKind.ObjectLiteralExpression);
  const nestedTable = makeAstTableMutableForTest(parse("const value = { child: {} };"));
  const nestedRoot = nestedTable.kinds.findIndex(kind => kind === SyntaxKind.ObjectLiteralExpression);
  appendNestedObjectProperties(nestedTable, nestedRoot, 62);

  let reentered = false;
  const result = materializeObjectLiteral(0, outerTable, outerRoot, createContext(), () => {
    if (!reentered) {
      reentered = true;
      expect(materializeObjectLiteral(0, nestedTable, nestedRoot, createContext(), () => true)).toBeDefined();
    }
    return true;
  });

  expect(reentered).toBe(true);
  expect(result).toBeDefined();
});

test("object layout registration rejects excessive nested object depth", () => {
  const table = makeAstTableMutableForTest(parse("const value = { child: {} };"));
  const root = table.kinds.findIndex(kind => kind === SyntaxKind.ObjectLiteralExpression);
  appendNestedObjectProperties(table, root, 80);
  expect(registerObjectLiteral(table, root, createContext())).toBeUndefined();
});

test("object materialization rejects excessive nested object depth", () => {
  const table = makeAstTableMutableForTest(parse("const value = { child: {} };"));
  const root = table.kinds.findIndex(kind => kind === SyntaxKind.ObjectLiteralExpression);
  appendNestedObjectProperties(table, root, 80);
  expect(materializeObjectLiteral(0, table, root, createContext(), () => true)).toBeUndefined();
});
