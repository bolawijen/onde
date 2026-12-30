import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { scanModuleExports } from "../../node_modules/parser/module-exports";
import { scanModuleSpecifiers } from "../../node_modules/parser/module-specifiers";
import { createParseContext } from "../../node_modules/parser/parse";

function scan(text: string) {
  const source = new Bytes(new TextEncoder().encode(text));
  const names: string[] = [];
  const targets: string[] = [];
  scanModuleExports(source, names, targets, createParseContext(source));
  return { names, targets, specifiers: scanModuleSpecifiers(source, createParseContext(source), false) };
}

test("runtime module scan retains side-effect imports", () => {
  const source = new Bytes(new TextEncoder().encode('import "./side-effect";'));
  const parseCtx = createParseContext(source);
  expect(scanModuleSpecifiers(source, parseCtx, true)).toEqual(["./side-effect"]);
});

test("exported functions can use contextual names and reserved public aliases", () => {
  expect(scan(`
    export function from() {}
    export { from as of, deleteEntry as delete, value as default };
  `)).toEqual({
    names: ["from", "of", "delete", "default"],
    targets: ["from", "from", "deleteEntry", "value"],
    specifiers: [],
  });
});

test("typed array re-exports distinguish the public name from the module separator", () => {
  expect(scan(`
    export {};
    export { makeFrom as from, makeOf as of, replaceAt as with, } from "./methods";
    export function next() {}
  `)).toEqual({
    names: ["from", "of", "with", "next"],
    targets: ["makeFrom", "makeOf", "replaceAt", "next"],
    specifiers: ["./methods"],
  });
});

test("keyword aliases still check duplicates, bindings and separators", () => {
  expect(() => scan("export function from() {} export { other as from };"))
    .toThrow("duplicate exported identifier");
  expect(() => scan("export function delete() {}")).toThrow("expected exported function name");
  expect(() => scan("export { item as };")).toThrow("expected exported alias");
  expect(() => scan("export { item,, };")).toThrow("expected local identifier");
  expect(() => scan("export { item as delete next };")).toThrow("expected ',' or '}'");
});

test("variable exports are visible to named re-exports", () => {
  expect(scan("export const Thread = createThread; export let count = 1; export var active;"))
    .toEqual({ names: ["Thread", "count", "active"], targets: ["Thread", "count", "active"], specifiers: [] });
  expect(() => scan("export const Thread = createThread; export { other as Thread };"))
    .toThrow("duplicate exported identifier");
});
