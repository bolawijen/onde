import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { Bytes } from "../../node_modules/bytes";
import { moduleDefinitions } from "../../node_modules/global";
import { loadModules } from "../../node_modules/compiler/plugin";
import { parseModuleGraph } from "../../node_modules/compiler/modules";
import { createParseContext } from "../../node_modules/parser/parse";
import { createContext } from "../../node_modules/codegen/context";

export async function compileModules(files: Record<string, string>, entry = "entry.ts") {
  const root = mkdtempSync(join(tmpdir(), "onde-module-test-"));
  try {
    for (const [name, source] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    const ctx = createContext();
    ctx.modules = loadModules(moduleDefinitions);
    await parseModuleGraph(join(root, entry), ctx, async path => {
      const source = new Bytes(new TextEncoder().encode(readFileSync(path, "utf8")));
      return createParseContext(source);
    });
    return ctx;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
