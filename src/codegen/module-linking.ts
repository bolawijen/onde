
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_VAR, identifierTextForId, nodeLength } from "../parser/ast";
import type { CompilerContext } from "./context";
import { addWarning, recordWarning } from "../diagnostic";
import { exportedLocalName, exportedNames } from "./module-symbols";
import { decodeStringLiteral, resolveLinkedSource } from "./module-resolution";
import type { LinkedImport, LinkedSource } from "./module-resolution";
import { astTextEquals } from "./ast-text";

export function sourceIdFor(source: AstTable, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[]): string | undefined {
  if (source === entry) return entryId;
  for (let __sourceDependencyIndex = 0; __sourceDependencyIndex < dependencies.length; __sourceDependencyIndex++) {
    const dependency = dependencies[__sourceDependencyIndex];
    if (dependency.ast === source) return dependency.sourceId;
  }
  let match: LinkedSource | undefined;
  for (let __sourceMatchIndex = 0; __sourceMatchIndex < dependencies.length; __sourceMatchIndex++) {
    const dependency = dependencies[__sourceMatchIndex];
    if (dependency.ast.source !== undefined && dependency.ast.source === source.source) {
      if (match) return undefined;
      match = dependency;
    }
  }
  return match?.sourceId;
}

export function linkedDependency(source: AstTable, specifier: string, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[], imports: LinkedImport[] | undefined): LinkedSource | undefined {
  return resolveLinkedSource(sourceIdFor(source, entry, entryId, dependencies), specifier, dependencies, imports);
}

function indexedExportDependency(
  ownerId: string | undefined, specifier: string,
  dependencies: LinkedSource[], imports: LinkedImport[] | undefined,
  dependencyById: Map<string, LinkedSource | null>,
  edgesByImporter: Map<string, Map<string, string | null>>,
): LinkedSource | undefined {
  if (ownerId === undefined || imports === undefined)
    return resolveLinkedSource(ownerId, specifier, dependencies, imports);
  const edges = edgesByImporter.get(ownerId);
  if (edges === undefined || !edges.has(specifier)) return undefined;
  const targetId = edges.get(specifier);
  if (targetId === null || targetId === undefined) return undefined;
  return dependencyById.get(targetId) ?? undefined;
}

function hasPluginModule(specifier: string, ctx: CompilerContext): boolean {
  const specifiers = ctx.modules[0];
  for (let index = 0; index < specifiers.length; index++)
    if (specifiers[index] === specifier) return true;
  return false;
}

function addImportedNames(info: ImportInfo, names: string[]): void {
  for (let index = 0; index < info.localNames.length; index++) names.push(info.localNames[index]);
  if (info.namespace !== undefined) names.push(info.namespace);
}

