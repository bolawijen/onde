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

test("native lowering compares linked module record string fields", () => {
  const table = sourceTable(`
    type LinkedSource = { specifier: string; sourceId?: string; importerId?: string };
    type LinkedImport = { importerId: string; specifier: string; sourceId: string };

    export function resolveLinked(
      sourceId: string,
      specifier: string,
      dependencies: LinkedSource[],
      imports?: LinkedImport[],
    ): LinkedSource | undefined {
      if (imports === undefined) return undefined;
      for (const entry of imports) {
        if (entry.importerId !== sourceId) continue;
        if (entry.specifier !== specifier) continue;
        for (const other of imports) {
          if (other.importerId !== sourceId) continue;
          if (other.specifier !== specifier) continue;
          if (other.sourceId !== entry.sourceId) return undefined;
        }
        let resolved: LinkedSource | undefined;
        for (const dependency of dependencies) {
          if (dependency.sourceId !== entry.sourceId) continue;
          if (resolved !== undefined) return undefined;
          resolved = dependency;
        }
        return resolved;
      }
      return undefined;
    }
  `);
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native lowering supports typed string specifier suffix remapping", () => {
  const table = sourceTable(`
    export function remapJavaScriptSpecifier(specifier: string): string {
      return specifier.slice(0, -3) + ".ts";
    }
  `);
  const ctx = createContext();
  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
