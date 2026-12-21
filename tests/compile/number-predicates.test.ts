import { expect, test } from "bun:test";
import { compile } from "../harness";
import { createContext } from "../../node_modules/codegen/context";
import { updateNameByOne } from "../../node_modules/codegen/eval-storage";
import { setIntegerVariable } from "../../node_modules/codegen/eval-integers";
import { writeIntern, writeNameLocation } from "../../node_modules/codegen/name";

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

test("Number.isSafeInteger lowers integer and floating-point runtime values", () => {
  const ctx = compile(`
    function check() {
      let integer = 9007199254740991;
      let fraction = 1.5;
      let safe = Number.isSafeInteger(integer);
      let notSafe = Number.isSafeInteger(fraction);
      return safe && !notSafe;
    }
    const result = check();
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("identifier numeric updates invalidate stale primitive metadata", () => {
  for (const metadata of ["undefined", "null", "boolean", "string"] as const) {
    const ctx = createContext();
    const id = writeIntern("value", ctx);
    writeNameLocation(id, ctx);
    setIntegerVariable(ctx, id, false);
    if (metadata === "undefined") ctx.undefinedVars[id] = 1;
    if (metadata === "null") ctx.nullVars[id] = 1;
    if (metadata === "boolean") ctx.booleanVars[id] = 1;
    if (metadata === "string") {
      ctx.runtimeStringVars[id] = 1;
      ctx.stringVals[id] = 1;
    }

    const before = ctx.instructs.length;
    const updated = updateNameByOne(id, true, ctx);
    if (metadata === "undefined") {
      expect(updated).toBe(false);
      expect(ctx.instructs.length).toBe(before);
      expect(ctx.undefinedVars[id]).toBe(1);
      continue;
    }

    expect(updated).toBe(true);
    expect(ctx.undefinedVars[id] ?? 0).toBe(0);
    expect(ctx.nullVars[id] ?? 0).toBe(0);
    expect(ctx.booleanVars[id] ?? 0).toBe(0);
    expect(ctx.runtimeStringVars[id] ?? 0).toBe(0);
    expect(ctx.stringVals[id] ?? 0).toBe(0);
    expect(ctx.floatVars[id] ?? 0).toBe(0);
    expect(ctx.integerVars[id]).toBe(1);
  }
});

