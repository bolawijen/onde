import { addWarning, warningKey } from "../diagnostic";
import { readIntern, readInternText, readNameId, readNumericConstant, writeIntern } from "../name";
import { astInternId, astNameId, astTextEquals, internAstNames } from "./ast-text";
import { funcIndex, funcIndexInSource, funcIndexInSourceById } from "./functions";
import { visit } from "./codegen";
import type { CompilerContext } from "./context";
import { resetTables } from "./tables";
import { collectFunctions, functionBlobs } from "./functions";
import { inferFunctionParameterLayouts } from "./call-user";
import { validateLinkedDependencies } from "./module-validation";
import { checkImports, exportsFor, importInfo, linkedDependency, resolveExportBinding, sourceIdFor } from "./module-linking";
import { moduleImports } from "./module-resolution";
import type { LinkedImport, LinkedSource } from "./module-resolution";
export { moduleImportAt, moduleImportCount, moduleImports, resolveLinkedSource } from "./module-resolution";
export type { LinkedImport, LinkedSource } from "./module-resolution";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_CONST, AST_FLAG_LET, AST_FLAG_VAR, identifierTextForId, numericLiteralValue } from "../parser/ast";
import { store } from "./control-flow";
import { movPatch } from "./patch";

function hasBunArgvReference(table: AstTable): boolean {
  if (table.kinds === undefined || table.firstChildren === undefined ||
      table.nextSiblings === undefined) return false;
  for (let index = 0; index < table.nodeCount; index++) {
    if (table.kinds[index] !== SyntaxKind.PropertyAccessExpression) continue;
    const receiver = table.firstChildren[index];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1 ||
        table.kinds[receiver] !== SyntaxKind.Identifier ||
        table.kinds[property] !== SyntaxKind.Identifier) continue;
    if (astTextEquals(table, receiver, "Bun") && astTextEquals(table, property, "argv"))
      return true;
  }
  return false;
}

function initializeProcessStackBase(ctx: CompilerContext): void {
  if (ctx.processStackBaseOffset >= 0) return;
  ctx.processStackBaseOffset = ctx.internPool.length;
  ctx.internPool.push(new Uint8Array(8));
  // Capture the original process-entry rsp before generated code can push
  // temporaries, reserve outgoing arguments, or enter function frames.
  movPatch(8, ctx.processStackBaseOffset, ctx);
  store(8, 0, 4, ctx);
}

function registerPluginFunctions(ctx: CompilerContext): void {
  const names = ctx.modules[4];
  const functions = ctx.modules[5];
  for (let memberIndex = 0; memberIndex < names.length; memberIndex++) {
    const member = names[memberIndex];
    const id = writeIntern(member, ctx);
    ctx.builtins[id] = functions[memberIndex];
  }
}

export { callExpression } from "./calls";
export * from "./string";
export * from "./type";
export { createContext, configureSelfhostContext } from "./context";
export { loadModuleGraph } from "./module-graph";
export { resolveModulePath, resolveModulePathSync } from "./module-resolver";

export function generate(ast: AstTable, ctx) {
  if (hasBunArgvReference(ast)) initializeProcessStackBase(ctx);
  // Intern only the members of the enabled extensions, so an extension that is
  // not enabled contributes no names (and no data bytes) to the output.
  registerPluginFunctions(ctx);
  ctx.localModuleSpecs.length = 0;
  ctx.localModuleImportTables.length = 0;
  ctx.localModuleImportSpecs.length = 0;
  ctx.localImportNames.length = 0;
  internAstNames(ast, ctx);
  // console.debug('generate', {ast, ctx})
  // visit() handles node lowering; source-name interning stays at this
  // AstTable entry point so the native selfhost path needs no TS AST helpers.
  visit(0, ast, ctx);

  // console.debug('after codegen', ctx)

  return ctx
}

function moduleSources(entry: AstTable, dependencies: LinkedSource[]): AstTable[] {
  const sources: AstTable[] = [entry];
  for (let index = 0; index < dependencies.length; index++) {
    const dependency = dependencies[index];
    sources[sources.length] = dependency.ast;
  }
  return sources;
}

function dependencyImports(dependencies: LinkedSource[]): LinkedImport[] | undefined {
  const imports: LinkedImport[] = [];
  let hasLinkedIdentity = false;
  for (let index = 0; index < dependencies.length; index++) {
    const dependency = dependencies[index];
    const importerId = dependency.importerId;
    const sourceId = dependency.sourceId;
    if (importerId !== undefined) hasLinkedIdentity = true;
    if (sourceId !== undefined) hasLinkedIdentity = true;
    if (importerId !== undefined) {
      if (sourceId !== undefined) {
        imports[imports.length] = {
          importerId,
          specifier: dependency.specifier,
          sourceId,
        };
      }
    }
  }
  if (!hasLinkedIdentity) return undefined;
  return imports;
}

