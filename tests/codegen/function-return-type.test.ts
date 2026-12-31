import { expect, test } from "bun:test";
import { SyntaxKind, syntaxKindName } from "../../node_modules/syntax";
import { compileStage0 } from "../support/stage0";

async function returnType(source: string): Promise<number> {
  const ctx = await compileStage0(source);
  return ctx.funcReturnTypeKinds[0];
}

test("unresolved return analysis has a dedicated non-negative syntax kind", () => {
  expect(SyntaxKind.UnresolvedReturnType).toBe(255);
  expect(syntaxKindName(SyntaxKind.UnresolvedReturnType)).toBe("UnresolvedReturnType");
});

test("number return type uses NumberKeyword", async () => {
  expect(await returnType("function value() { return 42; }")).toBe(SyntaxKind.NumberKeyword);
});

test("string return type uses StringKeyword", async () => {
  expect(await returnType('function value() { return "value"; }')).toBe(SyntaxKind.StringKeyword);
});

test("boolean return type uses BooleanKeyword", async () => {
  expect(await returnType("function value() { return true; }")).toBe(SyntaxKind.BooleanKeyword);
});

test("object return type uses ObjectKeyword", async () => {
  expect(await returnType("function value() { return null; }")).toBe(SyntaxKind.ObjectKeyword);
});

test("explicit void return uses UndefinedKeyword", async () => {
  expect(await returnType("function value() { return; }")).toBe(SyntaxKind.UndefinedKeyword);
});

test("functions without return statements resolve to UndefinedKeyword", async () => {
  expect(await returnType("function value() {}")).toBe(SyntaxKind.UndefinedKeyword);
});

test("conflicting return types resolve to Unknown", async () => {
  expect(await returnType('function value() { return 1; return "value"; }')).toBe(SyntaxKind.Unknown);
});
