import { expect, test } from "bun:test";
import { readU32 } from "../../node_modules/codegen/args";
import { readIntern, readInternText } from "../../node_modules/codegen/name";
import { compileModules } from "./compile";

test("for-in enumerates namespace exports from the importing ParseContext", async () => {
  const context = await compileModules({
    "console.ts": "export function error() { return 1; } export function log() { return 2; }",
    "entry.ts": 'import * as console from "./console"; for (const key in console) {}',
  });
  const last = readU32(context.currentParseContext!.stringVals, readIntern("key", context));
  expect(context.warnings.size).toBe(0);
  expect(last).toBeDefined();
  expect(readInternText(last! - 1, context)).toBe("log");
});