function collectExportedNames(
  source: AstTable,
  sourceId: string | undefined,
  dependencies: LinkedSource[],
  imports: LinkedImport[] | undefined,
): Set<string> {
  const names = new Set<string>();
  const visited = new Set<AstTable>();
  // Star-export walks revisit the same graph edges many times across a deep
  // chain. Index the supplied graph once so each edge lookup is constant-time.
  const dependencyById = new Map<string, LinkedSource | null>();
  for (let __dependencyIndex1 = 0; __dependencyIndex1 < dependencies.length; __dependencyIndex1++) {
    const dependency = dependencies[__dependencyIndex1];
    if (dependency.sourceId === undefined) continue;
    dependencyById.set(
      dependency.sourceId,
      dependencyById.has(dependency.sourceId) ? null : dependency,
    );
  }
  const edgesByImporter = new Map<string, Map<string, string | null>>();
  for (let __edgeIndex1 = 0; __edgeIndex1 < (imports === undefined ? 0 : imports.length); __edgeIndex1++) {
    const edge = imports[__edgeIndex1];
    let edges = edgesByImporter.get(edge.importerId);
    if (edges === undefined) {
      edges = new Map<string, string | null>();
      edgesByImporter.set(edge.importerId, edges);
    }
    edges.set(
      edge.specifier,
      edges.has(edge.specifier) ? null : edge.sourceId,
    );
  }

  const pending: { ast: AstTable; sourceId: string | undefined }[] = [{ ast: source, sourceId }];

  // Star re-exports can form long chains or cycles. Walk them iteratively so
  // export discovery has the same stack-safety guarantee as graph loading.
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (visited.has(current.ast)) continue;
    visited.add(current.ast);
    for (const name of exportedNames(current.ast)) {
      // ECMAScript star exports never forward a module default export.
      // The root dependency still exposes default to explicit named imports.
      if (current.ast !== source && name === "default") continue;
      names.add(name);
    }

    for (let node = current.ast.firstChildren[0]; node !== -1; node = current.ast.nextSiblings[node]) {
      if (current.ast.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
      let hasExportClause = false;
      let specifier: string | undefined;
      for (let child = current.ast.firstChildren[node]; child !== -1; child = current.ast.nextSiblings[child]) {
        if (current.ast.kinds[child] === SyntaxKind.NamedExports) hasExportClause = true;
        else if (current.ast.kinds[child] === SyntaxKind.NamespaceExport &&
            current.ast.firstChildren[child] !== -1) hasExportClause = true;
        else if (current.ast.kinds[child] === SyntaxKind.StringLiteral) {
          specifier = decodeStringLiteral(current.ast, child);
        }
      }
      // Only a bare `export *` traverses the dependency; namespace exports are explicit names.
      if (hasExportClause || specifier === undefined) continue;
      const dependency = indexedExportDependency(
        current.sourceId, specifier, dependencies, imports, dependencyById, edgesByImporter,
      );
      if (dependency !== undefined && !visited.has(dependency.ast)) {
        pending.push({ ast: dependency.ast, sourceId: dependency.sourceId });
      }
    }
  }
  return names;
}


export type ResolvedExportBinding = { source: AstTable; localName: string };

