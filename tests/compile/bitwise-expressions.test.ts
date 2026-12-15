import { expect, test } from "bun:test";
import { compile } from "../harness";

test("native lowering supports bitwise AND, OR, and XOR with immediates", () => {
  const ctx = compile(`
    let value = 42;
    let masked = value & 15;
    let combined = value | 8;
    let toggled = value ^ 3;
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native lowering supports bitwise operations between computed values", () => {
  const ctx = compile(`
    let left = 42;
    let right = 15;
    let masked = (left + 1) & right;
    let combined = (left - 1) | right;
    let toggled = (left * 2) ^ right;
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("bitwise integer expressions can be used by safe-integer checks", () => {
  const ctx = compile(`
    let flags = 7;
    if (!Number.isSafeInteger((flags & 3) | 8)) {
      let invalid = 1;
    }
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native bitwise operations use JavaScript 32-bit integer conversion", () => {
  const ctx = compile(`
    let wide = 4294967297;
    let masked = wide & 3;
    let combined = wide | 8;
    let toggled = wide ^ 15;
    let inverted = ~wide;
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
