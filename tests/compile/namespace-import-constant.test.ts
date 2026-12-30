import { expect, test } from "bun:test";
import { readIntern, readNumericConstant } from "../../node_modules/codegen/name";
import { compileModules } from "./compile";

test("namespace import resolves a global typed-array constant at compile time", async () => {
  const context = await compileModules({
    "entry.ts": 'import * as typed from "Uint8Array"; const bytes = typed.BYTES_PER_ELEMENT;',
  });
  const id = readIntern("bytes", context);
  expect(context.warnings.size).toBe(0);
  expect(readNumericConstant(id, context)).toBe(1);
});
