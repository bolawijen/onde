import type { AstTable } from "../parser/ast";
import type { LinkedImport, LinkedSource } from "./index";

export type ModuleGraph = {
  modules: LinkedSource[];
  imports: LinkedImport[];
};

export type ModuleGraphOptions = {
  entryId: string;
  entry: AstTable;
  getImports: (source: AstTable) => string[];
  resolve: (importerId: string, specifier: string) => string | undefined | Promise<string | undefined>;
  readSource: (sourceId: string) => Promise<string>;
  parseSource: (sourceId: string, source: string) => AstTable;
};

type ModuleGraphState = ModuleGraphOptions & ModuleGraph & {
  loaded: Map<string, AstTable>;
  edgeTargets: Map<string, string>;
};

async function resolveModuleEdge(
  state: ModuleGraphState, sourceId: string, specifier: string,
): Promise<string | undefined> {
  const targetId = await state.resolve(sourceId, specifier);
  if (targetId === undefined) return undefined;
  const edgeKey = sourceId + "\0" + specifier;
  const previousTarget = state.edgeTargets.get(edgeKey);
  if (previousTarget !== undefined && previousTarget !== targetId)
    throw new Error(`ambiguous module resolution for "${specifier}" from "${sourceId}"`);
  if (previousTarget === undefined) {
    state.edgeTargets.set(edgeKey, targetId);
    state.imports.push({ importerId: sourceId, specifier, sourceId: targetId });
  }
  return targetId;
}

async function loadModuleTarget(
  state: ModuleGraphState, sourceId: string, specifier: string, targetId: string,
): Promise<AstTable | undefined> {
  if (state.loaded.has(targetId)) return undefined;
  const target = state.parseSource(targetId, await state.readSource(targetId));
  state.loaded.set(targetId, target);
  state.modules.push({ specifier, sourceId: targetId, ast: target });
  return target;
}

async function visitModuleGraph(state: ModuleGraphState, sourceId: string, source: AstTable): Promise<void> {
  for (const specifier of state.getImports(source)) {
    const targetId = await resolveModuleEdge(state, sourceId, specifier);
    if (targetId === undefined) continue;
    const target = await loadModuleTarget(state, sourceId, specifier, targetId);
    if (target === undefined) continue;
    await visitModuleGraph(state, targetId, target);
  }
}

export async function loadModuleGraph(options: ModuleGraphOptions): Promise<ModuleGraph> {
  const state: ModuleGraphState = {
    ...options,
    modules: [],
    imports: [],
    loaded: new Map<string, AstTable>(),
    edgeTargets: new Map<string, string>(),
  };
  state.loaded.set(options.entryId, options.entry);
  await visitModuleGraph(state, options.entryId, options.entry);
  return { modules: state.modules, imports: state.imports };
}