/** Resolve a public name through named and star re-exports to its owning source. */
export function resolveExportBinding(
  source: AstTable,
  name: string,
  entry: AstTable,
  entryId: string | undefined,
  dependencies: LinkedSource[],
  imports: LinkedImport[] | undefined,
): ResolvedExportBinding | undefined {
  // Index canonical graph identities once. Resolving each re-export edge by
  // scanning every dependency/import record makes a deep barrel chain quadratic.
  const dependencyById = new Map<string, LinkedSource | null>();
  for (let __dependencyIndex2 = 0; __dependencyIndex2 < dependencies.length; __dependencyIndex2++) {
    const dependency = dependencies[__dependencyIndex2];
    if (dependency.sourceId === undefined) continue;
    dependencyById.set(
      dependency.sourceId,
      dependencyById.has(dependency.sourceId) ? null : dependency,
    );
  }
  const edgesByImporter = new Map<string, Map<string, string | null>>();
  for (let __edgeIndex2 = 0; __edgeIndex2 < (imports === undefined ? 0 : imports.length); __edgeIndex2++) {
    const edge = imports[__edgeIndex2];
    let edges = edgesByImporter.get(edge.importerId);
    if (edges === undefined) edgesByImporter.set(edge.importerId, edges = new Map());
    edges.set(edge.specifier, edges.has(edge.specifier) ? null : edge.sourceId);
  }

  const pending: { ast: AstTable; sourceId: string | undefined; name: string }[] =
    [{ ast: source, sourceId: sourceIdFor(source, entry, entryId, dependencies), name }];
  const visited = new Map<AstTable, Set<string>>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    let names = visited.get(current.ast);
    if (names === undefined) visited.set(current.ast, names = new Set<string>());
    if (names.has(current.name)) continue;
    names.add(current.name);

    const local = exportedLocalName(current.ast, current.name);
    if (local !== undefined && (current.name === "default"
        ? current.ast.firstChildren[0] !== -1
        : exportedNames(current.ast).has(current.name))) {
      // A local export is an owner only if its declaration exists in this AST.
      let declared = false;
      for (let node = current.ast.firstChildren[0]; node !== -1; node = current.ast.nextSiblings[node]) {
        const kind = current.ast.kinds[node];
        if (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ClassDeclaration) {
          const id = current.ast.firstChildren[node];
          if (id !== -1 && astTextEquals(current.ast, id, local)) declared = true;
        } else if (kind === SyntaxKind.VariableStatement) {
          for (let child = current.ast.firstChildren[node]; child !== -1; child = current.ast.nextSiblings[child]) {
            const declarations = current.ast.kinds[child] === SyntaxKind.VariableDeclarationList
              ? current.ast.firstChildren[child] : child;
            for (let declaration = declarations; declaration !== -1; declaration = current.ast.nextSiblings[declaration]) {
              if (current.ast.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
              const id = current.ast.firstChildren[declaration];
              if (id !== -1 && astTextEquals(current.ast, id, local)) declared = true;
            }
          }
        }
      }
      if (declared) return { source: current.ast, localName: local };
    }

    for (let node = current.ast.firstChildren[0]; node !== -1; node = current.ast.nextSiblings[node]) {
      if (current.ast.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
      let specifier: string | undefined;
      let namedExports = -1;
      let hasClause = false;
      for (let child = current.ast.firstChildren[node]; child !== -1; child = current.ast.nextSiblings[child]) {
        if (current.ast.kinds[child] === SyntaxKind.NamedExports) { namedExports = child; hasClause = true; }
        else if (current.ast.kinds[child] === SyntaxKind.NamespaceExport &&
            current.ast.firstChildren[child] !== -1) hasClause = true;
        else if (current.ast.kinds[child] === SyntaxKind.StringLiteral)
          specifier = decodeStringLiteral(current.ast, child);
      }
      if (specifier === undefined) continue;
      const dependency = current.sourceId === undefined || imports === undefined
        ? linkedDependency(current.ast, specifier, entry, entryId, dependencies, imports)
        : indexedExportDependency(current.sourceId, specifier, dependencies, imports, dependencyById, edgesByImporter);
      if (!dependency) continue;
      if (namedExports !== -1) {
        for (let item = current.ast.firstChildren[namedExports]; item !== -1; item = current.ast.nextSiblings[item]) {
          if (current.ast.kinds[item] !== SyntaxKind.ExportSpecifier) continue;
          const imported = current.ast.firstChildren[item];
          if (imported === -1) continue;
          const exported = current.ast.nextSiblings[imported] === -1 ? imported : current.ast.nextSiblings[imported];
          if (!astTextEquals(current.ast, exported, current.name)) continue;
          pending.push({
            ast: dependency.ast,
            sourceId: dependency.sourceId,
            name: identifierTextForId(current.ast.nameIds[imported]) ?? "",
          });
        }
      } else if (!hasClause && current.name !== "default") {
        pending.push({ ast: dependency.ast, sourceId: dependency.sourceId, name: current.name });
      }
    }
  }
  return undefined;
}

export function exportsFor(source: AstTable, specifier: string, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[], imports: LinkedImport[] | undefined): Set<string> | undefined {
  const dependency = linkedDependency(source, specifier, entry, entryId, dependencies, imports);
  return dependency === undefined
    ? undefined
    : collectExportedNames(dependency.ast, dependency.sourceId, dependencies, imports);
}

// Import names are stored in parallel columns rather than an array of
// binding records. This keeps the self-host graph's runtime arrays SoA.
type ImportInfo = {
  spec: string;
  namespace: string | undefined;
  defaultLocal: string | undefined;
  importedNames: string[];
  localNames: string[];
};

export function importInfo(source: AstTable, node: number): ImportInfo {
  let spec = "";
  let namespace: string | undefined;
  let defaultLocal: string | undefined;
  const importedNames = [];
  const localNames = [];
  for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
    if (source.kinds[child] === SyntaxKind.DefaultClause) {
      const local = source.firstChildren[child];
      if (local !== -1) {
        defaultLocal = identifierTextForId(source.nameIds[local]) ?? "";
        importedNames.push("default");
        localNames.push(defaultLocal);
      }
    } else if (source.kinds[child] === SyntaxKind.StringLiteral) {
      spec = decodeStringLiteral(source, child);
    } else if (source.kinds[child] === SyntaxKind.NamespaceImport) {
      const local = source.firstChildren[child];
      if (local !== -1) namespace = identifierTextForId(source.nameIds[local]) ?? "";
    } else if (source.kinds[child] === SyntaxKind.ImportSpecifier) {
      const imported = source.firstChildren[child];
      const local = source.nextSiblings[imported];
      importedNames.push(identifierTextForId(source.nameIds[imported]) ?? "");
      localNames.push(local === -1
        ? identifierTextForId(source.nameIds[imported]) ?? ""
        : identifierTextForId(source.nameIds[local]) ?? "");
    }
  }
  return { spec, namespace, defaultLocal, importedNames, localNames };
}

