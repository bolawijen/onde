import { expect, test } from "bun:test";
import { compileModules } from "./compile";

test("namespace import resolves a global typed-array constant at compile time", async () => {
  const context = await compileModules({
    "entry.ts": 'import * as typed from "Uint8Array";\ntyped.BYTES_PER_ELEMENT;',
  });
  expect(context.warnings.size).toBe(0);
  expect(context.instructs.length).toBeGreaterThan(0);
});
