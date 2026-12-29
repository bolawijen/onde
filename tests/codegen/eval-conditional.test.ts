import { expect, test } from "bun:test";
import { compile } from "../harness";

test("conditional expressions lower numeric branches", () => {
  const ctx = compile("const value = flag ? 1 : 2;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested conditional expressions lower independently", () => {
  const ctx = compile("const value = outer ? (inner ? 1 : 2) : 3;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("conditional expressions preserve string branch values", () => {
  const ctx = compile('const value = flag ? "yes" : "no";');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("optional string parameters compare against undefined", () => {
  const ctx = compile("function valid(value?: string) { return value !== undefined; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("runtime string conditions use their length", () => {
  const ctx = compile("function valid(value: string) { if (value) { return 1; } return 0; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
});