function numericConstant(source: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const kind = source.kinds[index];
  if (kind === SyntaxKind.NumericLiteral) {
    const value = numericLiteralValue(source, index);
    return Number.isFinite(value) ? value : undefined;
  }
  if (kind === SyntaxKind.Identifier) {
    const id = astNameId(source, index, ctx);
    return readNumericConstant(id, ctx);
  }
  if (kind === SyntaxKind.ParenthesizedExpression)
    return numericConstant(source, source.firstChildren[index], ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const value = numericConstant(source, source.firstChildren[index], ctx);
    if (value === undefined) return undefined;
    const operator = source.operatorKinds[index];
    if (operator === SyntaxKind.PlusToken) return value;
    if (operator === SyntaxKind.MinusToken) return -value;
    if (operator === SyntaxKind.TildeToken) return ~value;
    return undefined;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = source.firstChildren[index];
    const right = source.nextSiblings[left];
    const a = numericConstant(source, left, ctx);
    const b = numericConstant(source, right, ctx);
    if (a === undefined || b === undefined) return undefined;
    switch (source.operatorKinds[index]) {
      case SyntaxKind.PlusToken: return a + b;
      case SyntaxKind.MinusToken: return a - b;
      case SyntaxKind.AsteriskToken: return a * b;
      case SyntaxKind.SlashToken: return a / b;
      case SyntaxKind.PercentToken: return a % b;
      case SyntaxKind.BarToken: return a | b;
      case SyntaxKind.AmpersandToken: return a & b;
      case SyntaxKind.CaretToken: return a ^ b;
      case SyntaxKind.LessThanLessThanToken: return a << b;
      case SyntaxKind.GreaterThanGreaterThanToken: return a >> b;
      case SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return a >>> b;
      default: return undefined;
    }
  }
  return undefined;
}

function importedObjectInitializer(source: AstTable, localName: string): number {
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.VariableStatement ||
        (source.flags[node] & AST_FLAG_CONST) === 0) continue;
    const __declarations1 = variableDeclarations(source, node);
    for (let __declarationIndex1 = 0; __declarationIndex1 < __declarations1.length; __declarationIndex1++) {
      const declaration = __declarations1[__declarationIndex1];
      const name = source.firstChildren[declaration];
      if (name === -1 || source.kinds[name] !== SyntaxKind.Identifier ||
          identifierTextForId(source.nameIds[name]) !== localName) continue;
      const initializer = source.nextSiblings[name];
      if (initializer !== -1 && source.nextSiblings[initializer] === -1 &&
          source.kinds[initializer] === SyntaxKind.ObjectLiteralExpression)
        return initializer;
    }
  }
  return -1;
}

function registerImportedObjectConstants(
  localName: string, source: AstTable, initializer: number, ctx: CompilerContext,
): void {
  const namespaceId = writeIntern(localName, ctx);
  // The namespace table is keyed by the source-level import name. Identical
  // imports of the same shared constant object need only one property map.
  if (ctx.namespaceConstantIds.indexOf(namespaceId) !== -1) return;

  ctx.namespaceConstantIds.push(namespaceId);
  ctx.namespaceConstantStarts.push(ctx.namespaceConstantMemberIds.length);
  let count = 0;
  for (let property = source.firstChildren[initializer]; property !== -1;
      property = source.nextSiblings[property]) {
    if (source.kinds[property] !== SyntaxKind.PropertyAssignment) continue;
    const key = source.firstChildren[property];
    const valueNode = key === -1 ? -1 : source.nextSiblings[key];
    if (key === -1 || valueNode === -1 ||
        source.kinds[key] !== SyntaxKind.Identifier ||
        source.nextSiblings[valueNode] !== -1) continue;
    const member = identifierTextForId(source.nameIds[key]) ?? "";
    if (member.length === 0) continue;
    const value = numericConstant(source, valueNode, ctx);
    if (value === undefined || !Number.isFinite(value)) continue;

    // Store each imported object member as a numeric compile-time constant.
    // The qualified intern key avoids colliding with ordinary module bindings.
    const valueId = writeIntern(`${localName}.${member}`, ctx);
    const constantIndex = ctx.constantIds.indexOf(valueId);
    if (constantIndex === -1) {
      ctx.constantIds.push(valueId);
      ctx.constantValues.push(value);
    } else {
      ctx.constantValues[constantIndex] = value;
    }
    ctx.namespaceConstantMemberIds.push(writeIntern(member, ctx));
    ctx.namespaceConstantValueIds.push(valueId);
    count++;
  }
  ctx.namespaceConstantCounts.push(count);
}

