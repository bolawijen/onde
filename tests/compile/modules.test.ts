import { expect, test } from "bun:test";
import { compileModules } from "../support/modules";

function includesModule(ctx: Awaited<ReturnType<typeof compileModules>>, suffix: string): boolean {
  return ctx.moduleSourceNames.some(path => path.endsWith(suffix));
}

test("module graph loads a named-value dependency", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { value } from "./values";',
    "values.ts": "export const value = 42;",
  });
  expect(ctx.moduleSourceNames).toHaveLength(2);
  expect(includesModule(ctx, "/values.ts")).toBe(true);
});

test("module graph loads a namespace dependency", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import * as values from "./values";',
    "values.ts": "export const answer = 42;",
  });
  expect(ctx.moduleSourceNames).toHaveLength(2);
  expect(includesModule(ctx, "/values.ts")).toBe(true);
});

test("named function imports lower exported calls", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { add as sum } from "./math"; const result = sum(2, 3);',
    "math.ts": "export function add(left: number, right: number) { return left + right; }",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBeGreaterThan(0);
});

test("namespace function imports lower exported calls", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import * as math from "./math"; const result = math.add(2, 3);',
    "math.ts": "export function add(left: number, right: number) { return left + right; }",
  });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs.length).toBeGreaterThan(0);
});

test("module graph rejects missing relative dependencies", async () => {
  await expect(compileModules({
    "entry.ts": 'import { value } from "./missing";',
  })).rejects.toThrow(/cannot resolve module/);
});

test("module graph traverses a transitive dependency", async () => {
  const ctx = await compileModules({
    "entry.ts": 'import { value } from "./public";',
    "public.ts": 'import "./private"; export const value = 42;',
    "private.ts": "const hidden = 1;",
  });
  expect(ctx.moduleSourceNames).toHaveLength(3);
  expect(includesModule(ctx, "/private.ts")).toBe(true);
});
