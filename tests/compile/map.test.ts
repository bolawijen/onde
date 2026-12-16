import { expect, test } from "bun:test";
import { generate } from "../../src/codegen";
import { createContext } from "../../src/codegen/context";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";

function compileNative(source: string) {
  const ctx = createContext();
  return generate(parse(toBytes(source)), ctx);
}

test("Map construction, methods, and size lower through the native source path", () => {
  const ctx = compileNative(`
    const values = new Map<string, number>();
    values.set("alpha", 7);
    const value = values.get("alpha");
    const present = values.has("alpha");
    const size = values.size;
    values.delete("alpha");
    values.clear();
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Set construction and add/has lower through the native source path", () => {
  const ctx = compileNative(`
    const seen = new Set<string>();
    seen.add("alpha");
    const present = seen.has("alpha");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
