import { expect, test } from "bun:test";
import { compile } from "../harness";

test("native arithmetic lowers register addition", () => {
  const ctx = compile("let left = 7; let right = 5; let result = left + right;");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native arithmetic rejects string concatenation instead of adding pointers", () => {
  for (const source of [
    'let result = "left" + "right";',
    'let left = "left"; let result = left + "right";',
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings.some((warning) => warning.includes("BinaryExpression"))).toBe(true);
    expect(ctx.instructs.length).toBe(0);
  }
});

test("native arithmetic handles wide immediates, grouped expressions, and division", () => {
  for (const source of [
    "let result = 4294967296 + 1;",
    "let result = (2 + 3) * 4;",
    "let result = 9 / 2;",
    "if (1 + (8 / 2) > 0) {}",
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});
