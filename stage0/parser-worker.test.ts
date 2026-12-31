import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../node_modules/codegen/context";
import { parseModuleGraph } from "../node_modules/compiler/modules";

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
    const modules = context.currentParseContext!.moduleContexts!;
    const functions = modules.reduce(
      (count, module) => count + module.identifierCodeOffsets!.filter(offset => offset >= 0).length,
      0,
    );
    expect(functions).toBe(3);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
