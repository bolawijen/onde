import { expect, test } from "bun:test";
import type * as ts from "typescript";
import { createContext } from "../../node_modules/codegen/context";
import { generate } from "../../node_modules/codegen";
import { parse } from "../harness";
import {
  addImm, movImm, movReg, popReg, pushReg, signExtend32To64, subImm,
} from "../../node_modules/codegen/control-flow";
import {
  shiftLeft32Cl, shiftRight32ArithmeticCl, shiftRight32LogicalImm,
} from "../../node_modules/codegen/bitwise";
import { applyExpressionBinaryOperation } from "../../node_modules/codegen/eval-expression-arithmetic";
import { applyBinaryOperation } from "../../node_modules/codegen/eval-arithmetic";
import { SyntaxKind } from "../../node_modules/syntax";
import { BIN_SHL, BIN_SHR, BIN_USHR } from "../../node_modules/codegen/ops";

function compileShift(op: number, right: { reg: number } | { imm: number }) {
  const context = createContext();
  const result = applyExpressionBinaryOperation(1, op, {} as ts.Expression, context, {
    evaluate: () => false,
    resolveOperand: () => right,
    containsDivMod: () => false,
    containsCall: () => false,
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

test("table shift evaluates a computed count without losing an RCX destination", () => {
  const table = parse("left << (count + 1);");
  const index = table.kinds.findIndex((kind, node) =>
    kind === SyntaxKind.BinaryExpression &&
    table.operatorKinds[node] === SyntaxKind.LessThanLessThanToken,
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const context = createContext();
  let evaluatedRegister = -1;

  const result = applyBinaryOperation(1, BIN_SHL, table, right, context, (dest) => {
    evaluatedRegister = dest;
    movImm(dest, 2, context);
    return true;
  });

  expect(result).toBe(true);
  expect(evaluatedRegister).toBe(11);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("fourth user-call argument lowers an arithmetic right shift in RCX", () => {
  const table = parse(
    "function consume(first: number, second: number, third: number, fourth: number) { " +
    "return fourth; } " +
    "function run(left: number, count: number) { " +
    "return consume(1, 2, 3, left >> count); } " +
    "const result = run(8, 1);",
  );
  const context = createContext();

  generate(table, context);

  expect(Array.from(context.warnings)).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("fourth user-call argument lowers an unsigned right shift in RCX", () => {
  const table = parse(
    "function consume(first: number, second: number, third: number, fourth: number) { " +
    "return fourth; } " +
    "function run(left: number, count: number) { " +
    "return consume(1, 2, 3, left >>> count); } " +
    "const result = run(8, 1);",
  );
  const context = createContext();

  generate(table, context);

  expect(Array.from(context.warnings)).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("fourth user-call argument keeps nested shift-count calls stack aligned", () => {
  const table = parse(
    "function next(value: number) { return value + 1; } " +
    "function consume(first: number, second: number, third: number, fourth: number) { " +
    "return fourth; } " +
    "function run(left: number) { " +
    "return consume(1, 2, 3, left << next(1)); } " +
    "const result = run(8);",
  );
  const context = createContext();

  generate(table, context);

  expect(Array.from(context.warnings)).toEqual([]);
  expect(context.instructs.length).toBeGreaterThan(0);
});

test("computed TS-AST shift counts preserve RCX across nested evaluation", () => {
  const context = createContext();
  const expression = { kind: SyntaxKind.BinaryExpression } as ts.Expression;
  const result = applyExpressionBinaryOperation(1, BIN_SHL, expression, context, {
    resolveOperand: () => undefined,
    containsDivMod: () => false,
    containsCall: () => false,
    evaluate: (dest, _node, ctx) => {
      movImm(1, 99, ctx);
      movImm(dest, 2, ctx);
      return true;
    },
  });
  const expected = createContext();
  subImm(4, 8, expected);
  pushReg(1, expected);
  movImm(1, 99, expected);
  movImm(0, 2, expected);
  popReg(1, expected);
  addImm(4, 8, expected);
  movReg(10, 1, expected);
  pushReg(1, expected);
  movReg(1, 0, expected);
  shiftLeft32Cl(10, expected);
  popReg(1, expected);
  signExtend32To64(10, expected);
  movReg(1, 10, expected);

  expect(result).toBe(true);
  expect(Array.from(context.instructs.buffer.subarray(0, context.instructs.length))).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});

test("call-expression shift count preserves RAX across nested calls", () => {
  const context = createContext();
  const expression = { kind: SyntaxKind.CallExpression } as ts.Expression;
  const result = applyExpressionBinaryOperation(0, BIN_SHL, expression, context, {
    resolveOperand: () => undefined,
    containsDivMod: () => false,
    containsCall: () => true,
    evaluate: (dest, _node, ctx) => {
      movImm(0, 99, ctx);
      movImm(dest, 2, ctx);
      return true;
    },
  });
  const expected = createContext();
  subImm(4, 8, expected);
  pushReg(0, expected);
  movImm(0, 99, expected);
  movImm(11, 2, expected);
  popReg(0, expected);
  addImm(4, 8, expected);
  pushReg(1, expected);
  movReg(1, 11, expected);
  shiftLeft32Cl(0, expected);
  popReg(1, expected);
  signExtend32To64(0, expected);

  expect(result).toBe(true);
  expect(Array.from(context.instructs.buffer.subarray(0, context.instructs.length))).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});

test("table shift preserves RAX while evaluating a nested call for its count", () => {
  const table = parse("left << next(count);");
  const index = table.kinds.findIndex((kind, node) =>
    kind === SyntaxKind.BinaryExpression &&
    table.operatorKinds[node] === SyntaxKind.LessThanLessThanToken,
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const context = createContext();
  let evaluatedRegister = -1;

  const result = applyBinaryOperation(0, BIN_SHL, table, right, context, (dest) => {
    evaluatedRegister = dest;
    movImm(0, 99, context);
    movImm(dest, 2, context);
    return true;
  });
  const expected = createContext();
  subImm(4, 8, expected);
  pushReg(0, expected);
  movImm(0, 99, expected);
  movImm(10, 2, expected);
  popReg(0, expected);
  addImm(4, 8, expected);
  pushReg(1, expected);
  movReg(1, 10, expected);
  shiftLeft32Cl(0, expected);
  popReg(1, expected);
  signExtend32To64(0, expected);

  expect(result).toBe(true);
  expect(evaluatedRegister).toBe(10);
  expect(Array.from(context.instructs.buffer.subarray(0, context.instructs.length))).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});

test("call-expression shift count preserves RCX across nested calls", () => {
  const context = createContext();
  const expression = { kind: SyntaxKind.CallExpression } as ts.Expression;
  const result = applyExpressionBinaryOperation(1, BIN_SHL, expression, context, {
    resolveOperand: () => undefined,
    containsDivMod: () => false,
    containsCall: () => true,
    evaluate: (dest, _node, ctx) => {
      movImm(1, 99, ctx);
      movImm(dest, 2, ctx);
      return true;
    },
  });
  const expected = createContext();
  subImm(4, 8, expected);
  pushReg(1, expected);
  movImm(1, 99, expected);
  movImm(0, 2, expected);
  popReg(1, expected);
  addImm(4, 8, expected);
  movReg(10, 1, expected);
  pushReg(1, expected);
  movReg(1, 0, expected);
  shiftLeft32Cl(10, expected);
  popReg(1, expected);
  signExtend32To64(10, expected);
  movReg(1, 10, expected);

  expect(result).toBe(true);
  expect(Array.from(context.instructs.buffer.subarray(0, context.instructs.length))).toEqual(
    Array.from(expected.instructs.buffer.subarray(0, expected.instructs.length)),
  );
});
