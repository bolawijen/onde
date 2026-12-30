import { expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { compile, compileAndRun } from "../harness";

function comparisonCode(expression: string): Buffer {
  const ctx = compile(`let value = 42; let result = ${expression};`);
  return Buffer.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
}

test("integer comparison immediates skip the scratch register load", () => {
  const code = comparisonCode("value === 123");
  expect(code.includes(Buffer.from([0x48, 0x83, 0xf8, 123]))).toBe(true);
  expect(code.includes(Buffer.from([0x41, 0xba, 123, 0, 0, 0]))).toBe(false);
});

test("wide comparison literals load once before the register comparison", () => {
  const code = comparisonCode("value < 2147483648");
  const load = Buffer.from([0x49, 0xba, 0, 0, 0, 0x80, 0, 0, 0, 0]);
  const start = code.indexOf(load);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(code.lastIndexOf(load)).toBe(start);
  expect(Array.from(code.subarray(start + load.length, start + load.length + 3)))
    .toEqual([0x4c, 0x39, 0xd0]);
});

test("native comparisons preserve register order, wide integers and mixed floats", async () => {
  const result = await compileAndRun(`
    let x = 123;
    let y = 124;
    let f = 123.5;
    console.log(x === 123);
    console.log(x < 2147483648);
    console.log(x > -2147483649);
    console.log(x < y);
    console.log(y <= x);
    console.log(x < 123.5);
    console.log(f > 123);
    console.log(f > y);
    console.log(y >= f);
    console.log(f > ~1.5);
    console.log(~1.5 < x);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "1\n1\n1\n1\n0\n1\n1\n0\n1\n1\n1\n", stderr: "" });
});

test("only inequality is true for unordered floating comparisons", async () => {
  const result = await compileAndRun(`
    let nan = 0 / 0;
    console.log(nan < 1);
    console.log(1 <= nan);
    console.log(nan === nan);
    console.log(nan !== nan);
    console.log(nan > 0);
    console.log(0 >= nan);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "0\n0\n0\n1\n0\n0\n", stderr: "" });
});
