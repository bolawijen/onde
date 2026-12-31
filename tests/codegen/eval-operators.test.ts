import { expect, test } from "bun:test";
import { binOpOf, compoundOpOf, usesImmediateRightOperand, BIN_ADD, BIN_SHL, BIN_SHR, BIN_USHR } from "../../node_modules/codegen/ops";
import { SyntaxKind } from "../../node_modules/syntax";
import { compile } from "../harness";

test("operator mapping preserves arithmetic token identities", () => {
  expect(binOpOf(SyntaxKind.PlusToken)).toBe(BIN_ADD);
  expect(binOpOf(SyntaxKind.LessThanLessThanToken)).toBe(BIN_SHL);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanToken)).toBe(BIN_SHR);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanGreaterThanToken)).toBe(BIN_USHR);
});

test("operator mapping rejects unsupported assignment tokens", () => {
  expect(binOpOf(SyntaxKind.EqualsToken)).toBeUndefined();
  expect(compoundOpOf(SyntaxKind.EqualsToken)).toBeUndefined();
});

test("arithmetic and bitwise source expressions lower", () => {
  const ctx = compile("let value = 8; const sum = value + 2; const mask = value & 3;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("variable shifts lower through the count register", () => {
  const ctx = compile("let value = 8; let amount = 2; const shifted = value >>> amount;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("multiply and divide accept immediate right operands", () => {
  expect(usesImmediateRightOperand(SyntaxKind.AsteriskToken)).toBe(true);
  expect(usesImmediateRightOperand(SyntaxKind.SlashToken)).toBe(true);
  expect(usesImmediateRightOperand(SyntaxKind.PlusToken)).toBe(false);
});
