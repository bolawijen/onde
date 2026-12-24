import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { parse } from "../../node_modules/parser/parse";

function source(text: string): Bytes {
  return new Bytes(new TextEncoder().encode(text));
}

test("writes a constant expression result into ctx.instructs", () => {
  const ctx = createContext();
  parse(source("1 + 2 * 3;"), ctx);

  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual([
    0xb8, 7, 0, 0, 0,
  ]);
});

test("handles grouping and unary signs", () => {
  const ctx = parse(source("-(2 + 3);"));

  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual([
    0x48, 0xc7, 0xc0, 0xfb, 0xff, 0xff, 0xff,
  ]);
});

test("emits each semicolon-delimited expression in order", () => {
  const ctx = createContext();
  parse(source("4; 5 + 6"), ctx);

  expect(Array.from(ctx.instructs.buffer.slice(0, ctx.instructs.length))).toEqual([
    0xb8, 4, 0, 0, 0,
    0xb8, 11, 0, 0, 0,
  ]);
});

test("rejects expressions that are not constant numeric expressions", () => {
  const ctx = createContext();

  expect(() => parse(source("value + 1;"), ctx)).toThrow(SyntaxError);
  expect(ctx.instructs.length).toBe(0);
});