function visitModuleTopLevel(
  source: AstTable, importsOnly: boolean, entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext,
): void {
  const previousSourceName = ctx.currentSourceFileName;
  ctx.currentSourceFileName = sourceIdFor(source, entry, ctx.moduleEntryId, dependencies);
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ExportDeclaration ||
        kind === SyntaxKind.ExportAssignment || kind === SyntaxKind.ClassDeclaration) continue;
    if (kind === SyntaxKind.ImportDeclaration) {
      const info = importInfo(source, node);
      const ignoredImports = ctx.ignoredImports;
      let ignored = false;
      for (let ignoredIndex = 0; ignoredIndex < ignoredImports.length; ignoredIndex++) {
        if (ignoredImports[ignoredIndex] === info.spec) ignored = true;
      }
      if (ignored) continue;
    }
    if (kind === SyntaxKind.VariableStatement) {
      const materialized = allConstantsMaterialized(source, node, ctx);
      const unreferenced = isUnreferencedConst(source, node, ctx);
      if (materialized || unreferenced) continue;
    }
    if (importsOnly && kind !== SyntaxKind.ImportDeclaration) continue;
    if (ctx.deferPluginErrors) {
      visit(node, source, ctx);
    } else {
      const warningMessageStart = ctx.warningMessages.length;
      visit(node, source, ctx);
      const sourceId = sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
      const warningMessageEnd = ctx.warningMessages.length;
       for (let __warningIndex = warningMessageStart; __warningIndex < warningMessageEnd; __warningIndex++) {
         const warning = ctx.warningMessages[__warningIndex];
        
        ctx.warnings.delete(warning);
        ctx.warningKeys.delete(warningKey(warning));
        addWarning(ctx, `${sourceId}: ${warning}`);
      }
    }
  }
  ctx.currentSourceFileName = previousSourceName;
}

export function generateModules(entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext, entryId?: string, imports?: LinkedImport[]): CompilerContext {
  ctx.moduleEntryId = entryId;
  ctx.moduleImports = imports ?? dependencyImports(dependencies);
  if (entryId !== undefined) {
    for (let dependencyIndex = 0; dependencyIndex < dependencies.length; dependencyIndex++) {
      const dependency = dependencies[dependencyIndex];
      if (dependency.sourceId === entryId) {
        addWarning(ctx, `linked module identity "${entryId}" duplicates the entry module`);
        return ctx;
      }
    }
  }
  return generateModulesInternal(entry, dependencies, ctx);
}
function eraseTypeIdentifiers(source: AstTable, node: number, ctx: CompilerContext): void {
  if (source.kinds[node] === SyntaxKind.Identifier) {
    const id = astNameId(source, node, ctx);
    const count = ctx.moduleIdentifierCounts.get(id) ?? 0;
    if (count <= 1) ctx.moduleIdentifierCounts.delete(id);
    else ctx.moduleIdentifierCounts.set(id, count - 1);
  }
  for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child])
    eraseTypeIdentifiers(source, child, ctx);
}

function variableDeclarations(source: AstTable, statement: number): number[] {
  const declarations: number[] = [];
  for (let child = source.firstChildren[statement]; child !== -1; child = source.nextSiblings[child]) {
    if (source.kinds[child] === SyntaxKind.VariableDeclaration) declarations.push(child);
    else if (source.kinds[child] === SyntaxKind.VariableDeclarationList) {
      for (let declaration = source.firstChildren[child]; declaration !== -1; declaration = source.nextSiblings[declaration]) {
        if (source.kinds[declaration] === SyntaxKind.VariableDeclaration) declarations.push(declaration);
      }
    }
  }
  return declarations;
}