function addBindingNames(source: AstTable, node: number, names: Set<string>): void {
  const kind = source.kinds[node];
  if (kind === SyntaxKind.Identifier) {
    names.add(identifierTextForId(source.nameIds[node]) ?? "");
    return;
  }
  if (kind === SyntaxKind.BindingElement) {
    let binding = -1;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      const childKind = source.kinds[child];
      if (childKind !== SyntaxKind.Identifier && childKind !== SyntaxKind.ObjectBindingPattern &&
          childKind !== SyntaxKind.ArrayBindingPattern) continue;
      if (binding !== -1) {
        const bindingValueStart = source.starts[binding] + nodeLength(source, binding);
        const to = source.starts[child];
        for (let at = bindingValueStart; at < to; at++) {
          if (source.source.getUint8(at) === 0x3d) {
            addBindingNames(source, binding, names);
            return;
          }
        }
      }
      binding = child;
    }
    if (binding !== -1) addBindingNames(source, binding, names);
    return;
  }
  if (kind === SyntaxKind.ObjectBindingPattern || kind === SyntaxKind.ArrayBindingPattern) {
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] === SyntaxKind.BindingElement) addBindingNames(source, child, names);
    }
  }
}

function checkImportLocalConflicts(source: AstTable, node: number, info: ImportInfo, importer: string, ctx: CompilerContext): boolean {
  const noLocalNames = info.localNames.length === 0;
  const noNamespace = info.namespace === undefined;
  if (noLocalNames) {
    if (noNamespace) return true;
  }
  const localDeclarations = new Set<string>();
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ClassDeclaration ||
        kind === SyntaxKind.EnumDeclaration) {
      const name = source.firstChildren[node];
      if (name !== -1) addBindingNames(source, name, localDeclarations);
    } else if (kind === SyntaxKind.VariableStatement) {
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        if (source.kinds[child] === SyntaxKind.VariableDeclaration) {
          const name = source.firstChildren[child];
          if (name !== -1) addBindingNames(source, name, localDeclarations);
        } else if (source.kinds[child] === SyntaxKind.VariableDeclarationList) {
          for (let declaration = source.firstChildren[child]; declaration !== -1; declaration = source.nextSiblings[declaration]) {
            if (source.kinds[declaration] === SyntaxKind.VariableDeclaration) {
              const name = source.firstChildren[declaration];
              if (name !== -1) addBindingNames(source, name, localDeclarations);
            }
          }
        }
      }
    }
  }
  const importedNames: string[] = [];
  addImportedNames(info, importedNames);
  const seenImports = new Set<string>();
  for (let __importedNameIndex = 0; __importedNameIndex < importedNames.length; __importedNameIndex++) {
    const name = importedNames[__importedNameIndex];
    if (seenImports.has(name)) {
      recordWarning(ctx, `linked module "${info.spec}" imported by "${importer}" binds "${name}" more than once`);
      return false;
    }
    seenImports.add(name);
    for (let other = source.firstChildren[0]; other !== -1; other = source.nextSiblings[other]) {
      if (other === node || source.kinds[other] !== SyntaxKind.ImportDeclaration) continue;
      const otherInfo = importInfo(source, other);
      const otherNames: string[] = [];
      addImportedNames(otherInfo, otherNames);
      if (otherNames.includes(name)) {
        recordWarning(ctx, `linked module "${info.spec}" imported by "${importer}" binds "${name}" more than once`);
        return false;
      }
    }
    if (!localDeclarations.has(name)) continue;
    recordWarning(ctx, `linked module "${info.spec}" imported by "${importer}" binds "${name}", which conflicts with a local declaration`);
    return false;
  }
  return true;
}

function checkImportBindings(info: ImportInfo, exports: Set<string>, importer: string, ctx: CompilerContext): boolean {
  for (let index = 0; index < info.importedNames.length; index++) {
    const imported = info.importedNames[index];
    if (!exports.has(imported)) {
      recordWarning(ctx, `linked module "${info.spec}" imported by "${importer}" does not export member "${imported}"`);
      return false;
    }
  }
  return true;
}

