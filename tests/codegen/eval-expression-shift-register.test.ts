import { expect, test } from "bun:test";
import type * as ts from "typescript";
import { createContext } from "../../node_modules/codegen/context";
import { generate } from "../../node_modules/codegen";
import { parse } from "../harness";
import {
  movReg, popReg, pushReg, signExtend32To64,
} from "../../node_modules/codegen/control-flow";
import {
  shiftLeft32Cl, shiftRight32ArithmeticCl, shiftRight32LogicalImm,
} from "../../node_modules/codegen/bitwise";
import { applyExpressionBinaryOperation } from "../../node_modules/codegen/eval-expression-arithmetic";
import { BIN_SHL, BIN_SHR, BIN_USHR } from "../../node_modules/codegen/ops";

function compileShift(op: number, right: { reg: number } | { imm: number }) {
  const context = createContext();
  const result = applyExpressionBinaryOperation(1, op, {} as ts.Expression, context, {
    evaluate: () => false,
    resolveOperand: () => right,
    containsDivMod: () => false,
  });
  expect(result).toBe(true);
  return context.instructs.buffer.subarray(0, context.instructs.length);
}

test("left shift preserves an RCX destination when the count is in R10", () => {
  const actual = compileShift(BIN_SHL, { reg: 10 });
  const expected = createContext();
  movReg(11, 1, expected);
  pushReg(1, expected);
  movReg(1, 10, expected);
  shiftLeft32Cl(11, expected);
  popReg(1, expected);
  signExtend32To64(11, expected);
  movReg(1, 11, expected);

  expect(Array.from(actual)).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});

test("arithmetic right shift preserves an RCX destination when the count is in R11", () => {
  const actual = compileShift(BIN_SHR, { reg: 11 });
  const expected = createContext();
  movReg(10, 1, expected);
  pushReg(1, expected);
  movReg(1, 11, expected);
  shiftRight32ArithmeticCl(10, expected);
  popReg(1, expected);
  signExtend32To64(10, expected);
  movReg(1, 10, expected);

  expect(Array.from(actual)).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});

test("unsigned right shift preserves an RCX destination with an immediate count", () => {
  const actual = compileShift(BIN_USHR, { imm: 3 });
  const expected = createContext();
  movReg(10, 1, expected);
  shiftRight32LogicalImm(10, 3, expected);
  movReg(1, 10, expected);

  expect(Array.from(actual)).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});

test("fourth user-call argument lowers a register-count shift in RCX", () => {
  const table = parse(
    "function consume(first: number, second: number, third: number, fourth: number) { " +
    "return fourth; } " +
    "function run(left: number, count: number) { " +
    "return consume(1, 2, 3, left << count); } " +
    "const result = run(8, 1);",
  );
  const context = createContext();

  generate(table, context);

  expect(Array.from(context.warnings)).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});
