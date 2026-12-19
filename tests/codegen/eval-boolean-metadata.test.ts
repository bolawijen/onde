import { expect, test } from "bun:test";
import { createContext, generate } from "../../node_modules/codegen";
import { readIntern } from "../../node_modules/codegen/name";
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

for (const [frontend, compile] of [
  ["native", compileNative],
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

test("native float compound assignments retain float metadata", () => {
  const ctx = compileNative("let value = 1.5; value += 2;");
  const valueId = readIntern("value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[valueId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native float binary expressions retain float result metadata", () => {
  const ctx = compileNative("let value = 1.5; let result = value + 2;");
  const resultId = readIntern("result", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[resultId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