function registerLocalFunctionAliases(source: AstTable, ctx: CompilerContext): void {
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.VariableStatement ||
        (source.flags[node] & AST_FLAG_CONST) === 0) continue;
    const __declarations2 = variableDeclarations(source, node);
    for (let __declarationIndex2 = 0; __declarationIndex2 < __declarations2.length; __declarationIndex2++) {
      const declaration = __declarations2[__declarationIndex2];
      const name = source.firstChildren[declaration];
      const initializer = name === -1 ? -1 : source.nextSiblings[name];
      if (name === -1 || initializer === -1 ||
          source.kinds[name] !== SyntaxKind.Identifier ||
          source.kinds[initializer] !== SyntaxKind.Identifier) continue;
      const target = funcIndexInSourceById(astInternId(source, initializer, ctx), source, ctx);
      if (target === -1) continue;
      const aliasId = astInternId(source, name, ctx);
      if (funcIndexInSourceById(aliasId, source, ctx) !== -1) continue;

      // A const initialized with a local function is a static call alias, not
      // a runtime variable. Reuse the original declaration and parameter
      // layout so calls through the alias target the same function body.
      ctx.funcNames.push(aliasId);
      ctx.funcParamStarts.push(ctx.funcParamStarts[target] ?? 0);
      ctx.funcParamCounts.push(ctx.funcParamCounts[target] ?? 0);
      ctx.funcLocalCounts.push(ctx.funcLocalCounts[target] ?? 0);
      ctx.funcStmts.push(ctx.funcStmts[target]);
      ctx.funcSources.push(ctx.funcSources[target]);
      ctx.funcOwnerSources.push(source);
      ctx.funcOffsets.push(-1);
      ctx.funcReturnLayouts.push(ctx.funcReturnLayouts[target] ?? -1);
      ctx.funcReturnParamIndices.push(ctx.funcReturnParamIndices[target] ?? -1);
    }
  }
}

function firstVariableDeclaration(source: AstTable, statement: number): number {
  for (let part = source.firstChildren[statement]; part !== -1; part = source.nextSiblings[part]) {
    const kind = source.kinds[part];
    if (kind === SyntaxKind.VariableDeclaration) return part;
    if (kind === SyntaxKind.VariableDeclarationList) {
      const first = source.firstChildren[part];
      if (first !== -1) return first;
    }
  }
  return -1;
}

function nextVariableDeclaration(source: AstTable, statement: number, declaration: number): number {
  const parent = source.owners[declaration];
  for (let sibling = source.nextSiblings[declaration]; sibling !== -1; sibling = source.nextSiblings[sibling]) {
    if (source.kinds[sibling] === SyntaxKind.VariableDeclaration) return sibling;
  }
  if (parent !== statement) {
    for (let sibling = source.nextSiblings[parent]; sibling !== -1; sibling = source.nextSiblings[sibling]) {
      const kind = source.kinds[sibling];
      if (kind === SyntaxKind.VariableDeclaration) return sibling;
      if (kind === SyntaxKind.VariableDeclarationList) {
        const first = source.firstChildren[sibling];
        if (first !== -1) return first;
      }
    }
  }
  return -1;
}

function canDiscardModuleInitializer(source: AstTable, initializer: number, ctx: CompilerContext, depth: number): boolean {
  if (initializer < 0 || depth > 64) return false;
  const kind = source.kinds[initializer];
  if (kind === SyntaxKind.ArrowFunction ||
      kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword ||
      kind === SyntaxKind.NullKeyword ||
      kind === SyntaxKind.StringLiteral ||
      kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.NumericLiteral) return true;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return canDiscardModuleInitializer(source, source.firstChildren[initializer], ctx, depth + 1);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = source.operatorKinds[initializer];
    if (operator !== SyntaxKind.PlusToken && operator !== SyntaxKind.MinusToken &&
        operator !== SyntaxKind.TildeToken && operator !== SyntaxKind.ExclamationToken) return false;
    return canDiscardModuleInitializer(source, source.firstChildren[initializer], ctx, depth + 1);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = source.operatorKinds[initializer];
    if (operator !== SyntaxKind.PlusToken && operator !== SyntaxKind.MinusToken &&
        operator !== SyntaxKind.AsteriskToken && operator !== SyntaxKind.SlashToken &&
        operator !== SyntaxKind.PercentToken && operator !== SyntaxKind.BarToken &&
        operator !== SyntaxKind.AmpersandToken && operator !== SyntaxKind.CaretToken &&
        operator !== SyntaxKind.LessThanLessThanToken &&
        operator !== SyntaxKind.GreaterThanGreaterThanToken &&
        operator !== SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return false;
    const left = source.firstChildren[initializer];
    const right = left === -1 ? -1 : source.nextSiblings[left];
    return left !== -1 && right !== -1 &&
      canDiscardModuleInitializer(source, left, ctx, depth + 1) &&
      canDiscardModuleInitializer(source, right, ctx, depth + 1);
  }
  return false;
}

