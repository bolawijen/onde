import { expect, test } from "bun:test";
import { compile } from "../harness";
import { createSourceFile, ScriptTarget } from "typescript";
import { containsDivMod } from "../../src/codegen/calls";

test("native arithmetic lowers register addition", () => {
  const ctx = compile("let left = 7; let right = 5; let result = left + right;");

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if comparisons materialize wide positive and negative integer operands", () => {
  for (const source of [
    "let value = 0; if (value < 4294967296) {}",
    "let value = 0; if (4294967296 > value) {}",
    "let value = 0; if (value > -2147483649) {}",
    "let value = 0; if (-2147483649 < value) {}",
    "let value = 0; if (value <= 9007199254740991) {}",
    "let value = 0; if (value >= -9007199254740991) {}",
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("native if conditions read nested Bytes lengths in safe-integer expressions", () => {
  const ctx = compile(`
    let context = { instructs: new Bytes(32), internPool: new Bytes(32) };
    if (Number.isSafeInteger(64 + context.instructs.length + context.internPool.length) &&
        64 + context.instructs.length + context.internPool.length > 0xffffffff) {}
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if conditions lower negated safe-integer checks and chained overflow guards", () => {
  const ctx = compile(`
    const ELF_CODE_OFFSET = 64;
    let context = { instructs: new Bytes(32), internPool: new Bytes(32) };
    if (!Number.isSafeInteger(ELF_CODE_OFFSET + context.instructs.length + context.internPool.length) ||
        ELF_CODE_OFFSET + context.instructs.length + context.internPool.length > 0xffffffff ||
        0x400000 + ELF_CODE_OFFSET + context.instructs.length + context.internPool.length > 0x1_0000_0000)
      throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if conditions preserve nested Bytes layouts returned from functions", () => {
  const ctx = compile(`
    function createContext() {
      return { instructs: new Bytes(32), internPool: new Bytes(32) };
    }
    const context = createContext();
    if (!Number.isSafeInteger(64 + context.instructs.length + context.internPool.length) ||
        64 + context.instructs.length + context.internPool.length > 0xffffffff ||
        0x400000 + 64 + context.instructs.length + context.internPool.length > 0x1_0000_0000)
      throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native if comparisons keep signed 32-bit immediate boundaries", () => {
  for (const source of [
    "let value = 0; if (value >= -2147483648) {}",
    "let value = 0; if (value <= 2147483647) {}",
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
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


test("call lowering scans structural AST children for nested div/mod operations", () => {
  const nested = createSourceFile(
    "nested.ts",
    "const value = left + (right / divisor);",
    ScriptTarget.Latest,
    true,
  );
  const initializer = (nested.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0].initializer!;
  expect(containsDivMod(initializer)).toBe(true);

  const plain = createSourceFile(
    "plain.ts",
    "const value = left + (right * factor);",
    ScriptTarget.Latest,
    true,
  );
  const plainInitializer = (plain.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0].initializer!;
  expect(containsDivMod(plainInitializer)).toBe(false);
});
