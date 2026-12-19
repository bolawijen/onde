import { expect, test } from "bun:test";
import { generateModules } from "../../../src/node_modules/compiler";
import { createContext } from "../../../src/node_modules/compiler/context";
import { parse } from "../../harness";

test("native failed nested argument restores mixed integer and float ABI registers", () => {
  const table = parse(
    "function target(a, b, c) {} " +
    "target(11, 1.25, unsupported());",
  );
  const ctx = createContext();

  generateModules(table, [], ctx);

  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.callOperands).toEqual([]);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const restore = bytes.findIndex((byte, index) =>
    byte === 0x5e && bytes[index + 1] === 0x5f);
  expect(restore).toBeGreaterThanOrEqual(2);
  expect(bytes.slice(restore - 2, restore)).toEqual([0x57, 0x56]);
  expect(Array.from(ctx.warnings).some(warning => warning.includes("cannot be lowered"))).toBe(true);
});

test("native calls preserve mixed earlier arguments across a nested function call", () => {
  const table = parse(
    "function target(a, b, c) {} " +
    "function inner() { return 3; } " +
    "target(11, 1.25, inner());",
  );
  const ctx = createContext();

  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  // The nested call is emitted while evaluating target's third argument.
  expect(ctx.callFuncs).toEqual([1, 0]);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  // callOperands points at the rel32 immediate, one byte after the opcode.
  expect(ctx.callOperands).toHaveLength(2);
  expect(ctx.callFuncs[0]).toBe(1);
  const nestedCall = ctx.callOperands[0] - 1;
  expect(bytes[nestedCall]).toBe(0xe8);
  expect(bytes.slice(nestedCall - 2, nestedCall)).toEqual([0x57, 0x56]);
  const outerCall = ctx.callOperands[1] - 1;
  expect(bytes.slice(outerCall - 2, outerCall)).toEqual([0x5e, 0x5f]);
});

test("native failed nested argument restores earlier ABI registers without recording a call", () => {
  const table = parse(
    "function target(a, b, c) {} " +
    "target(11, 1.25, unsupported());",
  );
  const ctx = createContext();

  generateModules(table, [], ctx);

  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.callOperands).toEqual([]);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const restore = bytes.findIndex((byte, index) =>
    byte === 0x5e && bytes[index + 1] === 0x5f);
  expect(restore).toBeGreaterThanOrEqual(2);
  expect(bytes.slice(restore - 2, restore)).toEqual([0x57, 0x56]);
  expect(Array.from(ctx.warnings).some(warning => warning.includes("cannot be lowered"))).toBe(true);
});
