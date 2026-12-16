import { expect, test } from "bun:test";
import { BIN_ADD, BIN_DIV, BIN_MOD, BIN_MUL, BIN_POW, BIN_SUB } from "../../src/codegen/ops";
import { binOpFromOperator } from "../../src/codegen/eval-operators";

test("operator mapping preserves arithmetic operator identities", () => {
  expect(binOpFromOperator("+")).toBe(BIN_ADD);
  expect(binOpFromOperator("-")).toBe(BIN_SUB);
  expect(binOpFromOperator("*")).toBe(BIN_MUL);
  expect(binOpFromOperator("/")).toBe(BIN_DIV);
  expect(binOpFromOperator("%")).toBe(BIN_MOD);
});

test("operator mapping rejects unsupported operators", () => {
  expect(binOpFromOperator("**")).toBe(BIN_POW);
  expect(binOpFromOperator("===")).toBeUndefined();
  expect(binOpFromOperator("")).toBeUndefined();
});
