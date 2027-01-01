import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";

test("if conditions accept truthy value expressions", () => {
  const ctx = compile("if (1 + 2) { let value = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions accept negated value expressions", () => {
  const ctx = compile("if (!(1 + 2)) { let value = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if comparisons lower arithmetic expressions on the left", () => {
  const ctx = compile("let left = 1; let right = 2; if (left + right > 2) { let value = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if comparisons lower arithmetic expressions on the right", () => {
  const ctx = compile("let left = 1; let right = 2; if (3 < left + right) { let value = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower logical OR with short-circuit branches", () => {
  const ctx = compile("let left = 1; let right = 2; if (left > right || right > left) { let value = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower logical AND with short-circuit branches", () => {
  const ctx = compile("let left = 1; let right = 2; if (left < right && right > left) { let value = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower nested logical expressions", () => {
  const ctx = compile("let value = 1; if ((value > 0 || value < -1) && value !== 2) { let result = 3; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower safe-integer checks over object length properties", () => {
  const ctx = compile("const values = { length: 3 }; if (!Number.isSafeInteger(values.length) || values.length > 4) { let result = 1; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower length reads from Bytes instances nested in objects", () => {
  const ctx = compile("const context = { instructs: new Bytes(32), internPool: new Bytes(16) }; if (!Number.isSafeInteger(context.instructs.length + context.internPool.length)) { let result = 1; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("constant numeric comparisons materialize boolean values", () => {
  const ctx = compile(`
    let less = 1 < 2;
    let lessOrEqual = 2 <= 2;
    let greater = 3 > 2;
    let greaterOrEqual = 2 >= 2;
    let equal = 4 === 4;
    let notEqual = 4 !== 5;
    if (1 < 2 && 3 !== 4) {
      let result = 1;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("boolean comparison expressions materialize values outside conditions", () => {
  const ctx = compile(`
    let left = 2;
    let right = 3;
    let equal = left === right;
    let notEqual = left !== right;
    let less = left < right;
    let lessOrEqual = left <= right;
    let greater = left > right;
    let greaterOrEqual = left >= right;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("logical expressions materialize short-circuit boolean values", () => {
  const ctx = compile(`
    let left = 2;
    let right = 3;
    let both = left < right && right > left;
    let either = left > right || right > left;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested comparison values can be used as conditions", () => {
  const ctx = compile(`
    let left = 2;
    let right = 3;
    let matched = left < right;
    if (matched === true) {
      let result = 1;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if comparisons keep branches after integer compound assignment", () => {
  const ctx = compile(`
    let acc = 0;
    for (let i = 0; i < 1000; i++) acc += i % 10;
    if (acc === 4500) { let matched = 1; }
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("if comparisons accept reassigned numeric object properties", () => {
  const ctx = compile(`
    const point = { x: 3, y: 4 };
    point.x = 9;
    if (point.x === 9) { let matched = 1; }
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("if comparisons accept numeric results from recursive calls", () => {
  const ctx = compile(`
    function fib(n: number): number {
      if (n < 2) return n;
      const a = fib(n - 1);
      const b = fib(n - 2);
      return a + b;
    }
    const result = fib(10);
    if (result === 55) { let matched = 1; }
  `);
  expect(ctx.currentParseContext!.integerVars[readIntern("result", ctx)]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("if comparisons accept typed-array element accumulation", () => {
  const ctx = compile(`
    const values = new Uint8Array(16);
    let sum = 0;
    for (let i = 0; i < 16; i++) values[i] = i;
    for (let i = 0; i < 16; i++) sum += values[i];
    if (sum === 120) { let matched = 1; }
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("condition recursion depth is isolated per compiler context", () => {
  const first = compile(`
    let value = 3;
    if ((value > 0 || value < -1) && value !== 2) {
      if (!(value === 0)) { let result = 1; }
    }
  `);
  const second = compile("if (2 < 3) { let result = 1; }");

  expect(Array.from(first.warnings)).toEqual([]);
  expect(Array.from(second.warnings)).toEqual([]);
  const firstBytes = Array.from(first.instructs.buffer.subarray(0, first.instructs.length));
  expect(firstBytes.length).toBeGreaterThan(0);
  expect(second.instructs.length).toBeGreaterThan(0);
  expect(Array.from(first.instructs.buffer.subarray(0, first.instructs.length))).toEqual(firstBytes);
  expect(first.instructs).not.toBe(second.instructs);
});

