import { expect, test } from "bun:test";
import { isCompilerEntry } from "../../node_modules/compiler";

test("compiler entry detection accepts repository-relative and absolute paths", () => {
  expect(isCompilerEntry("node_modules/onde/index.ts")).toBe(true);
  expect(isCompilerEntry("./node_modules/onde/index.ts")).toBe(true);
  expect(isCompilerEntry("/home/runner/work/onde/onde/node_modules/onde/index.ts")).toBe(true);
  const separator = String.fromCharCode(92);
  expect(isCompilerEntry(["C:", "work", "onde", "node_modules", "onde", "index.ts"].join(separator))).toBe(true);
  expect(isCompilerEntry("node_modules/compiler/index.ts")).toBe(false);
  expect(isCompilerEntry("node_modules/other/index.ts")).toBe(false);
});
