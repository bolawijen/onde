import { expect, test } from "bun:test";
import { compileModules } from "../support/modules";

test("module graph compiles supported constant dependencies", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { value } from "./values"; const result = value + 1;',
    "values.ts": "export const value = 41;",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("module graph preserves separate identities for repeated specifiers", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { left } from "./first"; import { right } from "./second"; const result = left + right;',
    "first.ts": "export const left = 10;",
    "second.ts": "export const right = 20;",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.moduleSourceNames.length).toBe(3);
});

test("module graph reports unresolved imported functions", async () => {
  await expect(compileModules({
    "entry.ts": 'import { missing } from "./values"; const result = missing();',
    "values.ts": "export const value = 1;",
  })).rejects.toThrow(/does not export|unresolved/);
});
