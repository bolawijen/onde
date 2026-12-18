import { expect, test } from "bun:test";
import * as ts from "typescript";
import { createContext, generate } from "../../src/codegen";
import { visit } from "../../src/codegen/codegen";
import { readIntern } from "../../src/name";
import { parse } from "../harness";

type Context = ReturnType<typeof createContext>;

function emittedStrings(ctx: Context): string[] {
  const decoder = new TextDecoder();
  return ctx.internStarts.map((start, id) =>
    decoder.decode(ctx.internPool.buffer.subarray(start, start + ctx.internLengths[id])));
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

  test(`${frontend} float metadata follows identifier assignments`, () => {
    const ctx = compile(
      "let source = 1.5; let target = 2; target = source;",
    );
    const targetId = readIntern("target", ctx);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.floatVars[targetId]).toBe(1);
  });

  test(`${frontend} integer reassignment clears stale float metadata`, () => {
    const ctx = compile(
      "let value = 1.5; value = 2;",
    );
    const valueId = readIntern("value", ctx);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.floatVars[valueId]).toBe(0);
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

test("native float compound assignments reject integer-only lowering atomically", () => {
  const baseline = compileNative("let value = 1.5;");
  const unsupported = compileNative("let value = 1.5; value += 2;");

  expect(Array.from(unsupported.warnings).length).toBeGreaterThan(0);
  expect(unsupported.instructs).toEqual(baseline.instructs);
});

test("TypeScript float compound assignments retain float metadata", () => {
  const ctx = compileTypeScript("let value = 1.5; value += 2;");
  const valueId = readIntern("value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[valueId]).toBe(1);
});

test("native float binary expressions reject integer-only lowering atomically", () => {
  const baseline = compileNative("let value = 1.5;");
  const unsupported = compileNative("let value = 1.5; let result = value + 2;");

  expect(Array.from(unsupported.warnings).length).toBeGreaterThan(0);
  expect(unsupported.instructs).toEqual(baseline.instructs);
});

test("TypeScript floating compound arithmetic clears stale boolean metadata", () => {
  const ctx = compileTypeScript(
    "let flag = true; flag += 1.5; const kind = typeof flag;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(emittedStrings(ctx)).toContain("number");
  expect(emittedStrings(ctx)).not.toContain("boolean");
});