function checkImportAtNode(source: AstTable, node: number, entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  const info = importInfo(source, node);
  const spec = info.spec;
  const ignoredImports = ctx.ignoredImports;
  let ignored = false;
  for (let ignoredIndex = 0; ignoredIndex < ignoredImports.length; ignoredIndex++) {
    if (ignoredImports[ignoredIndex] === spec) ignored = true;
  }
  if (ignored) return true;

  const moduleEntryId = ctx.moduleEntryId;
  const moduleImports = ctx.moduleImports;
  const exports = exportsFor(source, spec, entry, moduleEntryId, dependencies, moduleImports);
  const importerId = sourceIdFor(source, entry, moduleEntryId, dependencies);
  const importer = importerId ?? "<entry>";
  const pluginModule = hasPluginModule(spec, ctx);
  const importedCount = info.importedNames.length;

  if (info.namespace) {
    if (!exports && !pluginModule) {
      recordWarning(ctx, `source selfhost cannot resolve linked namespace module "${spec}"`);
      return false;
    }
    if (exports) ctx.namespaceImports.set(info.namespace, { spec, exports });
    const localNamesValid = checkImportLocalConflicts(source, node, info, importer, ctx);
    if (!localNamesValid) return false;
  }
  if (importedCount === 0) return true;
  if (!exports) {
    if (pluginModule) return true;
    recordWarning(ctx, `source selfhost cannot resolve linked module "${spec}" imported by "${importer}"`);
    return false;
  }
  const localNamesValid = checkImportLocalConflicts(source, node, info, importer, ctx);
  if (!localNamesValid) return false;
  return checkImportBindings(info, exports, importer, ctx);
}
function unwrapNamespaceReceiver(source: AstTable, node: number): number {
  let receiver = node;
  while (receiver !== -1) {
    const kind = source.kinds[receiver];
    if (kind !== SyntaxKind.ParenthesizedExpression && kind !== SyntaxKind.AsExpression &&
        kind !== SyntaxKind.TypeAssertionExpression && kind !== SyntaxKind.NonNullExpression &&
        kind !== SyntaxKind.SatisfiesExpression) break;
    receiver = source.firstChildren[receiver];
  }
  return receiver;
}

