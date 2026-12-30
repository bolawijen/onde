import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { scanModuleExports } from "../../node_modules/parser/module-exports";
import { createParseContext } from "../../node_modules/parser/parse";
import { parseModuleGraph } from "../../node_modules/compiler/modules";

test("import declarations start parser workers and load cyclic shared dependencies once", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-parser-workers-"));
  try {
    const entry = join(directory, "entry.ts");
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    const shared = join(directory, "shared.ts");

    writeFileSync(entry,
      'import * as first from "./first"; import * as second from "./second"; first.value(); second.value();',
    );
    writeFileSync(first,
      'import * as shared from "./shared"; export function value() { return 1; }',
    );
    writeFileSync(second,
      'import * as shared from "./shared"; export function value() { return 2; }',
    );
    writeFileSync(shared,
      'import * as entry from "./entry"; export function sharedValue() { return 3; }',
    );

    const context = createContext();
    await parseModuleGraph(entry, context);

    expect(context.instructs.length).toBeGreaterThan(0);
    expect(context.identifierCodeOffsets.filter((offset) => offset >= 0)).toHaveLength(3);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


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
