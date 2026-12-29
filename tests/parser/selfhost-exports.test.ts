import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { scanModuleExports, scanModuleSpecifiers } from "../../node_modules/parser/modules";

function scan(text: string) {
  const source = new Bytes(new TextEncoder().encode(text));
  const names: string[] = [];
  const targets: string[] = [];
  scanModuleExports(source, names, targets);
  return { names, targets, specifiers: scanModuleSpecifiers(source) };
}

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
