import { test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/parser/syntax";
import { nodeLength } from "../../node_modules/ast";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

test("stores for initializer, condition, increment, and block rows", () => {
  const ast = parse(toBytes("for (let i = 0; i < 3; i++) {}"));
  const loop = ast.firstChildren[0];
  const init = ast.firstChildren[loop];
  const condition = ast.nextSiblings[init];
  const increment = ast.nextSiblings[condition];
  const body = ast.nextSiblings[increment];
  expect(ast.kinds[loop]).toBe(SyntaxKind.ForStatement);
  expect(ast.kinds[init]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[condition]).toBe(SyntaxKind.BinaryExpression);
  expect(ast.kinds[increment]).toBe(SyntaxKind.PostfixUnaryExpression);
  expect(ast.kinds[body]).toBe(SyntaxKind.Block);
  expect(ast.firstChildren[body]).toBe(-1);
});

test("parses assignment in a for initializer", () => {
  const ast = parse(toBytes("for (fd = 0; fd < 2; fd++) {}"));
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.ForStatement)).toHaveLength(1);
  const assignments = Array.from(ast.kinds).flatMap((kind, index) => kind === SyntaxKind.BinaryExpression ? [index] : []);
  expect(assignments).toHaveLength(2);
  expect(ast.operatorKinds[assignments[0]]).toBe(SyntaxKind.EqualsToken);
});

test("stores an empty loop body", () => {
  const ast = parse(toBytes("for (let i = 0; i < 3; i++);"));
  const loop = ast.firstChildren[0];
  const body = ast.nextSiblings[ast.nextSiblings[ast.nextSiblings[ast.firstChildren[loop]]]];
  expect(ast.kinds[body]).toBe(SyntaxKind.EmptyStatement);
});

test("stores try and catch blocks as nested rows", () => {
  const ast = parse(toBytes("try {} catch (error) {}"));
  const statement = ast.firstChildren[0];
  const body = ast.firstChildren[statement];
  const clause = ast.nextSiblings[body];
  const catchBlock = ast.nextSiblings[ast.firstChildren[clause]];
  expect(ast.kinds[statement]).toBe(SyntaxKind.TryStatement);
  expect(ast.kinds[body]).toBe(SyntaxKind.Block);
  expect(ast.kinds[clause]).toBe(SyntaxKind.CatchClause);
  expect(ast.kinds[catchBlock]).toBe(SyntaxKind.Block);
});

test("parses try-finally blocks", () => {
  const ast = parse(toBytes("try { work(); } finally { cleanup(); }"));
  const statement = ast.firstChildren[0];
  expect(ast.kinds[statement]).toBe(SyntaxKind.TryStatement);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.Block)).toHaveLength(2);
});

test("rejects try without catch or finally and an incomplete finally", () => {
  expect(() => parse(toBytes("try {}"))).toThrow(/expected catch or finally/);
  expect(() => parse(toBytes("try {} finally"))).toThrow(/expected finally block/);
});

test("parses await as a prefix expression", () => {
  const ast = parse(toBytes("await a_promise;"));
  const expression = ast.firstChildren[ast.firstChildren[0]];
  const operand = ast.firstChildren[expression];
  expect(ast.kinds[expression]).toBe(SyntaxKind.AwaitExpression);
  expect(ast.kinds[operand]).toBe(SyntaxKind.Identifier);
  expect(ast.starts[expression]).toBe(0);
});

test("stores for-of binding, iterable, and body one liner", () => {
  const ast = parse(toBytes("for (const item of values);"));
  const loop = ast.firstChildren[0];
  const init = ast.firstChildren[loop];
  const iterable = ast.nextSiblings[init];
  const body = ast.nextSiblings[iterable];
  expect(ast.kinds[loop]).toBe(SyntaxKind.ForOfStatement);
  expect(ast.kinds[init]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[iterable]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[body]).toBe(SyntaxKind.EmptyStatement);
});

test("stores for-of binding, iterable, and body curly", () => {
  const ast = parse(toBytes("for (const item of values){}"));
  const loop = ast.firstChildren[0];
  const init = ast.firstChildren[loop];
  const iterable = ast.nextSiblings[init];
  const body = ast.nextSiblings[iterable];
  expect(ast.kinds[loop]).toBe(SyntaxKind.ForOfStatement);
  expect(ast.kinds[init]).toBe(SyntaxKind.VariableStatement);
  expect(ast.kinds[iterable]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[body]).toBe(SyntaxKind.Block);
});

