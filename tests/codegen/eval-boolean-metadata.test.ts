import { expect, test } from "bun:test";
import * as ts from "typescript";
import { createContext, generate } from "../../src/codegen";
import { visit } from "../../src/codegen/codegen";
import { parse } from "../harness";

type Context = ReturnType<typeof createContext>;

function emittedStrings(ctx: Context): string[] {
  const bytes = ctx.internPool.buffer.subarray(0, ctx.internPool.length);
  return new TextDecoder().decode(bytes).split(String.fromCharCode(0));
}

function compileNative(source: string): Context {
  const ctx = createContext();
  generate(parse(source), ctx);
  return ctx;
}

function compileTypeScript(source: string): Context {
  const file = ts.createSourceFile(
    "boolean-metadata.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const ctx = createContext();
  visit(0, file, ctx);
  return ctx;
}

for (const [frontend, compile] of [
  ["native", compileNative],
  ["TypeScript", compileTypeScript],
] as const) {
  test(`${frontend} boolean metadata follows identifier assignments`, () => {
    const ctx = compile(
      "let source = false; let target = true; " +
      "target = source; const kind = typeof target;",
    );

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(emittedStrings(ctx)).toContain("boolean");
  });

  test(`${frontend} boolean metadata follows comparison assignments`, () => {
    const ctx = compile(
      "let flag = false; flag = 1 < 2; const kind = typeof flag;",
    );

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(emittedStrings(ctx)).toContain("boolean");
  });

  test(`${frontend} arithmetic reassignment clears stale boolean metadata`, () => {
    const ctx = compile(
      "let flag = true; flag = 42; const kind = typeof flag;",
    );

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(emittedStrings(ctx)).toContain("number");
    expect(emittedStrings(ctx)).not.toContain("boolean");
  });

  test(`${frontend} compound arithmetic clears stale boolean metadata`, () => {
    const ctx = compile(
      "let flag = true; flag += 1; const kind = typeof flag;",
    );

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(emittedStrings(ctx)).toContain("number");
    expect(emittedStrings(ctx)).not.toContain("boolean");
  });

  test(`${frontend} floating compound arithmetic clears stale boolean metadata`, () => {
    const ctx = compile(
      "let flag = true; flag += 1.5; const kind = typeof flag;",
    );

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(emittedStrings(ctx)).toContain("number");
    expect(emittedStrings(ctx)).not.toContain("boolean");
  });
}

test("TypeScript function parameters retain exact boolean annotations", () => {
  const ctx = compileTypeScript(
    "function inspect(flag: boolean) { return typeof flag; } " +
    "const kind = inspect(true);",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(emittedStrings(ctx)).toContain("boolean");
});

test("TypeScript boolean unions are not narrowed to boolean", () => {
  const ctx = compileTypeScript(
    "function inspect(flag: boolean | undefined) { return typeof flag; } " +
    "const kind = inspect(true);",
  );

  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
  expect(emittedStrings(ctx)).not.toContain("boolean");
});
