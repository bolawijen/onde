import { expect, test } from "bun:test";
import {
  BIN_ADD, BIN_DIV, BIN_MOD, BIN_MUL, BIN_SUB, BIN_SHL, BIN_SHR, BIN_USHR,
  binOpOf,
} from "../../src/codegen/ops";
import { binOpFromOperator } from "../../src/codegen/eval-operators";
import createContext from "../../src/codegen/context";
import { expr } from "../../src/codegen/eval";
import { canLowerTableElementIndex } from "../../src/codegen/eval-element-access";
import { registerBuffer } from "../../src/codegen/tables";
import { writeIntern, writeNameLocation } from "../../src/name";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

test("operator mapping preserves arithmetic operator identities", () => {
  expect(binOpFromOperator("+")).toBe(BIN_ADD);
  expect(binOpFromOperator("-")).toBe(BIN_SUB);
  expect(binOpFromOperator("*")).toBe(BIN_MUL);
  expect(binOpFromOperator("/")).toBe(BIN_DIV);
  expect(binOpFromOperator("%")).toBe(BIN_MOD);
});

test("operator mapping rejects unsupported operators", () => {
  expect(binOpFromOperator("**")).toBeUndefined();
  expect(binOpFromOperator("===")).toBeUndefined();
  expect(binOpFromOperator("")).toBeUndefined();
});

test("JavaScript shift operators map to distinct backend operations", () => {
  expect(binOpFromOperator("<<")).toBe(BIN_SHL);
  expect(binOpFromOperator(">>")).toBe(BIN_SHR);
  expect(binOpFromOperator(">>>")).toBe(BIN_USHR);
  expect(binOpOf(SyntaxKind.LessThanLessThanToken)).toBe(BIN_SHL);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanToken)).toBe(BIN_SHR);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanGreaterThanToken)).toBe(BIN_USHR);
});



test("nested source element access can be used as an array index", () => {
  const ast = parse("const offset = offsets[patchIndex];");
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  const ctx = createContext();
  registerBuffer("offsets", 8, false, 4, ctx);
  writeNameLocation(writeIntern("patchIndex", ctx), ctx);

  expect(index).toBeGreaterThanOrEqual(0);
  expect(canLowerTableElementIndex(ast, index, ctx)).toBe(true);
});

test("source unary logical-not expressions lower to boolean values", () => {
  const ast = parse("!false;");
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.PrefixUnaryExpression);
  const ctx = createContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(expr(0, ast, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
