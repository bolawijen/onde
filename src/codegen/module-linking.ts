import { readUtf8 } from "../name";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_VAR, nodeLength } from "../parser/ast";
import type { CompilerContext } from "./context";
import { exportedLocalName, exportedNames } from "./module-symbols";
import { decodeStringLiteral, resolveLinkedSource } from "./module-resolution";
import type { LinkedImport, LinkedSource } from "./module-resolution";

export function sourceIdFor(source: AstTable, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[]): string | undefined {
  if (source === entry) return entryId;
  const exact = dependencies.find((dependency) => dependency.ast === source);
  if (exact) return exact.sourceId;
  let match: LinkedSource | undefined;
  for (const dependency of dependencies) {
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
  for (const dependency of dependencies) {
    if (dependency.sourceId === undefined) continue;
    dependencyById.set(
      dependency.sourceId,
      dependencyById.has(dependency.sourceId) ? null : dependency,
    );
  }
  const edgesByImporter = new Map<string, Map<string, string | null>>();
  for (const edge of imports ?? []) {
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
  const resolveExportDependency = (ownerId: string | undefined, specifier: string): LinkedSource | undefined => {
    if (ownerId === undefined || imports === undefined) {
      return resolveLinkedSource(ownerId, specifier, dependencies, imports);
    }
    const edges = edgesByImporter.get(ownerId);
    if (edges === undefined || !edges.has(specifier)) return undefined;
    const targetId = edges.get(specifier);
    if (targetId === null || targetId === undefined) return undefined;
    return dependencyById.get(targetId) ?? undefined;
  };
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
          specifier = decodeStringLiteral(readUtf8(
            current.ast.source, current.ast.starts[child], nodeLength(current.ast, child),
          ));
        }
      }
      // Only a bare `export *` traverses the dependency; namespace exports are explicit names.
      if (hasExportClause || specifier === undefined) continue;
      const dependency = resolveExportDependency(current.sourceId, specifier);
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
  for (const dependency of dependencies) {
    if (dependency.sourceId === undefined) continue;
    dependencyById.set(
      dependency.sourceId,
      dependencyById.has(dependency.sourceId) ? null : dependency,
    );
  }
  const edgesByImporter = new Map<string, Map<string, string | null>>();
  for (const edge of imports ?? []) {
    let edges = edgesByImporter.get(edge.importerId);
    if (edges === undefined) edgesByImporter.set(edge.importerId, edges = new Map());
    edges.set(edge.specifier, edges.has(edge.specifier) ? null : edge.sourceId);
  }
  const resolveExportDependency = (ownerId: string | undefined, owner: AstTable, specifier: string): LinkedSource | undefined => {
    if (imports === undefined || ownerId === undefined) {
      return linkedDependency(owner, specifier, entry, entryId, dependencies, imports);
    }
    const edges = edgesByImporter.get(ownerId);
    if (edges === undefined || !edges.has(specifier)) return undefined;
    const targetId = edges.get(specifier);
    if (targetId === null || targetId === undefined) return undefined;
    return dependencyById.get(targetId) ?? undefined;
  };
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
          if (id !== -1 && readUtf8(current.ast.source, current.ast.starts[id], nodeLength(current.ast, id)) === local) declared = true;
        } else if (kind === SyntaxKind.VariableStatement) {
          for (let child = current.ast.firstChildren[node]; child !== -1; child = current.ast.nextSiblings[child]) {
            const declarations = current.ast.kinds[child] === SyntaxKind.VariableDeclarationList
              ? current.ast.firstChildren[child] : child;
            for (let declaration = declarations; declaration !== -1; declaration = current.ast.nextSiblings[declaration]) {
              if (current.ast.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
              const id = current.ast.firstChildren[declaration];
              if (id !== -1 && readUtf8(current.ast.source, current.ast.starts[id], nodeLength(current.ast, id)) === local) declared = true;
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
          specifier = decodeStringLiteral(readUtf8(current.ast.source, current.ast.starts[child], nodeLength(current.ast, child)));
      }
      if (specifier === undefined) continue;
      const dependency = resolveExportDependency(current.sourceId, current.ast, specifier);
      if (!dependency) continue;
      if (namedExports !== -1) {
        for (let item = current.ast.firstChildren[namedExports]; item !== -1; item = current.ast.nextSiblings[item]) {
          if (current.ast.kinds[item] !== SyntaxKind.ExportSpecifier) continue;
          const imported = current.ast.firstChildren[item];
          if (imported === -1) continue;
          const exported = current.ast.nextSiblings[imported] === -1 ? imported : current.ast.nextSiblings[imported];
          if (readUtf8(current.ast.source, current.ast.starts[exported], nodeLength(current.ast, exported)) !== current.name) continue;
          pending.push({
            ast: dependency.ast,
            sourceId: dependency.sourceId,
            name: readUtf8(current.ast.source, current.ast.starts[imported], nodeLength(current.ast, imported)),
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

function importBinding(source: AstTable, child: number): { imported: string; local: string } {
  const imported = source.firstChildren[child];
  const local = source.nextSiblings[imported];
  return {
    imported: readUtf8(source.source, source.starts[imported], nodeLength(source, imported)),
    local: local === -1
      ? readUtf8(source.source, source.starts[imported], nodeLength(source, imported))
      : readUtf8(source.source, source.starts[local], nodeLength(source, local)),
  };
}

export function importInfo(source: AstTable, node: number): { spec: string; namespace: string | undefined; defaultLocal: string | undefined; bindings: { imported: string; local: string }[] } {
  let spec = "";
  let namespace: string | undefined;
  let defaultLocal: string | undefined;
  const bindings: { imported: string; local: string }[] = [];
  for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
    if (source.kinds[child] === SyntaxKind.DefaultClause) {
      const local = source.firstChildren[child];
      if (local !== -1) defaultLocal = readUtf8(source.source, source.starts[local], nodeLength(source, local));
    } else if (source.kinds[child] === SyntaxKind.StringLiteral) {
      spec = decodeStringLiteral(readUtf8(source.source, source.starts[child], nodeLength(source, child)));
    } else if (source.kinds[child] === SyntaxKind.NamespaceImport) {
      const local = source.firstChildren[child];
      if (local !== -1) namespace = readUtf8(source.source, source.starts[local], nodeLength(source, local));
    } else if (source.kinds[child] === SyntaxKind.ImportSpecifier) {
      bindings.push(importBinding(source, child));
    }
  }
  return { spec, namespace, defaultLocal, bindings };
}

// Link named imports between source source tables when every dependency has
// function-only module scope. Runtime module state and re-exports need a real
// module storage model and are rejected here instead of being flattened.
type ImportInfo = {
  spec: string;
  namespace: string | undefined;
  defaultLocal: string | undefined;
  bindings: { imported: string; local: string }[];
};

function addBindingNames(source: AstTable, node: number, names: Set<string>): void {
  const kind = source.kinds[node];
  if (kind === SyntaxKind.Identifier) {
    names.add(readUtf8(source.source, source.starts[node], nodeLength(source, node)));
    return;
  }
  if (kind === SyntaxKind.BindingElement) {
    let binding = -1;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      const childKind = source.kinds[child];
      if (childKind !== SyntaxKind.Identifier && childKind !== SyntaxKind.ObjectBindingPattern &&
          childKind !== SyntaxKind.ArrayBindingPattern) continue;
      if (binding !== -1) {
        const from = source.starts[binding] + nodeLength(source, binding);
        const to = source.starts[child];
        for (let at = from; at < to; at++) {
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
  if (info.bindings.length === 0 && info.namespace === undefined) return true;
  const localDeclarations = new Set<string>();
  const addName = (node: number): void => {
    const name = source.firstChildren[node];
    if (name !== -1) addBindingNames(source, name, localDeclarations);
  };
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ClassDeclaration ||
        kind === SyntaxKind.EnumDeclaration) {
      addName(node);
    } else if (kind === SyntaxKind.VariableStatement) {
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        if (source.kinds[child] === SyntaxKind.VariableDeclaration) {
          addName(child);
        } else if (source.kinds[child] === SyntaxKind.VariableDeclarationList) {
          for (let declaration = source.firstChildren[child]; declaration !== -1; declaration = source.nextSiblings[declaration]) {
            if (source.kinds[declaration] === SyntaxKind.VariableDeclaration) addName(declaration);
          }
        }
      }
    }
  }
  const importedNames = info.namespace === undefined
    ? info.bindings.map((binding) => binding.local)
    : [...info.bindings.map((binding) => binding.local), info.namespace];
  const seenImports = new Set<string>();
  for (const name of importedNames) {
    if (seenImports.has(name)) {
      ctx.warnings.push(`linked module "${info.spec}" imported by "${importer}" binds "${name}" more than once`);
      return false;
    }
    seenImports.add(name);
    for (let other = source.firstChildren[0]; other !== -1; other = source.nextSiblings[other]) {
      if (other === node || source.kinds[other] !== SyntaxKind.ImportDeclaration) continue;
      const otherInfo = importInfo(source, other);
      const otherNames = otherInfo.namespace === undefined
        ? otherInfo.bindings.map((binding) => binding.local)
        : [...otherInfo.bindings.map((binding) => binding.local), otherInfo.namespace];
      if (otherNames.includes(name)) {
        ctx.warnings.push(`linked module "${info.spec}" imported by "${importer}" binds "${name}" more than once`);
        return false;
      }
    }
    if (!localDeclarations.has(name)) continue;
    ctx.warnings.push(`linked module "${info.spec}" imported by "${importer}" binds "${name}", which conflicts with a local declaration`);
    return false;
  }
  return true;
}

function checkImportBindings(info: ImportInfo, exports: Set<string>, importer: string, ctx: CompilerContext): boolean {
  for (const binding of info.bindings) {
    if (!exports.has(binding.imported)) {
      ctx.warnings.push(`linked module "${info.spec}" imported by "${importer}" does not export member "${binding.imported}"`);
      return false;
    }
  }
  return true;
}

function checkImportAtNode(source: AstTable, node: number, entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  const info = importInfo(source, node);
  if (ctx.ignoredImports.includes(info.spec)) return true;
  if (info.defaultLocal !== undefined) {
    ctx.warnings.push(`linked module \"${info.spec}\" imported by \"${sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>"}\" uses unsupported default import \"${info.defaultLocal}\"`);
    return false;
  }
  const exports = exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
  if (info.namespace) {
    if (!exports && !ctx.modules.some((module) => module.specifier === info.spec)) {
      ctx.warnings.push(`source selfhost cannot resolve linked namespace module "${info.spec}"`);
      return false;
    }
    if (exports) ctx.namespaceImports.set(info.namespace, { spec: info.spec, exports });
    const importer = sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
    if (!checkImportLocalConflicts(source, node, info, importer, ctx)) return false;
  }
  if (info.bindings.length === 0) return true;
  if (!exports) {
    if (ctx.modules.some((module) => module.specifier === info.spec)) return true;
    ctx.warnings.push(`source selfhost cannot resolve linked module "${info.spec}" imported by "${sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>"}"`);
    return false;
  }
  const importer = sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
  if (!checkImportLocalConflicts(source, node, info, importer, ctx)) return false;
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

function forEachVariableDeclaration(
  source: AstTable,
  statement: number,
  visit: (declaration: number, declarationList: number) => void,
): void {
  for (let child = source.firstChildren[statement]; child !== -1; child = source.nextSiblings[child]) {
    if (source.kinds[child] === SyntaxKind.VariableDeclaration) {
      visit(child, statement);
    } else if (source.kinds[child] === SyntaxKind.VariableDeclarationList) {
      for (let declaration = source.firstChildren[child]; declaration !== -1; declaration = source.nextSiblings[declaration]) {
        if (source.kinds[declaration] === SyntaxKind.VariableDeclaration) visit(declaration, child);
      }
    }
  }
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
            forEachVariableDeclaration(source, child, (declaration, declarationList) => {
              const isVar = ((source.flags[child] | source.flags[declarationList]) & AST_FLAG_VAR) !== 0;
              if (current.nestedBlock && !isVar) return;
              const binding = source.firstChildren[declaration];
              const names = new Set<string>();
              if (binding !== -1) addBindingNames(source, binding, names);
              if (names.has(name)) shadowed = true;
            });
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
        if (readUtf8(source.source, source.starts[child], nodeLength(source, child)) === name) return true;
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
  const namespaceName = readUtf8(
    source.source, source.starts[namespaceReceiver], nodeLength(source, namespaceReceiver),
  );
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
    ctx.warnings.push(`linked module "${namespace.spec}" uses unsupported computed namespace member access`);
    return false;
  }
  const member = elementAccess
    ? decodeStringLiteral(readUtf8(source.source, source.starts[memberNode], nodeLength(source, memberNode)))
    : readUtf8(source.source, source.starts[memberNode], nodeLength(source, memberNode));
  if (!namespace.exports.has(member)) {
    ctx.warnings.push(`linked module "${namespace.spec}" does not export namespace member "${member}"`);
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

    const name = readUtf8(source.source, source.starts[node], nodeLength(source, node));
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
      ctx.warnings.push(`linked module "${namespace.spec}" uses namespace import "${name}" as a value; namespace objects are unsupported`);
      return false;
    }
    if (parent === -1) {
      ctx.warnings.push(`linked module "${namespace.spec}" uses namespace import "${name}" as a value; namespace objects are unsupported`);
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
