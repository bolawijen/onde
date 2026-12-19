import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { generateModules } from "../../node_modules/codegen";
import { createContext } from "../../node_modules/codegen/context";
import { parse } from "../../node_modules/parser/parse";

function sourceTable(source: string) {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return parse(bytes);
}

test("runtime array for-of frames reserve both hidden iteration slots", () => {
  const table = sourceTable(`
    type LinkedSource = { specifier: string };
    export function first(dependencies: LinkedSource[]): LinkedSource | undefined {
      let found: LinkedSource | undefined;
      for (const dependency of dependencies) {
        found = dependency;
      }
      return found;
    }
  `);
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBe(4);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime array for-in frames reserve all three hidden iteration slots", () => {
  const table = sourceTable(`
    type LinkedSource = { specifier: string };
    export function first(dependencies: LinkedSource[]): string {
      let found = "";
      for (const key in dependencies) {
        found = key;
      }
      return found;
    }
  `);
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBe(5);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
