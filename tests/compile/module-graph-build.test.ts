import { expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createContext } from "../../node_modules/codegen/context";
import { loadModuleGraph as loadCompilerModuleGraph } from "../../node_modules/compiler/build-internals";
import { parse } from "../harness";

test("compiler module graph adapter uses shared traversal for transitive shared modules", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "onde-module-graph-"));
  try {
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

    const entry = parse(
      'import { runA } from "./a"; import { runB } from "./b"; runA(); runB();',
    );
    const context = createContext();
    loadCompilerModuleGraph(path.join(root, "entry.ts"), entry, context);

    expect(Array.from(context.warnings)).toEqual([]);
    expect(context.callFuncs).toHaveLength(4);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
