import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget, SyntaxKind } from "typescript";
import { evalUserCall } from "../../../src/codegen/call-user-arguments";
import { generateModules } from "../../../src/codegen";
import { typeScriptAstTable } from "../../support/parser/typescript";
import { createContext } from "../../../src/codegen/context";
import { movFloatImm, movImm } from "../../../src/codegen/control-flow";
import { argRegister } from "../../../src/codegen/functions";

test("failed nested argument restores mixed integer and float ABI registers", () => {
  const file = createSourceFile(
    "failed-nested-mixed-function-arguments.ts",
    "target(11, 1.25, unsupported());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(3);

  expect(evalUserCall(call, 0, ctx, (dest, expression, context) => {
    if (expression.kind !== SyntaxKind.CallExpression) return false;
    movImm(argRegister(0), 91, context);
    movImm(argRegister(1), 92, context);
    movImm(dest, 42, context);
    return false;
  })).toBeUndefined();

  const expected = createContext();
  movImm(argRegister(0), 11, expected);
  movFloatImm(argRegister(1), 1.25, expected);
  expected.instructs.push(0x57, 0x56); // save rdi and rsi
  movImm(argRegister(0), 91, expected);
  movImm(argRegister(1), 92, expected);
  movImm(argRegister(2), 42, expected);
  expected.instructs.push(0x5e, 0x5f); // restore rsi and rdi

  const actualBytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const expectedBytes = [...expected.instructs.buffer.subarray(0, expected.instructs.length)];
  expect(actualBytes).toEqual(expectedBytes);
  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.warnings).toHaveLength(1);
});


test("source AST calls preserve mixed earlier arguments across a nested function call", () => {
  const file = createSourceFile(
    "source-nested-mixed-function-arguments.ts",
    "function target(a, b, c) {} function inner() { return 3; } target(11, 1.25, inner());",
    ScriptTarget.Latest,
    true,
  );
  const ctx = createContext();

  generateModules(typeScriptAstTable(file), [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  // The nested call is emitted while evaluating target's third argument.
  expect(ctx.callFuncs).toEqual([1, 0]);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  // callOperands points at the rel32 immediate, one byte after the opcode.
  expect(ctx.callOperands).toHaveLength(2);
  expect(ctx.callFuncs[0]).toBe(1);
  const nestedCall = ctx.callOperands[0] - 1;
  expect(bytes[nestedCall]).toBe(0xe8);
  expect(bytes.slice(nestedCall - 2, nestedCall)).toEqual([0x57, 0x56]);
  const outerCall = ctx.callOperands[1] - 1;
  expect(bytes.slice(outerCall - 2, outerCall)).toEqual([0x5e, 0x5f]);
});

test("source AST failed nested argument restores earlier ABI registers without recording a call", () => {
  const file = createSourceFile(
    "source-failed-nested-function-arguments.ts",
    "function target(a, b, c) {} target(11, 1.25, unsupported());",
    ScriptTarget.Latest,
    true,
  );
  const ctx = createContext();

  generateModules(typeScriptAstTable(file), [], ctx);

  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.callOperands).toEqual([]);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const restore = bytes.findIndex((byte, index) =>
    byte === 0x5e && bytes[index + 1] === 0x5f);
  expect(restore).toBeGreaterThanOrEqual(2);
  expect(bytes.slice(restore - 2, restore)).toEqual([0x57, 0x56]);
  expect(Array.from(ctx.warnings).some((warning) => warning.includes("cannot be lowered"))).toBe(true);
});
