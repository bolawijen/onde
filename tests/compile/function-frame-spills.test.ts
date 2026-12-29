import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
test("function bindings beyond the register pool use rbp-relative spill slots", async () => {
  const source = [
    "function many() {",
    "  let a = 1;",
    "  let b = 2;",
    "  let c = 3;",
    "  let d = 4;",
    "  let e = 5;",
    "  let f = 6;",
    "  let g = 7;",
    "  let h = 8;",
    "  h += g;",
    "  return h;",
    "}",
    "if (many() !== 15) process.exit(1);",
  ].join("\n");
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(5);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(3);
  expect(ctx.funcRegisterAllocations[0].frameSpillSlots).toBe(3);

  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("function register homes remain distinct across nested shadowing", async () => {
  const source = [
    "function shadow(value) {",
    "  let result = value;",
    "  if (true) {",
    "    let value = 9;",
    "    result = value;",
    "  }",
    "  return result + value;",
    "}",
    "let output = shadow(3);",
  ].join("\n");
  const ctx = compile(source);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const allocation = ctx.funcRegisterAllocations[0];
  expect(allocation.registers.size).toBe(3);
  expect(allocation.spillSlots.size).toBe(0);
  expect(new Set(allocation.registers.values()).size).toBe(3);

  const runSource = [
    "function shadow(value) {",
    "  let result = value;",
    "  if (true) {",
    "    let value = 9;",
    "    result = value;",
    "  }",
    "  return result + value;",
    "}",
    "if (shadow(3) !== 12) process.exit(1);",
  ].join("\n");
  const result = await compileAndRun(runSource);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});
