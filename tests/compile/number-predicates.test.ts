import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../src/name";

test("Number predicates fold numeric literals", () => {
  const ctx = compile(`
    let safe = Number.isSafeInteger(42);
    let integer = Number.isInteger(4.5);
    let finite = Number.isFinite(Infinity);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Number predicates lower integer parameters in function frames", () => {
  const ctx = compile(`
    function check(value) {
      let safe = Number.isSafeInteger(value);
      let integer = Number.isInteger(value);
      let finite = Number.isFinite(value);
      return safe;
    }
    let result = check(42);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBeGreaterThan(0);
});

test("Number predicates lower typed numeric parameters", () => {
  const ctx = compile(`
    function check(value: number) {
      let safe = Number.isSafeInteger(value);
      return safe;
    }
    let result = check(42);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("Number predicates lower floating-point locals", () => {
  const ctx = compile(`
    function check() {
      let value = 1.5;
      let integer = Number.isInteger(value);
      let finite = Number.isFinite(value);
      return integer;
    }
    let result = check();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed identifier updates invalidate nullish and boolean metadata", () => {
  const ctx = compile(
    "let absent = undefined; absent++; " +
    "let nullable = null; nullable++; " +
    "let flag = true; flag--;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  for (const name of ["absent", "nullable", "flag"]) {
    const id = readIntern(name, ctx);
    expect(ctx.undefinedVars[id]).toBe(0);
    expect(ctx.nullVars[id]).toBe(0);
    expect(ctx.booleanVars[id]).toBe(0);
    expect(ctx.integerVars[id]).toBe(1);
  }
});

