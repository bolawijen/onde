import { test, expect } from "bun:test";
import { usesNativeParser } from "../../src/parser/selfhost-mode";

test("bootstrap uses native parser for compiler source and TypeScript frontend for ordinary programs", () => {
  expect(usesNativeParser(["bun", "./src/codegen/selfhost.ts", "./src/onde.ts", "-o", "/tmp/stage2"])).toBe(false);
  expect(usesNativeParser(["bun", "./bin/onde", "./src/onde.ts", "-o", "/tmp/stage2"])).toBe(true);
  expect(usesNativeParser(["bun", "bin/onde", "./tests/hi.ts", "-o", "/tmp/out"])).toBe(false);
});

test("generated compiler executables use Onde's parser", () => {
  expect(usesNativeParser(["onde", "/tmp/stage2", "./src/onde.ts", "-o", "/tmp/stage3"])).toBe(true);
  expect(usesNativeParser(["onde", "/tmp/stage2", "./tests/hi.ts", "-o", "/tmp/out"])).toBe(true);
});
