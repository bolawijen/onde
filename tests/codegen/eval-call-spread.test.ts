import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen";
import { pluginCall } from "../../node_modules/codegen/source-plugin-calls";
import { ARG_NUMBER, readArgKind, readArgNumber } from "../../node_modules/codegen/args";
import { writeIntern } from "../../node_modules/codegen/name";
import { SyntaxKind } from "../../node_modules/syntax";
import { compile, parse } from "../harness";

test("source function calls expand nested array literal spread arguments", () => {
  const ctx = compile(
    "function sum(a, b, c, d) { return a + b + c + d; } " +
    "const result = sum(1, ...[2, ...[3]], 4);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([4]);
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source function spread expansion participates in object parameter layout inference", () => {
  const ctx = compile(
    "function read(state) { return state.value; } " +
    "const result = read(...[{ value: 42 }]);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source function calls reject runtime array spreads before lowering arguments", () => {
  const ctx = compile(
    "function sum(a, b) { return a + b; } " +
    "let values = [1, 2]; const result = sum(...values);",
  );

  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes("spread argument that is not a static array literal"),
  )).toBe(true);
});

test("plugin calls receive expanded static literal spread arguments", () => {
  const table = parse(
    'import { accept } from "test"; accept(1, ...[2, ...[3]], 4);',
  );
  const call = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const callee = table.firstChildren[call];
  const ctx = createContext();
  const importId = writeIntern("accept", ctx);
  const received: number[] = [];
  let receivedCount = -1;
  ctx.imports.push(importId);
  ctx.builtins[importId] = (args: number, context: typeof ctx) => {
    receivedCount = context.callArgCounts[args] ?? -1;
    for (let index = 0; index < receivedCount; index++) {
      expect(readArgKind(args, index, context)).toBe(ARG_NUMBER);
      received.push(readArgNumber(args, index, context) ?? Number.NaN);
    }
  };

  expect(pluginCall(0, table, callee, ctx, true, () => false, () => -1)).toBe(true);
  expect(receivedCount).toBe(4);
  expect(received).toEqual([1, 2, 3, 4]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("plugin calls reject runtime spreads without invoking the plugin emitter", () => {
  const table = parse(
    'import { accept } from "test"; let values = [1, 2]; accept(...values);',
  );
  const call = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const callee = table.firstChildren[call];
  const ctx = createContext();
  const importId = writeIntern("accept", ctx);
  let invoked = false;
  ctx.imports.push(importId);
  ctx.builtins[importId] = () => {
    invoked = true;
  };

  expect(pluginCall(0, table, callee, ctx, true, () => false, () => -1)).toBe(false);
  expect(invoked).toBe(false);
  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes("spread argument that is not a static array literal"),
  )).toBe(true);
});

test("expanded source call arguments reserve stack slots after six ABI registers", () => {
  const ctx = compile(
    "function sum(a, b, c, d, e, f, g) { return a + g; } " +
    "const result = sum(1, ...[2, 3, 4, 5, 6, 7]);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.funcParamCounts).toEqual([7]);
  expect(ctx.callFuncs.length).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested calls inside expanded spread arguments preserve earlier ABI registers", () => {
  const ctx = compile(
    "function inner() { return 3; } " +
    "function sum(a, b, c) { return a + b + c; } " +
    "const result = sum(1, ...[2, inner()]);",
  );

  expect(ctx.funcIdentifierIndexes.length).toBe(2);
  expect(ctx.callFuncs.length).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("spread expansion validates final arity before emitting a user call", () => {
  const ctx = compile(
    "function sum(a, b, c) { return a + b + c; } " +
    "const result = sum(1, ...[2]);",
  );

  expect(ctx.callFuncs.length).toBe(0);
  expect(Array.from(ctx.warnings).some(warning =>
    warning.includes("expects 3 arguments but got 2"),
  )).toBe(true);
});
test("source calls reject sparse literal spreads until undefined arguments have an ABI tag", () => {
  const ctx = compile(
    "function accept(a, b, c) { return a; } " +
    "const result = accept(...[1, , 3]);",
  );

  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});

test("native array.push expands nested static literal spread arguments", () => {
  const ctx = compile(
    "let values = [1]; values.push(2, ...[3, ...[4]]);",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native array.push rejects runtime spreads before evaluating the call", () => {
  const ctx = compile(
    "let values = [1]; let more = [2, 3]; values.push(...more);",
  );

  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
