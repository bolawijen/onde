import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { scanModuleSpecifiers } from "../../node_modules/parser/module-specifiers";
import { createParseContext } from "../../node_modules/parser/parse";
import { resolveSelfHostModulePath } from "../../node_modules/codegen/module-resolver";

function specifiers(source: string): string[] {
  const bytes = new Bytes(new TextEncoder().encode(source));
  return scanModuleSpecifiers(bytes, createParseContext(bytes), false);
}

test("stream parser discovers import and re-export specifiers", () => {
  expect(specifiers('import { value } from "./values"; export * from "./shared";'))
    .toEqual(["./values", "./shared"]);
});

test("module scanner keeps side-effect imports", () => {
  expect(specifiers('import "./setup"; import { value } from "./values";'))
    .toEqual(["./setup", "./values"]);
});

test("selfhost resolver accepts explicit TypeScript paths", () => {
  const resolved = resolveSelfHostModulePath("/repo/src/main.ts", "./values.ts",
    path => path === "/repo/src/values.ts");
  expect(resolved).toBe("/repo/src/values.ts");
});

test("selfhost resolver tries the TypeScript file before a directory index", () => {
  const tried: string[] = [];
  const resolved = resolveSelfHostModulePath("/repo/src/main.ts", "./values", path => {
    tried.push(path);
    return path === "/repo/src/values/index.ts";
  });
  expect(resolved).toBe("/repo/src/values/index.ts");
  expect(tried).toEqual(["/repo/src/values.ts", "/repo/src/values/index.ts"]);
});

test("selfhost resolver leaves bare specifiers for the global registry", () => {
  expect(resolveSelfHostModulePath("/repo/src/main.ts", "console", () => true)).toBeUndefined();
});

test("selfhost resolver rejects JavaScript and unsupported TypeScript extensions", () => {
  for (const ext of [".js", ".jsx", ".mjs", ".cjs", ".tsx", ".mts", ".cts"]) {
    const checked: string[] = [];
    expect(resolveSelfHostModulePath("/repo/src/main.ts", "./values" + ext, path => {
      checked.push(path);
      return true;
    })).toBeUndefined();
    expect(checked).toEqual([]);
  }
});
