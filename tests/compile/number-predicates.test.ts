import { expect, test } from "bun:test";
import { compile } from "../harness";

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

test("Number predicates and typeof retain exact primitive parameter annotations", () => {
  const ctx = compile(`
    function check(value: number, flag: boolean, label: string) {
      let safe = Number.isSafeInteger(value);
      let numberKind = typeof value;
      let booleanKind = typeof flag;
      let stringKind = typeof label;
      return safe;
    }
    let result = check(42, true, "ready");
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
