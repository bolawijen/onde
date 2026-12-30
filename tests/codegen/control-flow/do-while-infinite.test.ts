import { test, expect } from "bun:test";
import { compile } from "../../harness";

test("do-while with a constant true condition emits a native loop", () => {
  const ctx = compile("do ; while (true);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const backEdge = bytes.length - 6;
  expect(Array.from(bytes.subarray(backEdge, backEdge + 2))).toEqual([0x0f, 0x85]);
  const code = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(bytes.length + code.getInt32(backEdge + 2, true)).toBe(0);
});
