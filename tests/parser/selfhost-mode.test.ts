import { expect, test } from "bun:test";
import { isCompilerSource, usesNativeParser } from "../../src/parser/selfhost-mode";

test("compiler source detection accepts repository-relative and absolute paths", () => {
  expect(isCompilerSource("src/onde.ts")).toBe(true);
  expect(isCompilerSource("/home/runner/work/onde/onde/src/onde.ts")).toBe(true);
  expect(isCompilerSource("C:\\work\\onde\\src\\onde.ts")).toBe(true);
  expect(isCompilerSource("src/other.ts")).toBe(false);
  expect(isCompilerSource("foosrc/onde.ts")).toBe(false);
});

test("native parser selection rejects TypeScript and the bootstrap executable", () => {
  expect(usesNativeParser(["bun", "src/onde.ts"])).toBe(false);
  expect(usesNativeParser(["onde", "/repo/bin/onde"])).toBe(false);
  expect(usesNativeParser(["onde", "C:\\repo\\bin\\onde"])).toBe(false);
  expect(usesNativeParser(["onde", "/repo/dist/onde"])).toBe(true);
  expect(usesNativeParser(["onde"])).toBe(true);
});
