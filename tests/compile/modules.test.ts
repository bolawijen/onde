import { expect, test } from "bun:test";
import { compileModules } from "../support/modules";

test("named value imports resolve exported constants", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { value } from "./values"; const result = value;',
    "values.ts": "export const value = 42;",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("named function imports resolve exported calls", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { add as sum } from "./math"; const result = sum(2, 3);',
    "math.ts": "export function add(left: number, right: number) { return left + right; }",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBeGreaterThan(0);
});

test("namespace imports resolve exported constant members", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import * as values from "./values"; const result = values.answer;',
    "values.ts": "export const answer = 42;",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("namespace imports resolve exported function members", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import * as math from "./math"; const result = math.add(2, 3);',
    "math.ts": "export function add(left: number, right: number) { return left + right; }",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBeGreaterThan(0);
});

test("named imports resolve aliases forwarded through re-exports", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { value } from "./public"; const result = value;',
    "public.ts": 'export { local as value } from "./private";',
    "private.ts": "const local = 42; export { local };",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("star re-exports preserve exported names across dependency files", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { value } from "./public"; const result = value;',
    "public.ts": 'export * from "./values";',
    "values.ts": "export const value = 42;",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module graph rejects missing relative dependencies", async () => {
  await expect(compileModules({
    "entry.ts": 'import { value } from "./missing"; const result = value;',
  })).rejects.toThrow(/cannot resolve module/);
});

test("module graph rejects imports of unexported names", async () => {
  await expect(compileModules({
    "entry.ts": 'import { missing } from "./values"; const result = missing;',
    "values.ts": "export const value = 42;",
  })).rejects.toThrow(/does not export|unresolved/);
});
