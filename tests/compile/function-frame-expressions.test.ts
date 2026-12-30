import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
test("module function expressions receive independent function frames", () => {
  const ctx = compile(`
    const calculate = function(value: number) {
      let a = 1;
      let b = 2;
      let c = 3;
      let d = 4;
      let e = 5;
      let f = 6;
      let g = 7;
      switch (value) {
        case 1: return a + b + c + d + e + f + g;
        default: return value;
      }
    };
    let result = calculate(1);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.funcLocalCounts[0]).toBe(7);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(1);
  expect(ctx.funcOffsets[0]).toBeGreaterThan(0);
});


test("module function expressions execute with their own locals and switch state", async () => {
  const result = await compileAndRun(`
    const calculate = function(value: number, fallback = 2): number {
      let a = 1;
      let b = 2;
      let c = 3;
      let d = 4;
      let e = 5;
      let f = 6;
      let g = 7;
      switch (value) {
        case 1: return a + b + c + d + e + f + g + fallback;
        default: return value;
      }
    };
    if (calculate(1) !== 30 || calculate(0, 9) !== 0) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});


test("function frames bind stack-passed parameters beside local slots", async () => {
  const result = await compileAndRun(`
    function sum(a: number, b: number, c: number, d: number,
                 e: number, f: number, g: number, h: number) {
      let first = a + b + c + d;
      let second = e + f + g + h;
      return first + second;
    }
    if (sum(1, 2, 3, 4, 5, 6, 7, 8) !== 36) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});


test("module arrow frames apply default parameters before local execution", async () => {
  const result = await compileAndRun(`
    const calculate = (value = 7) => {
      let first = value + 1;
      let second = first * 2;
      return second;
    };
    if (calculate() !== 16 || calculate(4) !== 10) process.exit(1);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});



test("explicit undefined selects only its own register and stack defaults", async () => {
  const result = await compileAndRun(`
    function sum(a = 7, b = 11, c = 0, d = 0, e = -1, f = 0, g = 90, h = 1) {
      return a + b + c + d + e + f + g + h;
    }
    if (sum(undefined, 0, 1, 2, undefined, 3, undefined, 4) !== 106) process.exit(1);
    if (sum(0, undefined, 1, 2, 0, 3, 0) !== 18) process.exit(2);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("an omitted optional argument leaves required argument checks intact", async () => {
  const result = await compileAndRun(`
    function read(id: number, extra?: number) {
      if (extra === undefined) return id;
      return id + extra;
    }
    if (read(3) !== 3 || read(3, 5) !== 8) process.exit(1);
  `);
  expect(result.exitCode).toBe(0);
  expect(() => compile("function pair(a, b) { return a + b; } pair(1);")).toThrow("missing default");
});

test("computed arguments survive nested calls across the register and stack boundary", async () => {
  const result = await compileAndRun(`
    function plus(a: number) { return a + 1; }
    function check(a, b, c, d, e, f, g, h, i, j) {
      if (a !== 4 || b !== 5 || c !== 6 || d !== 7 || e !== 8) return 1;
      if (f !== 9 || g !== 10 || h !== 12 || i !== 13 || j !== 14) return 2;
      return 0;
    }
    function forward(x: number) {
      let y = x + 1;
      let r = check(x, y, x + 2, x + 3, x + 4, plus(x + 4), x + 6, 12, x + 9, plus(x + 9));
      if (x !== 4 || y !== 5) return 3;
      return r;
    }
    if (forward(4) !== 0 || forward(4) !== 0) process.exit(1);
  `);
  expect(result.exitCode).toBe(0);
});
