import { expect, test } from "bun:test";
import { compile } from "../harness";

function compiledText(source: string): string {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  return new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
}

test("typeof initialized undefined binding returns undefined", () => {
  expect(compiledText("const value = undefined; const kind = typeof value;")).toContain("undefined");
});

test("typeof initialized null binding returns object", () => {
  expect(compiledText("const value = null; const kind = typeof value;")).toContain("object");
});

test("typeof uninitialized binding returns undefined", () => {
  expect(compiledText("let value; const kind = typeof value;")).toContain("undefined");
});

test("typeof binding after assignment to undefined returns undefined", () => {
  expect(compiledText("let value = null; value = undefined; const kind = typeof value;")).toContain("undefined");
});

test("typeof binding after assignment to null returns object", () => {
  expect(compiledText("let value = undefined; value = null; const kind = typeof value;")).toContain("object");
});
