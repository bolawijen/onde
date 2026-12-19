import { expect, test } from "bun:test";
import { isCompilerSource } from "../../node_modules/parser/selfhost-mode";

test("compiler CLI source detection accepts repository-relative and absolute paths", () => {
  expect(isCompilerSource("node_modules/onde/index.ts")).toBe(true);
  expect(isCompilerSource("/home/runner/work/onde/onde/node_modules/onde/index.ts")).toBe(true);
  const separator = String.fromCharCode(92);
  expect(isCompilerSource(["C:", "work", "onde", "node_modules", "onde", "index.ts"].join(separator))).toBe(true);
  expect(isCompilerSource("node_modules/compiler/index.ts")).toBe(false);
  expect(isCompilerSource("node_modules/other/index.ts")).toBe(false);
});
