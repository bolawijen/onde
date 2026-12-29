import { expect, test } from "bun:test";
import { compileTemporarySource, removeTemporarySource } from "../support/compile-temporary";

async function expectProgram(source: string): Promise<void> {
  const result = await compileTemporarySource(source);
  try { expect(Bun.spawnSync([result.output]).exitCode).toBe(0); }
  finally { removeTemporarySource(result.directory); }
}

test("selfhost passes a numeric argument to a forward-declared function", async () => {
  await expectProgram("if (identity(42) !== 42) process.exit(1); function identity(value: number) { return value; }");
});

test("selfhost passes a numeric argument to an already-declared function", async () => {
  await expectProgram("function identity(value: number) { return value; } if (identity(23) !== 23) process.exit(1);");
});

test("selfhost rejects wrong argument count for a forward function call", async () => {
  await expect(compileTemporarySource("identity(); function identity(value: number) { return value; }"))
    .rejects.toThrow("function argument count mismatch");
});

test("selfhost passes seven arguments through the stack ABI", async () => {
  await expectProgram("if (seventh(1, 2, 3, 4, 5, 6, 7) !== 7) process.exit(1); function seventh(a: number, b: number, c: number, d: number, e: number, f: number, g: number) { return g; }");
});

test("selfhost passes two numeric arguments in ABI order to a forward function", async () => {
  await expectProgram("if (second(42, 24) !== 24) process.exit(1); function second(first: number, last: number) { return last; }");
});

test("selfhost folds numeric argument expressions before assigning ABI locations", async () => {
  await expectProgram("if (second(40 + 2, 20 + 4) !== 24) process.exit(1); function second(first: number, last: number) { return last; }");
});

test("selfhost returns the sum of two function parameters", async () => {
  await expectProgram("function sum(left: number, right: number) { return left + right; } if (sum(20, 22) !== 42) process.exit(1);");
});

test("selfhost returns the difference of two function parameters", async () => {
  await expectProgram("function difference(left: number, right: number) { return left - right; } if (difference(20, 22) !== -2) process.exit(1);");
});

test("selfhost returns the product of two function parameters", async () => {
  await expectProgram("function product(left: number, right: number) { return left * right; } if (product(6, 7) !== 42) process.exit(1);");
});
