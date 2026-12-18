import type { AstTable } from "../parser/ast";
import type { LinkedImport, LinkedSource } from "./module-resolution";

export type ModuleGraph = {
  modules: LinkedSource[];
  imports: LinkedImport[];
};

export type ModuleGraphOptions = {
  entryId: string;
  entry: AstTable;
  getImports: (source: AstTable) => string[];
  resolve: (importerId: string, specifier: string) => string | undefined;
  readSource: (sourceId: string) => string;
  parseSource: (sourceId: string, source: string) => AstTable;
};

type ModuleGraphState = ModuleGraphOptions & ModuleGraph & {
  loaded: Map<string, AstTable>;
  edgeTargets: Map<string, Map<string, string | undefined>>;
};

function resolveModuleEdge(
  state: ModuleGraphState, sourceId: string, specifier: string,
): string | undefined {
  if (specifier.length === 0)
    throw new Error(`module import specifier from "${sourceId}" must not be empty`);
  const targetId = state.resolve(sourceId, specifier);
  const sourceEdges = state.edgeTargets.get(sourceId);
  if (sourceEdges?.has(specifier)) {
    if (sourceEdges.get(specifier) !== targetId)
      throw new Error(`ambiguous module resolution for "${specifier}" from "${sourceId}"`);
    return targetId;
  }
  if (targetId !== undefined && targetId.length === 0)
    throw new Error(`module resolver returned an empty identity for "${specifier}" from "${sourceId}"`);
  const edges = sourceEdges ?? new Map<string, string | undefined>();
  if (sourceEdges === undefined) state.edgeTargets.set(sourceId, edges);
  edges.set(specifier, targetId);
  if (targetId !== undefined)
    state.imports.push({ importerId: sourceId, specifier, sourceId: targetId });
  return targetId;
}

function loadModuleTarget(
  state: ModuleGraphState, sourceId: string, specifier: string, targetId: string,
): AstTable | undefined {
  if (state.loaded.has(targetId)) return undefined;
  const target = state.parseSource(targetId, state.readSource(targetId));
  state.loaded.set(targetId, target);
  state.modules.push({ specifier, sourceId: targetId, ast: target });
  return target;
}

function visitModuleGraph(state: ModuleGraphState, sourceId: string, source: AstTable): void {
  // Keep traversal frames in parallel columns so the runtime graph stays SoA.
  const frameSourceIds: string[] = [sourceId];
  const frameSources: AstTable[] = [source];
  const frameImports: string[][] = [state.getImports(source)];
  const frameNext: number[] = [0];

  // Keep depth-first discovery order without consuming the JavaScript call stack.
  while (frameSourceIds.length > 0) {
    const frame = frameSourceIds.length - 1;
    const imports = frameImports[frame];
    const next = frameNext[frame];
    if (next >= imports.length) {
      frameSourceIds.pop();
      frameSources.pop();
      frameImports.pop();
      frameNext.pop();
      continue;
    }

    frameNext[frame] = next + 1;
    const currentSourceId = frameSourceIds[frame];
    const specifier = imports[next];
    const targetId = resolveModuleEdge(state, currentSourceId, specifier);
    if (targetId === undefined) continue;
    const target = loadModuleTarget(state, currentSourceId, specifier, targetId);
    if (target === undefined) continue;
    frameSourceIds.push(targetId);
    frameSources.push(target);
    frameImports.push(state.getImports(target));
    frameNext.push(0);
  }
}

export function loadModuleGraph(options: ModuleGraphOptions): ModuleGraph {
  if (options.entryId.length === 0)
    throw new Error("module graph entry identity must not be empty");
  const state: ModuleGraphState = {
    ...options,
    modules: [],
    imports: [],
    loaded: new Map<string, AstTable>(),
    edgeTargets: new Map<string, Map<string, string | undefined>>(),
  };
  state.loaded.set(options.entryId, options.entry);
  visitModuleGraph(state, options.entryId, options.entry);
  return { modules: state.modules, imports: state.imports };
}

