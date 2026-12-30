import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { build } from "../../node_modules/compiler";
import { parseModuleGraph } from "../../node_modules/compiler/modules";
import { createParseContext } from "../../node_modules/parser/parse";

test("runtime imports bypass missing types and call the declaring module through aliases", async () => {
  const dir = mkdtempSync(join(tmpdir(), "onde-exports-"));
  try {
    const entry = join(dir, "entry.ts");
    const out = join(dir, "program");
    writeFileSync(entry, [
      'import type { Shape, } from "./absent";',
      'import type * as T from "./absent";',
      'import { from, } from "./api";',
      'import * as api from "./api";',
      'const first = from(); const second = api.from();',
      'console.log(first); console.log(second);',
    ].join("\n"));
    writeFileSync(join(dir, "api.ts"), 'export { delete as from, } from "./middle";');
    writeFileSync(join(dir, "middle.ts"), 'export { from as delete } from "./leaf";');
    writeFileSync(join(dir, "leaf.ts"), 'export function from() { return 42; }');
    const context = await build(entry, out);
    expect(context.moduleSourceNames).toHaveLength(4);
    expect(execFileSync(out, { encoding: "utf8" })).toBe("42\n42\n");

    const direct = createContext();
    await parseModuleGraph(entry, direct, async file =>
      createParseContext(new Bytes(readFileSync(file))));
    expect(direct.moduleSourceNames).toEqual(context.moduleSourceNames);
    expect(direct.callFuncs).toEqual(context.callFuncs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("named forwarding rejects missing targets and cycles before emission", async () => {
  const dir = mkdtempSync(join(tmpdir(), "onde-exports-"));
  try {
    const entry = join(dir, "entry.ts");
    const next = join(dir, "next.ts");
    writeFileSync(entry, 'export { a as b } from "./next";');
    writeFileSync(next, 'export function unrelated() {}');
    await rejects(parseModuleGraph(entry, createContext()), /missing named re-export/);
    writeFileSync(next, 'export { b as a } from "./entry";');
    await rejects(parseModuleGraph(entry, createContext()), /cyclic named re-export/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("native registry calls a re-export by its public name with staged arguments", async () => {
  const dir = mkdtempSync(join(tmpdir(), "onde-namespace-"));
  try {
    const entry = join(dir, "entry.ts");
    const out = join(dir, "program");
    writeFileSync(entry, `
      import * as api from "./api";
      function register(rows: ModuleRegistry, key: string, mode: number, table: NamespaceValue): void {
        const names: string[] = rows[0];
        const loaders: number[] = rows[1];
        const namespaces: NamespaceValue[] = rows[2];
        names.push(key);
        loaders.push(mode);
        namespaces.push(table);
      }
      function create(): ModuleRegistry {
        const rows: ModuleRegistry = [[], [], []];
        register(rows, "test", 17, api);
        return rows;
      }
      const result: ModuleRegistry = create();
      const table: NamespaceValue = result[2][0];
      const names: string[] = table[0];
      const functions: ModuleFunction[] = table[1];
      if (functions.length !== 2 || names[0] !== "value") process.exit(3);
      const callback: ModuleFunction = functions[0];
      const x = result[1][0];
      const total = callback(x, x + 8);
      console.log(total);
    `);
    writeFileSync(join(dir, "api.ts"),
      'export { answer as value } from "./leaf"; export function other() { return 9; }');
    writeFileSync(join(dir, "leaf.ts"),
      "export function answer(a: number, b: number) { return a + b; }");
    await build(entry, out);
    expect(execFileSync(out, { encoding: "utf8" })).toBe("42\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
