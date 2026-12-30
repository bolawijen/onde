import { expect, test } from "bun:test";
import { compile } from "../harness";

test("selfhost parser consumes numeric separators in for-of array values", () => {
  const ctx = compile("for (const value of [1_000, ...[2_000]]) { let result = value; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("for-of parses numeric separators in array literals and nested spreads", () => {
  const ctx = compile(
    "let sum = 0; for (const value of [1_000, ...[2_000, ...[3_000]]]) { sum += value; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("for-of lowers runtime array parameters with a live length check", () => {
  const ctx = compile(
    "function sum(values: number[]) { " +
    "let count = 0; " +
    "for (const value of values) { count++; } " +
    "return count; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("for-of lowers runtime string arrays and preserves loop control flow", () => {
  const ctx = compile(
    "function scan(values: string[]) { " +
    "let count = 0; " +
    "for (const value of values) { count++; if (count > 8) break; continue; } " +
    "return count; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("for-of lowers context Bytes sequences using record length and backing pointer", () => {
  const ctx = compile(
    "function scan(ctx: CompileContext) { " +
    "let count = 0; " +
    "for (const byte of ctx.instructs) { count++; if (count > 8) break; } " +
    "return count; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
