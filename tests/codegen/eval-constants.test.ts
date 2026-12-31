import { expect, test } from "bun:test";
import { fold, isNullishConstant, UNDEFINED_VALUE } from "../../node_modules/codegen/value-constants";
import { SyntaxKind } from "../../node_modules/syntax";
import {
  readNumericConstant, resetNumericConstants, writeIntern, writeNumericConstant,
} from "../../node_modules/codegen/name";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";

function createSymbolContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}

test("constant arithmetic folds through the value layer", () => {
  expect(fold(1, 2, SyntaxKind.PlusToken)).toBe(3);
  expect(fold(10, 4, SyntaxKind.MinusToken)).toBe(6);
  expect(fold(3, 7, SyntaxKind.AsteriskToken)).toBe(21);
});

test("constant equality preserves JavaScript primitive comparisons", () => {
  expect(fold(2, 2, SyntaxKind.EqualsEqualsEqualsToken)).toBe(true);
  expect(fold(2, 3, SyntaxKind.ExclamationEqualsEqualsToken)).toBe(true);
});

test("constant division preserves fractional Number results", () => {
  expect(fold(5, 2, SyntaxKind.SlashToken)).toBe(2.5);
});

test("constant division preserves a second fractional Number result", () => {
  expect(fold(9, 2, SyntaxKind.SlashToken)).toBe(4.5);
});

test("numeric constants retain identifier-owned values", () => {
  const ctx = createSymbolContext();
  const id = writeIntern("answer", ctx);
  writeNumericConstant(id, 42, ctx);
  expect(readNumericConstant(id, ctx)).toBe(42);
});

test("reset clears numeric constants without deleting identifier rows", () => {
  const ctx = createSymbolContext();
  const id = writeIntern("answer", ctx);
  writeNumericConstant(id, 42, ctx);
  resetNumericConstants(ctx);
  expect(readNumericConstant(id, ctx)).toBeUndefined();
  writeNumericConstant(id, 7, ctx);
  expect(readNumericConstant(id, ctx)).toBe(7);
});

test("nullish constant detection groups null and the undefined sentinel", () => {
  expect(isNullishConstant(null)).toBe(true);
  expect(isNullishConstant(UNDEFINED_VALUE)).toBe(true);
  expect(isNullishConstant(0)).toBe(false);
  expect(isNullishConstant(undefined)).toBe(false);
});
