import { expect, test } from "bun:test";
import { createContext, generate } from "../../src/codegen";
import { pluginCall } from "../../src/codegen/source-plugin-calls";
import { ARG_NUMBER, readArgKind, readArgNumber } from "../../src/codegen/args";
import { writeIntern } from "../../src/name";
import { SyntaxKind } from "../../src/parser/syntax";
import { compile, parse } from "../harness";

test("source function calls expand nested array literal spread arguments", () => {
  const ctx = compile(
    "function sum(a, b, c, d) { return a + b + c + d; } " +
    "const result = sum(1, ...[2, ...[3]], 4);",
  );

  expect(ctx.funcNames.length).toBe(1);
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

  expect(ctx.funcNames.length).toBe(1);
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
