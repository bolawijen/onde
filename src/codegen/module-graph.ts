import type { AstTable } from "../parser/ast";
import type { LinkedImport, LinkedSource } from "./module-resolution";
import { moduleImports } from "./module-resolution";
import { resolveModulePathSync } from "./module-resolver";
import { readFileSync } from "fs";
import { Bytes } from "../bytes";
import { parse } from "../parser/parse";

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
  const stack: { sourceId: string; source: AstTable; imports: string[]; next: number }[] = [{
    sourceId,
    source,
    imports: state.getImports(source),
    next: 0,
  }];

  // Keep depth-first discovery order without consuming the JavaScript call stack.
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.imports.length) {
      stack.pop();
      continue;
    }

    const specifier = frame.imports[frame.next++];
    const targetId = resolveModuleEdge(state, frame.sourceId, specifier);
    if (targetId === undefined) continue;
    const target = loadModuleTarget(state, frame.sourceId, specifier, targetId);
    if (target === undefined) continue;
    stack.push({
      sourceId: targetId,
      source: target,
      imports: state.getImports(target),
      next: 0,
    });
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


function selfhostImports(source: AstTable): string[] {
  const imports = moduleImports(source);
  const result: string[] = [];
  for (let i = 0; i < imports.length; i++) {
    if (imports[i] !== "./parser/typescript" &&
        imports[i] !== "./plugins/index" &&
        imports[i] !== "typescript") result.push(imports[i]);
  }
  return result;
}

/**
 * Load the compiler's source graph without passing callback functions through
 * an AST object literal. All I/O, resolution and parsing operations are direct
 * calls, so self-host codegen can lower this path without function values.
 */
export function loadSelfhostModuleGraph(entryId: string, entry: AstTable): ModuleGraph {
  if (entryId.length === 0) throw new Error("module graph entry identity must not be empty");

  const modules: LinkedSource[] = [];
  const imports: LinkedImport[] = [];
  const loaded = new Map<string, AstTable>();
  const edgeTargets = new Map<string, Map<string, string | undefined>>();
  const stack: { sourceId: string; imports: string[]; next: number }[] = [{
    sourceId: entryId,
    imports: selfhostImports(entry),
    next: 0,
  }];
  loaded.set(entryId, entry);

  // Keep depth-first discovery order without consuming the JavaScript call stack.
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.imports.length) {
      stack.pop();
      continue;
    }

    const specifier = frame.imports[frame.next];
    frame.next = frame.next + 1;
    if (specifier.length === 0)
      throw new Error(`module import specifier from "${frame.sourceId}" must not be empty`);

    const targetId = resolveModulePathSync(frame.sourceId, specifier);
    let sourceEdges = edgeTargets.get(frame.sourceId);
    if (sourceEdges === undefined) {
      sourceEdges = new Map<string, string | undefined>();
      edgeTargets.set(frame.sourceId, sourceEdges);
    }
    if (sourceEdges.has(specifier)) {
      if (sourceEdges.get(specifier) !== targetId)
        throw new Error(`ambiguous module resolution for "${specifier}" from "${frame.sourceId}"`);
      continue;
    }
    sourceEdges.set(specifier, targetId);
    if (targetId === undefined) continue;
    imports.push({ importerId: frame.sourceId, specifier, sourceId: targetId });
    if (loaded.has(targetId)) continue;

    const source = readFileSync(targetId, "utf8");
    const bytes = new Bytes(source.length);
    bytes.writeUtf8(source);
    const ast = parse(bytes);
    loaded.set(targetId, ast);
    modules.push({ specifier, sourceId: targetId, ast });
    stack.push({
      sourceId: targetId,
      imports: selfhostImports(ast),
      next: 0,
    });
  }

  return { modules, imports };
}
