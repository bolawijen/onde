import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget, SyntaxKind } from "typescript";
import { evalUserCall } from "../../../src/codegen/calls";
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