function isShadowedByLocalBinding(source: AstTable, node: number, name: string): boolean {
  for (let parent = source.owners[node]; parent !== -1; parent = source.owners[parent]) {
    const kind = source.kinds[parent];
    if (kind === SyntaxKind.Block) {
      const pending: { node: number; nestedBlock: boolean }[] = [{ node: parent, nestedBlock: false }];
      while (pending.length > 0) {
        const current = pending.pop()!;
        for (let child = source.firstChildren[current.node]; child !== -1; child = source.nextSiblings[child]) {
          const childKind = source.kinds[child];
          if (childKind === SyntaxKind.Block) {
            pending.push({ node: child, nestedBlock: true });
            continue;
          }
          if (childKind === SyntaxKind.FunctionDeclaration || childKind === SyntaxKind.FunctionExpression ||
              childKind === SyntaxKind.ArrowFunction || childKind === SyntaxKind.MethodDeclaration ||
              childKind === SyntaxKind.Constructor) continue;
          if (childKind === SyntaxKind.VariableStatement) {
            let shadowed = false;
            for (let declaration = source.firstChildren[child]; declaration !== -1; declaration = source.nextSiblings[declaration]) {
              let declarationList = child;
              let currentDeclaration = declaration;
              if (source.kinds[declaration] === SyntaxKind.VariableDeclarationList) {
                declarationList = declaration;
                currentDeclaration = source.firstChildren[declarationList];
              } else if (source.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
              for (; currentDeclaration !== -1; currentDeclaration = source.nextSiblings[currentDeclaration]) {
                if (source.kinds[currentDeclaration] !== SyntaxKind.VariableDeclaration) continue;
                const isVar = ((source.flags[child] | source.flags[declarationList]) & AST_FLAG_VAR) !== 0;
                if (current.nestedBlock && !isVar) continue;
                const binding = source.firstChildren[currentDeclaration];
                const names = new Set<string>();
                if (binding !== -1) addBindingNames(source, binding, names);
                if (names.has(name)) shadowed = true;
              }
            }
            if (shadowed) return true;
            continue;
          }
          if (!current.nestedBlock && (childKind === SyntaxKind.VariableDeclaration ||
              childKind === SyntaxKind.ClassDeclaration || childKind === SyntaxKind.EnumDeclaration ||
              childKind === SyntaxKind.FunctionDeclaration)) {
            const binding = source.firstChildren[child];
            const names = new Set<string>();
            if (binding !== -1) addBindingNames(source, binding, names);
            if (names.has(name)) return true;
          }
          pending.push({ node: child, nestedBlock: current.nestedBlock });
        }
      }
    }
    if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.FunctionExpression &&
        kind !== SyntaxKind.ArrowFunction && kind !== SyntaxKind.MethodDeclaration &&
        kind !== SyntaxKind.Constructor) continue;

    // The hand-written parser stores ordinary function parameter names
    // as direct Identifier children (after the function name), rather than
    // materializing Parameter nodes. Stop at the body so identifiers inside
    // the function cannot be mistaken for parameters.
    if (kind === SyntaxKind.FunctionDeclaration) {
      let sawFunctionName = false;
      for (let child = source.firstChildren[parent]; child !== -1; child = source.nextSiblings[child]) {
        const childKind = source.kinds[child];
        if (childKind === SyntaxKind.Block) break;
        if (childKind !== SyntaxKind.Identifier) continue;
        if (!sawFunctionName) {
          sawFunctionName = true;
          continue;
        }
        if (astTextEquals(source, child, name)) return true;
      }
    }

    // Search explicit Parameter nodes (used by arrow-function and typed
    // frontends) whose nearest function-like ancestor is this function.
    for (let candidate = 0; candidate < source.kinds.length; candidate++) {
      if (source.kinds[candidate] !== SyntaxKind.Parameter) continue;
      let owner = source.owners[candidate];
      while (owner !== -1 && owner !== parent) {
        const ownerKind = source.kinds[owner];
        if (ownerKind === SyntaxKind.FunctionDeclaration || ownerKind === SyntaxKind.FunctionExpression ||
            ownerKind === SyntaxKind.ArrowFunction || ownerKind === SyntaxKind.MethodDeclaration ||
            ownerKind === SyntaxKind.Constructor) break;
        owner = source.owners[owner];
      }
      if (owner !== parent) continue;
      const parameterNames = new Set<string>();
      const parameterName = source.firstChildren[candidate];
      if (parameterName !== -1) addBindingNames(source, parameterName, parameterNames);
      if (parameterNames.has(name)) return true;
    }
  }
  return false;
}

function checkNamespaceProperty(source: AstTable, node: number, ctx: CompilerContext): boolean {
  const receiver = source.firstChildren[node];
  let property = receiver === -1 ? -1 : source.nextSiblings[receiver];
  // Optional element access may expose the question-dot and bracket tokens
  // as siblings in the compact AST. Skip punctuation before reading its key.
  while (property !== -1 &&
      (source.kinds[property] === SyntaxKind.QuestionDotToken ||
       source.kinds[property] === SyntaxKind.OpenBracketToken ||
       source.kinds[property] === SyntaxKind.CloseBracketToken)) {
    property = source.nextSiblings[property];
  }
  const namespaceReceiver = unwrapNamespaceReceiver(source, receiver);
  if (receiver === -1 || property === -1 || namespaceReceiver === -1 ||
      source.kinds[namespaceReceiver] !== SyntaxKind.Identifier) return true;
  const namespaceName = identifierTextForId(source.nameIds[namespaceReceiver]) ?? "";
  if (isShadowedByLocalBinding(source, node, namespaceName)) return true;
  const namespace = ctx.namespaceImports.get(namespaceName);
  if (!namespace) return true;
  const elementAccess = source.kinds[node] === SyntaxKind.ElementAccessExpression;
  const memberNode = elementAccess &&
    source.kinds[property] !== SyntaxKind.StringLiteral
    ? (source.firstChildren[property] === -1 ? property : source.firstChildren[property])
    : property;
  if (memberNode === -1) return true;
  if (elementAccess && source.kinds[memberNode] !== SyntaxKind.StringLiteral) {
    recordWarning(ctx, `linked module "${namespace.spec}" uses unsupported computed namespace member access`);
    return false;
  }
  const member = elementAccess
    ? decodeStringLiteral(source, memberNode)
    : identifierTextForId(source.nameIds[memberNode]) ?? "";
  if (!namespace.exports.has(member)) {
    recordWarning(ctx, `linked module "${namespace.spec}" does not export namespace member "${member}"`);
    return false;
  }
  return true;
}

