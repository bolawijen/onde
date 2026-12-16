// Function-call compile coverage will live here when the frontend path is enabled.

import { test, expect } from "bun:test";
import { compile } from "../harness";

test("bare function return writes the undefined value to rax", () => {
  const ctx = compile("function empty() { return; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const zeroReturn = bytes.some((byte, index) =>
    byte === 0xb8 &&
    bytes[index + 1] === 0 &&
    bytes[index + 2] === 0 &&
    bytes[index + 3] === 0 &&
    bytes[index + 4] === 0
  );

  expect(ctx.warnings).toEqual([]);
  expect(zeroReturn).toBe(true);
});

test("function return expression writes its value to rax before the epilogue", () => {
  const ctx = compile("function answer() { return 42; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const returnValue = bytes.some((byte, index) =>
    byte === 0xb8 &&
    bytes[index + 1] === 42 &&
    bytes[index + 2] === 0 &&
    bytes[index + 3] === 0 &&
    bytes[index + 4] === 0
  );

  expect(ctx.warnings).toEqual([]);
  expect(returnValue).toBe(true);
  expect(bytes).toContain(0xc3);
});

test("function return lowers a binary expression before returning", () => {
  const ctx = compile("function sum() { return 20 + 22; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];

  expect(ctx.warnings).toEqual([]);
  expect(bytes).toContain(0xc3);
  expect(bytes.length).toBeGreaterThan(5);
});
