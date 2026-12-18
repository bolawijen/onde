import { expect, test } from "bun:test";
import { isCompilerSource } from "../../src/parser/selfhost-mode";

test("compiler source detection accepts repository-relative and absolute paths", () => {
  expect(isCompilerSource("src/onde.ts")).toBe(true);
  expect(isCompilerSource("/home/runner/work/onde/onde/src/onde.ts")).toBe(true);
  expect(isCompilerSource("C:\\work\\onde\\src\\onde.ts")).toBe(true);
  expect(isCompilerSource("src/other.ts")).toBe(false);
  expect(isCompilerSource("foosrc/onde.ts")).toBe(false);
});
\n