test("parses array destructuring in a for-of declaration", () => {
  const source = "for (const [name, fn] of entries) {}";
  const ast = parse(toBytes(source));
  const loop = ast.firstChildren[0];
  const declaration = ast.firstChildren[ast.firstChildren[loop]];
  const pattern = ast.firstChildren[declaration];
  const first = ast.firstChildren[pattern];
  const second = ast.nextSiblings[first];
  expect(ast.kinds[loop]).toBe(SyntaxKind.ForOfStatement);
  expect(ast.kinds[pattern]).toBe(SyntaxKind.ArrayBindingPattern);
  expect(ast.kinds[ast.firstChildren[first]]).toBe(SyntaxKind.Identifier);
  expect(ast.kinds[ast.firstChildren[second]]).toBe(SyntaxKind.Identifier);
  expect(nodeLength(ast, pattern)).toBe("[name, fn]".length);
});

test("rejects malformed array destructuring in a for-of declaration", () => {
  expect(() => parse(toBytes("for (const [name, 1] of entries) {}"))).toThrow(/binding name/);
});

test("parses for-of loops with a property assignment target", () => {
  const ast = parse(toBytes("for (state.prop of entries) {}"));
  const loop = ast.firstChildren[0];
  expect(ast.kinds[loop]).toBe(SyntaxKind.ForOfStatement);
  expect(ast.kinds).toContain(SyntaxKind.PropertyAccessExpression);
});

test("parses for-in declarations and assignment targets", () => {
  for (const source of ["for (const key in record) {}", "for (state.key in record) {}"]) {
    const ast = parse(toBytes(source));
    expect(ast.kinds[ast.firstChildren[0]]).toBe(SyntaxKind.ForInStatement);
  }
});

test("rejects for-of loops with a missing iterable", () => {
  expect(() => parse(toBytes("for (state.prop of) {}"))).toThrow();
  expect(() => parse(toBytes("for (const key in) {}"))).toThrow();
});

test("parses comma-separated for increment expressions", () => {
  const ast = parse(toBytes("for (let i = 0; i < 2; i++, j++) {}"));
  expect(ast.kinds).toContain(SyntaxKind.CommaListExpression);
});

test("rejects a trailing comma in a for increment", () => {
  expect(() => parse(toBytes("for (;; i++,) {}"))).toThrow(/expected expression after ','/);
});


test("accepts throw", () => {
  const ast = parse(toBytes('throw new Error("failed");'));
  expect(ast.kinds.includes(SyntaxKind.ThrowStatement)).toBe(true);
});


test("stores omitted classic for clauses as zero-width nodes", () => {
  const ast = parse(toBytes("for (;;) {}"));
  const loop = ast.firstChildren[0];
  const init = ast.firstChildren[loop];
  const condition = ast.nextSiblings[init];
  const increment = ast.nextSiblings[condition];
  const body = ast.nextSiblings[increment];

  expect(Array.from([init, condition, increment], (node) => ast.kinds[node])).toEqual([
    SyntaxKind.OmittedExpression, SyntaxKind.OmittedExpression, SyntaxKind.OmittedExpression,
  ]);
  expect(Array.from([init, condition, increment], (node) => nodeLength(ast, node))).toEqual([0, 0, 0]);
  expect(ast.kinds[body]).toBe(SyntaxKind.Block);
});

test("rejects malformed omitted for clauses", () => {
  expect(() => parse(toBytes("for (; value < 2) {}"))).toThrow(SyntaxError);
});


test("parses continue statements with and without semicolons", () => {
  const ast = parse(toBytes("if (true) { continue; continue }"));
  const conditional = ast.firstChildren[0];
  const condition = ast.firstChildren[conditional];
  const block = ast.nextSiblings[condition];
  const first = ast.firstChildren[block];
  const second = ast.nextSiblings[first];
  expect(ast.kinds[first]).toBe(SyntaxKind.ContinueStatement);
  expect(ast.kinds[second]).toBe(SyntaxKind.ContinueStatement);
});

test("rejects unsupported labels after continue", () => {
  expect(() => parse(toBytes("continue outer;"))).toThrow(/continue labels are not supported/);
});

test("parses unbraced for-of and if body with delete element access", () => {
  const ast = parse(toBytes("for (const key of Object.keys(ctx)) if (!(key in checkpoint)) delete ctx[key];"));
  expect(ast.kinds).toContain(SyntaxKind.ForOfStatement);
  expect(ast.kinds).toContain(SyntaxKind.IfStatement);
  expect(ast.kinds).toContain(SyntaxKind.DeleteExpression);
  expect(ast.kinds).toContain(SyntaxKind.ElementAccessExpression);
});
