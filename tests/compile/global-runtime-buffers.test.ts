import { expect, test } from "bun:test";
import { compile } from "../harness";

function compiles(source: string): void {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
}

test("DataView.getUint32 lowers little-endian reads", () => {
  compiles("const bytes = new ArrayBuffer(8); const view = new DataView(bytes); const value = view.getUint32(0, true);");
});

test("DataView.getUint32 lowers default byte order reads", () => {
  compiles("const bytes = new ArrayBuffer(8); const view = new DataView(bytes); const value = view.getUint32(0);");
});

test("String.slice lowers bounded runtime string copies", () => {
  compiles('function range(value: string, start: number, end: number) { return value.slice(start, end); } const selected = range("prefix-abcdef", 7, 9);');
});

test("String.slice lowers whole runtime string copies", () => {
  compiles('function whole(value: string) { return value.slice(); } const copied = whole("hello");');
});
