import { test, expect } from "bun:test";
import { usesNativeParser } from "../../src/parser/selfhost-mode";

test("Bun bootstrap launcher keeps the TypeScript frontend", () => {
  expect(usesNativeParser(["bun", "./src/codegen/selfhost.ts", "./src/onde.ts", "-o", "/tmp/stage2"])).toBe(false);
  expect(usesNativeParser(["bun", "./bin/onde", "./src/onde.ts", "-o", "/tmp/stage2"])).toBe(false);
  expect(usesNativeParser(["bun", "bin/onde", "./tests/hi.ts", "-o", "/tmp/out"])).toBe(false);
});

test("generated compiler executables use Onde's parser", () => {
  expect(usesNativeParser(["onde", "/tmp/stage2", "./src/onde.ts", "-o", "/tmp/stage3"])).toBe(true);
  expect(usesNativeParser(["onde", "/tmp/stage2", "./tests/hi.ts", "-o", "/tmp/out"])).toBe(true);
});
