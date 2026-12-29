import { expect, test } from "bun:test";
import { compile } from "../harness";

function compiledText(source: string): string {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  return new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
}

test("typeof numeric literal returns number", () => {
  expect(compiledText("const kind = typeof 1;")).toContain("number");
});

test("typeof string literal returns string", () => {
  expect(compiledText('const kind = typeof "x";')).toContain("string");
});

test("typeof boolean literal returns boolean", () => {
  expect(compiledText("const kind = typeof true;")).toContain("boolean");
});

test("typeof null literal returns object", () => {
  expect(compiledText("const kind = typeof null;")).toContain("object");
});

test("typeof undefined identifier returns undefined", () => {
  expect(compiledText("const kind = typeof undefined;")).toContain("undefined");
});

test("typeof typed string parameter returns string", () => {
  expect(compiledText("function inspect(value: string) { return typeof value; }")).toContain("string");
});

test("typeof typed number parameter returns number", () => {
  expect(compiledText("function inspect(value: number) { return typeof value; }")).toContain("number");
});

test("typeof typed boolean parameter returns boolean", () => {
  expect(compiledText("function inspect(value: boolean) { return typeof value; }")).toContain("boolean");
});

test("typeof numeric binding returns number", () => {
  expect(compiledText("const value = 9; const kind = typeof value;")).toContain("number");
});
