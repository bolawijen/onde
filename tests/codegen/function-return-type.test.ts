import { expect, test } from "bun:test";
import { SyntaxKind, syntaxKindName } from "../../node_modules/syntax";
import { UNRESOLVED } from "../../node_modules/compiler/state";
import { compileStage0 } from "../support/stage0";

async function returnType(source: string): Promise<number> {
  const ctx = await compileStage0(source);
  return ctx.funcReturnTypeKinds[0];
}

test("unresolved compiler state is separate from syntax kinds", () => {
  expect(UNRESOLVED).toBe(255);
  expect(SyntaxKind).not.toHaveProperty("UnresolvedReturnType");
  expect(syntaxKindName(UNRESOLVED)).toBe("SyntaxKind(255)");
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

test("bare return uses VoidKeyword", async () => {
  expect(await returnType("function value() { return; }")).toBe(SyntaxKind.VoidKeyword);
});

test("functions without return statements resolve to VoidKeyword", async () => {
  expect(await returnType("function value() {}")).toBe(SyntaxKind.VoidKeyword);
});

test("conflicting return types resolve to Unknown", async () => {
  expect(await returnType('function value() { return 1; return "value"; }')).toBe(SyntaxKind.Unknown);
});