function checkNamespaceMembers(source: AstTable, ctx: CompilerContext): boolean {
  for (let node = 0; node < source.kinds.length; node++) {
    const kind = source.kinds[node];
    if ((kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.ElementAccessExpression) &&
        !checkNamespaceProperty(source, node, ctx)) return false;
  }
  return true;
}


function checkNamespaceValues(source: AstTable, ctx: CompilerContext): boolean {
  for (let node = 0; node < source.kinds.length; node++) {
    if (source.kinds[node] !== SyntaxKind.Identifier) continue;

    // The namespace import's own binding identifier is a declaration, not a
    // runtime use of the namespace object. Do not classify it as an escaped
    // namespace value while validating member-only namespace usage.
    let declaration = node;
    while (declaration !== -1 && source.kinds[declaration] !== SyntaxKind.ImportDeclaration) {
      declaration = source.owners[declaration];
    }
    if (declaration !== -1) continue;

    // Namespace imports used only in TypeScript type positions are erased by
    // the compiler. They are not runtime namespace-object escapes and must not
    // block lowering of the linked module.
    let typeOwner = source.owners[node];
    let typeOnly = false;
    while (typeOwner !== -1) {
      const typeKind = source.kinds[typeOwner];
      if (typeKind === SyntaxKind.TypeReference || typeKind === SyntaxKind.TypeQuery ||
          typeKind === SyntaxKind.TypeAliasDeclaration || typeKind === SyntaxKind.InterfaceDeclaration ||
          typeKind === SyntaxKind.TypeLiteral || typeKind === SyntaxKind.FunctionType ||
          typeKind === SyntaxKind.ConstructorType || typeKind === SyntaxKind.ArrayType ||
          typeKind === SyntaxKind.TupleType || typeKind === SyntaxKind.UnionType ||
          typeKind === SyntaxKind.IntersectionType || typeKind === SyntaxKind.ConditionalType ||
          typeKind === SyntaxKind.IndexedAccessType || typeKind === SyntaxKind.MappedType ||
          typeKind === SyntaxKind.TypeOperator || typeKind === SyntaxKind.LiteralType ||
          typeKind === SyntaxKind.ParenthesizedType) {
        typeOnly = true;
        break;
      }
      typeOwner = source.owners[typeOwner];
    }
    if (typeOnly) continue;

    const name = identifierTextForId(source.nameIds[node]) ?? "";
    const namespace = ctx.namespaceImports.get(name);
    if (!namespace || isShadowedByLocalBinding(source, node, name)) continue;

    let current = node;
    let parent = source.owners[current];
    while (parent !== -1) {
      const kind = source.kinds[parent];
      if (kind === SyntaxKind.ImportDeclaration) break;
      if (kind === SyntaxKind.ParenthesizedExpression || kind === SyntaxKind.AsExpression ||
          kind === SyntaxKind.TypeAssertionExpression || kind === SyntaxKind.NonNullExpression ||
          kind === SyntaxKind.SatisfiesExpression) {
        current = parent;
        parent = source.owners[current];
        continue;
      }
      if ((kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.ElementAccessExpression) &&
          source.firstChildren[parent] === current) break;
      recordWarning(ctx, `linked module "${namespace.spec}" uses namespace import "${name}" as a value; namespace objects are unsupported`);
      return false;
    }
    if (parent === -1) {
      recordWarning(ctx, `linked module "${namespace.spec}" uses namespace import "${name}" as a value; namespace objects are unsupported`);
      return false;
    }
  }
  return true;
}

export function checkImports(source: AstTable, entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  ctx.namespaceImports.clear();
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] === SyntaxKind.ImportDeclaration && !checkImportAtNode(source, node, entry, dependencies, ctx)) return false;
  }
  return checkNamespaceMembers(source, ctx) && checkNamespaceValues(source, ctx);
}
