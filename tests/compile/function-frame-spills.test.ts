import { expect, test } from "bun:test";
import { NAME_LOCATION_REGISTER, NAME_LOCATION_SPILL } from "../../node_modules/codegen/name";
import { compile, compileAndRun } from "../harness";

const pressure = `
  function many() {
    let a = 1;
    let b = 2;
    let c = 3;
    let d = 4;
    let e = 5;
    let f = 6;
    let g = 7;
    let h = 8;
    h += g;
    return a + b + c + d + e + f + g + h;
  }
`;

test("function bindings beyond the register pool use rbp-relative spill slots", () => {
  const ctx = compile(pressure);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.nameLocationKinds).toEqual([
    ...Array(5).fill(NAME_LOCATION_REGISTER), ...Array(3).fill(NAME_LOCATION_SPILL),
  ]);
  expect(ctx.nameLocationSlots.slice(5)).toEqual([0, 1, 2]);
});

test("runtime reads and updates spilled bindings", async () => {
  const result = await compileAndRun(pressure + "if (many() !== 43) process.exit(1);");
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

const shadow = `
  function shadow(value) {
    let result = value;
    if (true) {
      let value = 9;
      result = value;
    }
    return result + value;
  }
`;

test("function register homes remain distinct across nested shadowing", () => {
  const ctx = compile(shadow);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.nameLocationKinds).toEqual(Array(3).fill(NAME_LOCATION_REGISTER));
  expect(new Set(ctx.nameLocationRegisters).size).toBe(3);
});

test("runtime restores the outer binding after nested shadowing", async () => {
  const result = await compileAndRun(shadow + "if (shadow(3) !== 12) process.exit(1);");
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});
