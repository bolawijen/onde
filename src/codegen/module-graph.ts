import type { AstTable } from "../parser/ast";
import type { LinkedImport, LinkedSource } from "./index";

export type ModuleGraph = {
  modules: LinkedSource[];
  imports: LinkedImport[];
};

export async function loadModuleGraph(
  entryId: string,
  entry: AstTable,
  getImports: (source: AstTable) => string[],
  resolve: (importerId: string, specifier: string) => string | undefined | Promise<string | undefined>,
  readSource: (sourceId: string) => Promise<string>,
  parseSource: (sourceId: string, source: string) => AstTable,
): Promise<ModuleGraph> {
  const modules: LinkedSource[] = [];
  const imports: LinkedImport[] = [];
  const loaded = new Map<string, AstTable>();
  loaded.set(entryId, entry);

  const visit = async (sourceId: string, source: AstTable): Promise<void> => {
    for (const specifier of getImports(source)) {
      const targetId = await resolve(sourceId, specifier);
      if (targetId === undefined) continue;

      imports.push({ importerId: sourceId, specifier, sourceId: targetId });
      if (loaded.has(targetId)) continue;

      const target = parseSource(targetId, await readSource(targetId));
      loaded.set(targetId, target);
      modules.push({ specifier, sourceId: targetId, ast: target });
      await visit(targetId, target);
    }
  };

  await visit(entryId, entry);
  return { modules, imports };
}
