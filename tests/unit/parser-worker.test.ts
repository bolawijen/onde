import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { scanModuleExports } from "../../node_modules/parser/module-exports";
import { createParseContext } from "../../node_modules/parser/parse";

test("parser worker export scan returns public function identifiers", () => {
  const source = new Bytes(new TextEncoder().encode(
    'import * as shared from "./shared"; export function value() { return 1; }',
  ));
  const names: string[] = [];
  const targets: string[] = [];
  scanModuleExports(source, names, targets, createParseContext(source));
  expect(names).toEqual(["value"]);
  expect(targets).toEqual(["value"]);
});


test("parser worker export scan preserves local targets for public aliases", () => {
  const source = new Bytes(new TextEncoder().encode(
    "function local() { return 1; } export { local as value };",
  ));
  const names: string[] = [];
  const targets: string[] = [];
  scanModuleExports(source, names, targets, createParseContext(source));
  expect(names).toEqual(["value"]);
  expect(targets).toEqual(["local"]);
});


test("parser worker export scan rejects duplicate aliases by source bytes", () => {
  const source = new Bytes(new TextEncoder().encode(
    "const local = 1; export { local as value, local as value };",
  ));
  expect(() => scanModuleExports(source, [], [], createParseContext(source)))
    .toThrow("duplicate exported identifier");
});
