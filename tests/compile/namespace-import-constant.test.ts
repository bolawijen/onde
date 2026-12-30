import { expect, test } from "bun:test";
import { getByteBuffer } from "../../node_modules/bytes/access";
import { compileModules } from "./compile";

test("namespace import resolves a global typed-array constant at compile time", async () => {
  const context = await compileModules({
    "entry.ts": 'import * as typed from "Uint8Array"; typed.BYTES_PER_ELEMENT;',
  });
  const bytes = getByteBuffer(context.instructs).subarray(0, context.instructs.length);
  const resolvedOne = bytes.some((value, index) => value === 0xb8 &&
    bytes[index + 1] === 1 && bytes[index + 2] === 0 &&
    bytes[index + 3] === 0 && bytes[index + 4] === 0);
  expect(context.warnings.size).toBe(0);
  expect(resolvedOne).toBe(true);
});
