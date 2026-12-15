import { expect, test } from "bun:test";
import { BIN_ADD, BIN_DIV, BIN_MOD, BIN_MUL, BIN_SUB } from "../../src/codegen/ops";
import { nativeBinOp } from "../../src/codegen/eval-operators";

test("native operator mapping preserves arithmetic operator identities", () => {
  expect(nativeBinOp("+")).toBe(BIN_ADD);
  expect(nativeBinOp("-")).toBe(BIN_SUB);
  expect(nativeBinOp("*")).toBe(BIN_MUL);
  expect(nativeBinOp("/")).toBe(BIN_DIV);
  expect(nativeBinOp("%")).toBe(BIN_MOD);
});

test("native operator mapping rejects unsupported operators", () => {
  expect(nativeBinOp("**")).toBeUndefined();
  expect(nativeBinOp("===")).toBeUndefined();
  expect(nativeBinOp("")).toBeUndefined();
});
