import { expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createContext } from "../../node_modules/codegen/context";
import { parseModuleGraph } from "../../node_modules/compiler/modules";

test("compiler worker module graph resolves transitive shared modules", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "onde-module-graph-"));
  try {
    const entryPath = path.join(root, "entry.ts");
    fs.writeFileSync(
      entryPath,
      'import { runA } from "./a"; import { runB } from "./b"; runA(); runB();',
    );
    fs.writeFileSync(
      path.join(root, "a.ts"),
      'import { value } from "./shared"; export function runA() { return value(); }',
    );
    fs.writeFileSync(
      path.join(root, "b.ts"),
      'import { value } from "./shared"; export function runB() { return value(); }',
    );
    fs.writeFileSync(
      path.join(root, "shared.ts"),
      "export function value() { return 7; }",
    );

    const context = createContext();
    await parseModuleGraph(entryPath, context);

    expect(Array.from(context.warnings)).toEqual([]);
    expect(context.callFuncs).toHaveLength(4);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("compiler filesystem module graph fills separate module and import columns", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "onde-module-graph-columns-"));
  try {
    const entryId = path.join(root, "entry.ts");
    const dependency = path.join(root, "shared.ts");
    fs.writeFileSync(dependency, "export function value() { return 7; }");

    fs.writeFileSync(entryId, 'import "./shared";');
    const context = createContext();
    await parseModuleGraph(entryId, context);

    expect(context.moduleSourceNames).toEqual([entryId, dependency]);
    expect(context.importOffsets[0]).toBe(0);
    expect(context.localModuleSpecs).toEqual(["./shared"]);
    expect(context.imports).toEqual([1]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
