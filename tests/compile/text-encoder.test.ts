import { expect, test } from "bun:test";
import { compile } from "../harness";
import { getBuffer } from "../../src/node_modules/compiler/tables";

test("new TextEncoder().encode lowers through the TextEncoder plugin", () => {
  const ctx = compile(
    "const source = Bun.argv[2]; " +
    "const encoded = new TextEncoder().encode(source); " +
    "const length = encoded.length; " +
    "const first = encoded[0];",
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(ctx.arrayVars[id]).toBe(1);
  expect(ctx.bufferSigned[id]).toBe(0);
  expect(ctx.bufferLengths[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TextEncoder plugin accepts string literals", () => {
  const ctx = compile('const encoded = new TextEncoder().encode("hello"); const first = encoded[0];');
  expect(Array.from(ctx.warnings)).toEqual([]);
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