function isUnreferencedConst(source: AstTable, node: number, ctx: CompilerContext): boolean {
  const kind = source.kinds[node];
  const flags = source.flags[node];
  if (kind !== SyntaxKind.VariableStatement) return false;
  if ((flags & AST_FLAG_CONST) === 0) return false;
  let declaration = firstVariableDeclaration(source, node);
  if (declaration === -1) return false;
  while (declaration !== -1) {
    const name = source.firstChildren[declaration];
    if (name === -1 || source.kinds[name] !== SyntaxKind.Identifier) return false;
    const id = astNameId(source, name, ctx);
    const initializer = source.nextSiblings[name];
    const specialConstant = astTextEquals(source, name, "CmpOp") ||
      astTextEquals(source, name, "BinOp") || astTextEquals(source, name, "syntaxKindNames");
    const functionAlias = initializer !== -1 && source.kinds[initializer] === SyntaxKind.Identifier &&
      funcIndexInSourceById(astNameId(source, initializer, ctx), source, ctx) !== -1;
    // These compiler metadata tables are deliberately erased, and imported
    // function aliases are compile-time names even when their alias is used.
    let skipCountCheck = false;
    if (specialConstant) skipCountCheck = true;
    if (functionAlias) skipCountCheck = true;
    if (!skipCountCheck) {
      const discardable = canDiscardModuleInitializer(source, initializer, ctx, 0);
      if (!discardable) return false;
      const occurrenceCount = ctx.moduleIdentifierCounts.get(id) ?? 0;
      if (occurrenceCount > 1) return false;
    }
    declaration = nextVariableDeclaration(source, node, declaration);
  }
  return true;
}

function allConstantsMaterialized(source: AstTable, node: number, ctx: CompilerContext): boolean {
  const flags = source.flags[node];
  if ((flags & AST_FLAG_CONST) === 0) return false;
  let declaration = firstVariableDeclaration(source, node);
  if (declaration === -1) return false;
  const materialized = ctx.materializedConstants.get(source);
  if (materialized === undefined) return false;
  while (declaration !== -1) {
    const isPresent = materialized.has(declaration);
    if (!isPresent) {
      const isUnused = isUnreferencedDeclaration(source, declaration, ctx);
      if (!isUnused) return false;
    }
    declaration = nextVariableDeclaration(source, node, declaration);
  }
  return true;
}

function isUnreferencedDeclaration(source: AstTable, declaration: number, ctx: CompilerContext): boolean {
  const name = source.firstChildren[declaration];
  if (name === -1) return false;
  if (source.kinds[name] !== SyntaxKind.Identifier) return false;
  const initializer = source.nextSiblings[name];
  const discardable = canDiscardModuleInitializer(source, initializer, ctx, 0);
  if (!discardable) return false;
  const id = astNameId(source, name, ctx);
  return astTextEquals(source, name, "CmpOp") || astTextEquals(source, name, "BinOp") ||
    astTextEquals(source, name, "syntaxKindNames") ||
    (ctx.moduleIdentifierCounts.get(id) ?? 0) <= 1;
}

