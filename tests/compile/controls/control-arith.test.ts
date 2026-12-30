import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../../harness";
import { createContext } from "../../../node_modules/codegen/context";
import { movImm } from "../../../node_modules/codegen/control-flow";

async function expectOutput(source: string, stdout: string): Promise<void> {
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(stdout);
  expect(result.stderr).toBe("");
}

function registerMultiplyIndex(bytes: Uint8Array): number {
  for (let index = 0; index + 3 < bytes.length; index++) {
    if ((bytes[index] & 0xf8) === 0x48 && bytes[index + 1] === 0x0f &&
        bytes[index + 2] === 0xaf && (bytes[index + 3] & 0xc0) === 0xc0)
      return index;
  }
  return -1;
}

function registerAddImmediateIndex(bytes: Uint8Array, value: number): number {
  for (let index = 0; index + 3 < bytes.length; index++) {
    if ((bytes[index] & 0xf8) === 0x48 && bytes[index + 1] === 0x83 &&
        (bytes[index + 2] & 0xf8) === 0xc0 && bytes[index + 3] === value)
      return index;
  }
  return -1;
}

test("arith: adds two constants", async () => {
  await expectOutput("console.log(2 + 3);", "5\n");
});

test("arith: subtracts two variables", async () => {
  await expectOutput(`
    let left = 10;
    let right = 4;
    console.log(left - right);
  `, "6\n");
});

test("arith: multiplies two variables", async () => {
  await expectOutput(`
    let left = 6;
    let right = 7;
    console.log(left * right);
  `, "42\n");
});

test("arith: divides two variables", async () => {
  await expectOutput(`
    let dividend = 20;
    let divisor = 4;
    if (dividend / divisor === 5) console.log("five");
    else console.log("wrong");
  `, "five\n");
});

test("arith: takes the remainder of two variables", async () => {
  await expectOutput(`
    let dividend = 17;
    let divisor = 5;
    console.log(dividend % divisor);
  `, "2\n");
});

test("arith: honours operator precedence", async () => {
  await expectOutput("console.log(4 + 3 * 2);", "10\n");
});

test("arith: applies compound assignments", async () => {
  await expectOutput(`
    let value = 3;
    value += 4;
    value *= 2;
    value -= 5;
    console.log(value);
  `, "9\n");
});

test("arith: reassigns from an expression", async () => {
  await expectOutput(`
    let value = 10;
    value = value + 5;
    console.log(value);
  `, "15\n");
});

test("arith: negates an operand", async () => {
  await expectOutput(`
    let value = 3;
    console.log(-value);
  `, "-3\n");
});

test("mov immediate sign-extends a negative value", () => {
  const ctx = createContext();
  movImm(12, -5, ctx);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length)))
    .toEqual([0x49, 0xc7, 0xc4, 0xfb, 0xff, 0xff, 0xff]);
});

test("mov immediate preserves bits above the 32-bit range", () => {
  const ctx = createContext();
  movImm(12, 0x1_0000_0000, ctx);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length)))
    .toEqual([0x49, 0xbc, 0, 0, 0, 0, 1, 0, 0, 0]);
});

test("mov immediate rejects integers beyond JavaScript exact precision", () => {
  const ctx = createContext();
  expect(() => movImm(12, Number.MAX_SAFE_INTEGER + 1, ctx)).toThrow(RangeError);
  expect(ctx.instructs.length).toBe(0);
});

test("arith: encodes register multiplication followed by immediate addition", () => {
  const ctx = compile(`
    let left = 6;
    let right = 7;
    let result = left * right + 3;
  `);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  const multiply = registerMultiplyIndex(bytes);
  const add = registerAddImmediateIndex(bytes, 3);
  expect(multiply).toBeGreaterThanOrEqual(0);
  expect(add).toBeGreaterThan(multiply);
});
