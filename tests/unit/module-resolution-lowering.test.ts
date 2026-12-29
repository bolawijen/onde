import { expect, test } from "bun:test";
import { resolveSelfHostModulePath } from "../../node_modules/codegen/module-resolver";

test("selfhost module resolution selects a relative TypeScript source", () => {
  const candidate = "/workspace/src/helper.ts";
  expect(resolveSelfHostModulePath("/workspace/src/main.ts", "./helper", path => path === candidate))
    .toBe(candidate);
});

test("selfhost module resolution checks the source file before directory index", () => {
  const existing = new Set(["/workspace/src/pkg/index.ts"]);
  expect(resolveSelfHostModulePath("/workspace/src/main.ts", "./pkg", path => existing.has(path)))
    .toBe("/workspace/src/pkg/index.ts");
});

test("selfhost module resolution rejects non-relative package names", () => {
  expect(resolveSelfHostModulePath("/workspace/src/main.ts", "onde", () => true)).toBeUndefined();
});
