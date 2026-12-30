import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, configureBuildContext } from "../../node_modules/codegen/context";
import { saveEntryStackBase } from "../../node_modules/codegen/codegen";
import { parseModuleGraph } from "../../node_modules/compiler/modules";

export async function compileModules(files: Record<string, string>) {
  const directory = mkdtempSync(join(tmpdir(), "onde-compile-test-"));
  try {
    for (const [name, source] of Object.entries(files))
      writeFileSync(join(directory, name), source);
    const context = createContext();
    configureBuildContext(context);
    saveEntryStackBase(context);
    context.processStackBaseOffset = context.entryStackBaseOffset;
    await parseModuleGraph(join(directory, "entry.ts"), context);
    return context;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
