import { expect, test } from "bun:test";
import { compile } from "../harness";

test("element index bitwise constants use JavaScript ToInt32 semantics", () => {
  const ctx = compile(
    "let values = [10, 20, 30, 40]; " +
    "const andValue = values[4294967297 & 3]; " +
    "const orValue = values[4294967296 | 1]; " +
    "const xorValue = values[4294967296 ^ 4294967299]; " +
    "const notValue = values[~4294967294];",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript adapter folds bitwise element indexes with 32-bit coercion", () => {
  const ctx = compile(
    "let values = [10, 20, 30, 40]; " +
    "const first = values[4294967296 | 1]; " +
    "const second = values[~4294967294];",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
});
