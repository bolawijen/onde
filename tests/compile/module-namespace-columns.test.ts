import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finishBuild } from "../../node_modules/compiler/build-internals";
import { compileModules } from "./compile";

test("namespace keys and callable values stay aligned across re-exports", async () => {
  const ctx = await compileModules({
    "math.ts": "export function add(a, b) { return a + b; } export function sub(a, b) { return a - b; }",
    "ops.ts": 'export { add as plus, sub as minus } from "./math";',
    "entry.ts": `
      import * as ops from "./ops";
      type ModuleNamespace = Record<string, ModuleFunction>;
      function run(members: ModuleNamespace) {
        const keys = Object.keys(members);
        const functions = Object.values(members);
        for (let i = 0; i < keys.length; i++) {
          const fn: ModuleFunction = functions[i];
          console.log(keys[i]);
          console.log(fn(7, 3));
        }
      }
      run(ops);
    `,
  });
  const dir = mkdtempSync(join(tmpdir(), "onde-registry-"));
  try {
    const path = join(dir, "entry");
    finishBuild(ctx, path);
    const result = Bun.spawnSync([path]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe("plus\n10\nminus\n4\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inline type imports reserve no runtime alias or export slot", async () => {
  const ctx = await compileModules({
    "dep.ts": "export function value() { return 7; }",
    "entry.ts": 'import { type Box as Shape, value as read, type Other } from "./dep"; read();',
  });
  expect(ctx.warningMessages).toEqual([]);
  expect(ctx.callFuncs).toHaveLength(1);
});
