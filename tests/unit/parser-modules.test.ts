import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { scanModuleSpecifiers } from "../../node_modules/parser/module-specifiers";
import { createParseContext } from "../../node_modules/parser/parse";

function scanSpecifiers(source: Bytes): string[] {
  return scanModuleSpecifiers(source, createParseContext(source), false);
}

function sourceBytes(source: string): Bytes {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return bytes;
}

test("source scanner finds side-effect, named, default, and namespace imports", () => {
  const source = sourceBytes([
    'import "./side-effect";',
    'import value from "./default";',
    'import { item, from as alias } from "./named";',
    'import * as namespace from "./namespace";',
    'import type { Shape } from "./types";',
  ].join("\n"));

  expect(scanSpecifiers(source)).toEqual([
    "./side-effect",
    "./default",
    "./named",
    "./namespace",
    "./types",
  ]);
});

test("source scanner finds named, type-only, and star re-exports", () => {
  const source = sourceBytes([
    'export { local as value } from "./named";',
    'export type { Shape } from "./types";',
    'export * as namespace from "./namespace";',
    'export * from "./all";',
  ].join("\n"));

  expect(scanSpecifiers(source)).toEqual([
    "./named",
    "./types",
    "./namespace",
    "./all",
  ]);
});

test("source scanner ignores dynamic imports, nested imports, strings, and comments", () => {
  const source = sourceBytes([
    '// import "./line-comment"',
    'const text = "import ./string";',
    'function load() { import("./dynamic"); }',
    'const loaded = import("./dynamic-expression");',
    'const property = object.import("./property");',
    'import "./real";',
  ].join("\n"));

  expect(scanSpecifiers(source)).toEqual(["./real"]);
});

test("source scanner resumes after an export without a module specifier", () => {
  const source = sourceBytes([
    'export { local };',
    'import { value } from "./after-export"',
    'export function run() { return value; }',
  ].join("\n"));

  expect(scanSpecifiers(source)).toEqual(["./after-export"]);
});

test("source scanner reads multiline module clauses without storing tokens", () => {
  const source = sourceBytes([
    'import {',
    '  first,',
    '  second as value,',
    '}',
    'from "./multi-line";',
    'export { value }',
    'from "./re-export";',
  ].join("\n"));

  expect(scanSpecifiers(source)).toEqual(["./multi-line", "./re-export"]);
});