function generateModulesInternal(entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): CompilerContext {
  if (!validateLinkedDependencies(dependencies, ctx)) return ctx;


  if (!checkImports(entry, entry, dependencies, ctx)) return ctx;
  for (let __dependencyIndex5 = 0; __dependencyIndex5 < dependencies.length; __dependencyIndex5++) {
    const dependency = dependencies[__dependencyIndex5];
    if (!checkImports(dependency.ast, entry, dependencies, ctx)) return ctx;
  }


  ctx.localModuleImportTables.length = 0;
  ctx.localModuleImportSpecs.length = 0;
  const __moduleSourcesForImports = moduleSources(entry, dependencies);
  for (let __moduleSourceIndex = 0; __moduleSourceIndex < __moduleSourcesForImports.length; __moduleSourceIndex++) {
    const source = __moduleSourcesForImports[__moduleSourceIndex];
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      const info = importInfo(source, node);
      if (!linkedDependency(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports)) continue;
      ctx.localModuleImportTables.push(source);
      ctx.localModuleImportSpecs.push(info.spec);
    }
  }
  ctx.localImportNames.length = 0;
  registerPluginFunctions(ctx);
  resetTables(ctx);
  // Function scanning registers object layouts and local bindings before the
  // normal module lowering pass. Seed source identifiers before those scans.
  const __moduleSourcesForInterning = moduleSources(entry, dependencies);
  for (let __moduleSourceIndex2 = 0; __moduleSourceIndex2 < __moduleSourcesForInterning.length; __moduleSourceIndex2++) {
    const source = __moduleSourcesForInterning[__moduleSourceIndex2];
    internAstNames(source, ctx);
  }
  let needsProcessStackBase = hasBunArgvReference(entry);
  for (let dependencyIndex = 0; dependencyIndex < dependencies.length; dependencyIndex++) {
    const dependency = dependencies[dependencyIndex];
    const dependencySource = dependency.ast;
    const dependencyUsesArgv = hasBunArgvReference(dependencySource);
    if (dependencyUsesArgv) needsProcessStackBase = true;
  }
  if (needsProcessStackBase) initializeProcessStackBase(ctx);

  collectFunctions(entry, ctx, false);
  for (let __collectDependencyIndex = 0; __collectDependencyIndex < dependencies.length; __collectDependencyIndex++) {
    collectFunctions(dependencies[__collectDependencyIndex].ast, ctx, true);
  }

  const functionSources = moduleSources(entry, dependencies);
  for (let __functionSourceIndex = 0; __functionSourceIndex < functionSources.length; __functionSourceIndex++) {
    const source = functionSources[__functionSourceIndex];
    registerLocalFunctionAliases(source, ctx);
  }

  // Give each local import binding an entry in the function table. This keeps
  // call-site lookup name-based while allowing an imported function to have a
  // different local name (for example, { original as alias }).
  ctx.moduleSources = moduleSources(entry, dependencies);
  ctx.moduleSourceNames.length = 0;
  ctx.moduleSourceNames[0] = ctx.moduleEntryId ?? "<entry>";
  for (let dependencyIndex = 0; dependencyIndex < dependencies.length; dependencyIndex++) {
    const dependency = dependencies[dependencyIndex];
    ctx.moduleSourceNames[dependencyIndex + 1] = dependency.sourceId ?? dependency.specifier;
  }
  ctx.moduleIdentifierCounts.clear();
  for (let __contextSourceIndex7 = 0; __contextSourceIndex7 < ctx.moduleSources.length; __contextSourceIndex7++) {
    const source = ctx.moduleSources[__contextSourceIndex7];
    for (let node = 0; node < source.kinds.length; node++) {
      if (source.kinds[node] !== SyntaxKind.Identifier) continue;
      const id = astNameId(source, node, ctx);
      ctx.moduleIdentifierCounts.set(id, (ctx.moduleIdentifierCounts.get(id) ?? 0) + 1);
    }
  }
  // Type aliases and interfaces are erased; none of their identifiers are
  // runtime references to same-named const values.
  for (let __contextSourceIndex8 = 0; __contextSourceIndex8 < ctx.moduleSources.length; __contextSourceIndex8++) {
    const source = ctx.moduleSources[__contextSourceIndex8];
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] === SyntaxKind.TypeAliasDeclaration ||
          source.kinds[node] === SyntaxKind.InterfaceDeclaration)
        eraseTypeIdentifiers(source, node, ctx);
    }
  }
  ctx.materializedConstants.clear();
  // Fold numeric constant expressions into the constant table so module
  // flags and masks do not consume persistent variable registers.

  // The current constant table is keyed by interned name, not module identity.
  // Reject duplicate module-level names rather than silently letting the last
  // dependency overwrite the value observed by every other module.
  const constantOwners = new Map<number, { source: AstTable; numericValue: number | undefined }>();
  for (let __contextSourceIndex9 = 0; __contextSourceIndex9 < ctx.moduleSources.length; __contextSourceIndex9++) {
    const source = ctx.moduleSources[__contextSourceIndex9];
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.VariableStatement ||
          (source.flags[node] & AST_FLAG_CONST) === 0) continue;
      const __declarations3 = variableDeclarations(source, node);
    for (let __declarationIndex3 = 0; __declarationIndex3 < __declarations3.length; __declarationIndex3++) {
      const declaration = __declarations3[__declarationIndex3];
        const name = source.firstChildren[declaration];
        const initializer = name === -1 ? -1 : source.nextSiblings[name];
        if (name === -1 || source.kinds[name] !== SyntaxKind.Identifier) continue;
        const id = astInternId(source, name, ctx);
        const numericValue = initializer === -1 ? undefined : numericConstant(source, initializer, ctx);
        const owner = constantOwners.get(id);
        if (owner && owner.source !== source) {
          // Identical private numeric constants are value-equivalent and are
          // already represented by the shared constant table. Keep rejecting
          // different values and non-numeric state, which need module storage.
          if (numericValue !== undefined && owner.numericValue === numericValue) continue;
          const symbol = identifierTextForId(source.nameIds[name]) ?? String(id);
          const firstOwner = sourceIdFor(owner.source, entry, ctx.moduleEntryId, dependencies) ?? "<unknown>";
          const secondOwner = sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<unknown>";
          addWarning(ctx, 
            `linked modules "${firstOwner}" and "${secondOwner}" declare duplicate constant "${symbol}"; module-scoped constant storage is required`,
          );
          return ctx;
        }
        constantOwners.set(id, { source, numericValue });
      }
    }
  }
  // Numeric module constants live in the constant table, not the six
  // callee-saved variable registers. This keeps private constants independent
  // of the number of linked modules.
  for (let __contextSourceIndex10 = 0; __contextSourceIndex10 < ctx.moduleSources.length; __contextSourceIndex10++) {
    const source = ctx.moduleSources[__contextSourceIndex10];
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.VariableStatement ||
          (source.flags[node] & AST_FLAG_CONST) === 0 || isUnreferencedConst(source, node, ctx)) continue;
      const __declarations4 = variableDeclarations(source, node);
    for (let __declarationIndex4 = 0; __declarationIndex4 < __declarations4.length; __declarationIndex4++) {
      const declaration = __declarations4[__declarationIndex4];
        const name = source.firstChildren[declaration];
        const initializer = name === -1 ? -1 : source.nextSiblings[name];
        if (name === -1 || source.kinds[name] !== SyntaxKind.Identifier || initializer === -1) continue;
        const value = numericConstant(source, initializer, ctx);
        if (value === undefined) continue;
        const id = astInternId(source, name, ctx);
        const existing = ctx.constantIds.indexOf(id);
        if (existing === -1) {
          ctx.constantIds.push(id);
          ctx.constantValues.push(value);
        } else ctx.constantValues[existing] = value;
        let nodes = ctx.materializedConstants.get(source);
        if (!nodes) ctx.materializedConstants.set(source, nodes = new Set<number>());
        nodes.add(declaration);
      }
    }
  }
  ctx.namespaceImportIds.length = 0;
  ctx.namespaceImportStarts.length = 0;
  ctx.namespaceImportCounts.length = 0;
  ctx.namespaceImportMemberIds.length = 0;
  ctx.namespaceImportFunctions.length = 0;
  ctx.namespaceConstantIds.length = 0;
  ctx.namespaceConstantStarts.length = 0;
  ctx.namespaceConstantCounts.length = 0;
  ctx.namespaceConstantMemberIds.length = 0;
  ctx.namespaceConstantValueIds.length = 0;
  for (let __contextSourceIndex11 = 0; __contextSourceIndex11 < ctx.moduleSources.length; __contextSourceIndex11++) {
    const source = ctx.moduleSources[__contextSourceIndex11];
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      const info = importInfo(source, node);
      const dependency = linkedDependency(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
      if (!dependency) continue;
      if (info.namespace) {
        const exports = exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports) ?? new Set<string>();
        ctx.namespaceImportIds.push(writeIntern(info.namespace, ctx));
        ctx.namespaceImportStarts.push(ctx.namespaceImportMemberIds.length);
        let count = 0;
        for (const member of exports) {
          const resolved = resolveExportBinding(dependency.ast, member, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
          if (resolved === undefined) continue;
          const target = funcIndexInSource(resolved.localName, resolved.source, ctx);
          if (target === -1) continue;
          ctx.namespaceImportMemberIds.push(writeIntern(member, ctx));
          ctx.namespaceImportFunctions.push(target);
          count++;
        }
        ctx.namespaceImportCounts.push(count);
      }
      for (let bindingIndex = 0; bindingIndex < info.importedNames.length; bindingIndex++) {
        const imported = info.importedNames[bindingIndex];
        const local = info.localNames[bindingIndex];
        const localId = writeIntern(local, ctx);
        const resolved = resolveExportBinding(dependency.ast, imported, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
        if (resolved === undefined) continue;
        const exportedName = resolved.localName;
        const importedId = readIntern(exportedName, ctx);
        const constant = readNumericConstant(importedId, ctx);
        if (constant !== undefined) {
          if (localId !== importedId) {
            ctx.constantIds.push(localId);
            ctx.constantValues.push(constant);
          }
          continue;
        }
        const target = funcIndexInSource(exportedName, resolved.source, ctx);
        if (target === -1) continue;
        let aliasExists = false;
        for (let index = 0; index < ctx.funcNames.length; index++) {
          if (ctx.funcNames[index] === localId && ctx.funcOwnerSources[index] === source) {
            aliasExists = true;
            break;
          }
        }
        if (aliasExists) continue;
        ctx.funcNames.push(localId);
        // Imported aliases share the original function body and therefore its
        // frame-capacity estimate. Keep every parallel function table aligned.
        ctx.funcLocalCounts.push(ctx.funcLocalCounts[target] ?? 0);
        const paramStart = ctx.funcParamStarts[target];
        const paramCount = ctx.funcParamCounts[target];
        ctx.funcParamStarts.push(ctx.funcParamNames.length);
        ctx.funcParamCounts.push(paramCount);
        for (let i = 0; i < paramCount; i++)
          ctx.funcParamNames.push(ctx.funcParamNames[paramStart + i]);
        ctx.funcStmts.push(ctx.funcStmts[target]);
        ctx.funcSources.push(ctx.funcSources[target]);
        ctx.funcOwnerSources.push(source);
        ctx.funcOffsets.push(-1);
        ctx.funcReturnLayouts.push(ctx.funcReturnLayouts[target] ?? -1);
        ctx.funcReturnParamIndices.push(ctx.funcReturnParamIndices[target] ?? -1);
      }
    }
  }

  // Function names are scoped to their declaring source. Calls and imports
  // resolve through funcIndexInSourceById, so equal private names in separate
  // modules remain distinct symbols instead of colliding in a global name table.



  // Materialise dependency constants before compiling entry expressions that
  // may reference them. Only the validated single numeric const form reaches here.
  for (let __dependencyIndex6 = 0; __dependencyIndex6 < dependencies.length; __dependencyIndex6++) {
    const dependency = dependencies[__dependencyIndex6];
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node])
      if (dependency.ast.kinds[node] === SyntaxKind.VariableStatement &&
          !allConstantsMaterialized(dependency.ast, node, ctx) &&
          !isUnreferencedConst(dependency.ast, node, ctx)) visit(node, dependency.ast, ctx);
  }
  // Numeric members of imported const objects (for example, SyntaxKind)
  // use the same static property map as namespace-imported constants.
  for (let __contextSourceIndex12 = 0; __contextSourceIndex12 < ctx.moduleSources.length; __contextSourceIndex12++) {
    const source = ctx.moduleSources[__contextSourceIndex12];
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      const info = importInfo(source, node);
      const dependency = linkedDependency(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
      if (!dependency) continue;
      if (info.namespace) {
        const exports = exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports) ?? new Set<string>();
        ctx.namespaceConstantIds.push(writeIntern(info.namespace, ctx));
        ctx.namespaceConstantStarts.push(ctx.namespaceConstantMemberIds.length);
        let count = 0;
        for (const member of exports) {
          const resolved = resolveExportBinding(dependency.ast, member, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
          if (resolved === undefined || funcIndexInSource(resolved.localName, resolved.source, ctx) !== -1) continue;
          const id = readIntern(resolved.localName, ctx);
          if (id === -1 || (readNameId(id, ctx) === undefined && readNumericConstant(id, ctx) === undefined)) continue;
          ctx.namespaceConstantMemberIds.push(writeIntern(member, ctx));
          ctx.namespaceConstantValueIds.push(id);
          count++;
        }
        ctx.namespaceConstantCounts.push(count);
        continue;
      }

      for (let bindingIndex = 0; bindingIndex < info.importedNames.length; bindingIndex++) {
        const imported = info.importedNames[bindingIndex];
        const local = info.localNames[bindingIndex];
        const resolved = resolveExportBinding(dependency.ast, imported, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
        if (resolved === undefined || funcIndexInSource(resolved.localName, resolved.source, ctx) !== -1) continue;
        const initializer = importedObjectInitializer(resolved.source, resolved.localName);
        if (initializer !== -1)
          registerImportedObjectConstants(local, resolved.source, initializer, ctx);
      }
    }
  }
  visitModuleTopLevel(entry, false, entry, dependencies, ctx);
  for (let __topLevelDependencyIndex = 0; __topLevelDependencyIndex < dependencies.length; __topLevelDependencyIndex++) {
    visitModuleTopLevel(dependencies[__topLevelDependencyIndex].ast, true, entry, dependencies, ctx);
  }

  for (let __localImportIndex13 = 0; __localImportIndex13 < ctx.localImportNames.length; __localImportIndex13++) {
    const id = ctx.localImportNames[__localImportIndex13];
    const name = readInternText(id, ctx);
    if (name === "Bytes") continue;
    if (!ctx.funcNames.includes(id) && readNameId(id, ctx) === undefined && readNumericConstant(id, ctx) === undefined) {
      addWarning(ctx, `source linked import "${name}" is not a linked function or constant`);
    }
  }
  inferFunctionParameterLayouts(ctx);
  functionBlobs(0, entry, ctx);
  return ctx;
}
