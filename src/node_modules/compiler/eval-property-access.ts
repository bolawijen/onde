import type * as ts from "typescript";
import { AST_FLAG_OPTIONAL_ACCESS, AST_PARAMETER_AST_TABLE } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { identifierText } from "../parser/identifier";
import { SyntaxKind } from "../parser/syntax";
import { internTextEquals, internTextIndex, readIntern, readNumericConstant } from "../name";
import { namespaceConstant, PARAM_LAYOUT_AST_TABLE, PARAM_LAYOUT_LINKED_IMPORT_ARRAY, PARAM_LAYOUT_LINKED_SOURCE_ARRAY } from "./context";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";
import { loadElem, movImm, movFloatImm, movReg } from "./control-flow";
import { dataAddr } from "./tables";
import { objectAccess } from "./object";
import { getBlob, getBuffer, getBufferById, blobLength, blobType, bufferLength, evalString, objectPropertySlotById, PROP_OBJECT } from "./tables";
import { nameValueRegister } from "./eval-storage";
import { objectReturnLayout } from "./eval-object-layout";
import { sourceUserCall } from "./calls";
import { pluginProperty } from "./source-plugin-calls";
import { MAP_KIND, setApiResult } from "./builtin-values";

/**
 * Canonical createContext() slot order. Cross-module CompilerContext access
 * uses these indexes as byte offsets, so this must match Object.keys(ctx).
 */
export const COMPILER_CONTEXT_FIELDS = [
  "instructLength",
  "instructs",
  "internPool",
  "internStarts",
  "internLengths",
  "astNameIds",
  "dataOffsets",
  "runtimeArrayRegistryHeadOffset",
  "builtins",
  "namedImports",
  "importOffsets",
  "callArgStarts",
  "callArgCounts",
  "argKinds",
  "argVals",
  "argNumbers",
  "stringVals",
  "runtimeStringVars",
  "floatVars",
  "booleanVars",
  "undefinedVars",
  "nullVars",
  "integerVars",
  "bufferSizes",
  "arrayVars",
  "integerArrayVars",
  "bufferSigned",
  "bufferLengths",
  "objectPropStarts",
  "objectPropCounts",
  "objectPropNames",
  "objectPropValues",
  "objectLayouts",
  "objectPropRootNames",
  "objectPropRootLayouts",
  "objectPropValueTypes",
  "objectPropObjectIds",
  "objectDepth",
  "objectInitIndices",
  "blobLengths",
  "blobOffsets",
  "blobTypes",
  "patchIndexes",
  "patchOffsets",
  "patchKinds",
  "identifiers",
  "identifierPaths",
  "vars",
  "globalNameIds",
  "globalOffsets",
  "constantIds",
  "constantValues",
  "imports",
  "funcNames",
  "funcParamStarts",
  "funcParamCounts",
  "funcParamNames",
  "funcLocalCounts",
  "funcStmts",
  "funcSources",
  "funcOwnerSources",
  "funcOffsets",
  "funcReturnLayouts",
  "funcReturnParamIndices",
  "funcReturnArraySizes",
  "funcReturnArrayFlags",
  "funcParamLayoutStates",
  "funcParamLayoutIds",
  "activeFunction",
  "currentSourceFileName",
  "callOperands",
  "callFuncs",
  "loopBreakJumps",
  "loopContinueJumps",
  "exceptionJumps",
  "exceptionFinallyDepths",
  "finallyStack",
  "finallyScopeCache",
  "loopBreakStarts",
  "loopContinueStarts",
  "switchDispatchJumps",
  "switchClauseStarts",
  "switchDispatchStarts",
  "switchClauseStartStarts",
  "switchDefaultNodes",
  "switchDefaultIndexes",
  "switchCurrentClauses",
  "switchNodes",
  "localNames",
  "functionFrame",
  "localNameScopes",
  "returnJumps",
  "exceptionReturnJumps",
  "callExceptionHandlerEnabled",
  "runtimeExceptionSavedRegisters",
  "entryStackBaseReady",
  "entryStackBaseOffset",
  "processStackBaseOffset",
  "flags",
  "warnings",
  "warningKeys",
  "warningMessages",
  "pluginErrors",
  "sourceCallResult",
  "deferPluginErrors",
  "localModuleSpecs",
  "localModuleImportTables",
  "localModuleImportSpecs",
  "localImportNames",
  "namespaceImportIds",
  "namespaceImportStarts",
  "namespaceImportCounts",
  "namespaceImportMemberIds",
  "namespaceImportFunctions",
  "namespaceConstantIds",
  "namespaceConstantStarts",
  "namespaceConstantCounts",
  "namespaceConstantMemberIds",
  "namespaceConstantValueIds",
  "modules",
  "ignoredImports",
  "moduleImports",
  "namespaceImports",
  "moduleSources",
  "moduleSourceNames",
  "moduleIdentifierCounts",
  "materializedConstants",
  "moduleEntryId",
  "apiResultKind",
  "apiResultBufferSize",
  "apiResultSigned",
  "apiResultLength"
];


const AST_TABLE_FIELDS = [
  "source", "nodeCount", "kinds", "firstChildren", "nextSiblings", "starts",
  "operatorKinds", "numericValues", "nameIds", "literalStarts", "literalLengths",
  "literalValid", "parameterTypes", "parameterInitializers", "returnTypes", "literalBytes", "flags",
  "tails", "owners", "ends", "building", "numericLiteralSafeIntegers",
];

const AST_TABLE_ARRAY_FIELDS = [
  "kinds", "firstChildren", "nextSiblings", "starts", "operatorKinds",
  "numericValues", "nameIds", "literalStarts", "literalLengths", "literalValid",
  "parameterTypes", "parameterInitializers", "returnTypes", "flags", "tails", "owners", "ends",
  "numericLiteralSafeIntegers",
];

/**
 * Context slots whose pointer stores an array with its length header at -16.
 * Keep nullable array fields listed as well; they are populated during codegen.
 */
export const COMPILER_CONTEXT_ARRAY_FIELDS = [
  "internStarts",
  "internLengths",
  "dataOffsets",
  "builtins",
  "namedImports",
  "importOffsets",
  "callArgStarts",
  "callArgCounts",
  "argNumbers",
  "runtimeStringVars",
  "floatVars",
  "booleanVars",
  "bufferSizes",
  "arrayVars",
  "integerArrayVars",
  "bufferSigned",
  "bufferLengths",
  "objectPropStarts",
  "objectPropCounts",
  "objectPropNames",
  "objectPropValues",
  "objectLayouts",
  "objectPropRootNames",
  "objectPropRootLayouts",
  "objectPropValueTypes",
  "objectPropObjectIds",
  "objectInitIndices",
  "blobLengths",
  "blobOffsets",
  "blobTypes",
  "patchOffsets",
  "patchIndexes",
  "patchKinds",
  "identifiers",
  "identifierPaths",
  "imports",
  "vars",
  "globalNameIds",
  "globalOffsets",
  "constantIds",
  "constantValues",
  "funcNames",
  "funcParamStarts",
  "funcParamCounts",
  "funcParamNames",
  "funcLocalCounts",
  "funcStmts",
  "funcSources",
  "funcOwnerSources",
  "funcOffsets",
  "funcReturnLayouts",
  "funcReturnParamIndices",
  "funcReturnArraySizes",
  "funcReturnArrayFlags",
  "funcParamLayoutStates",
  "funcParamLayoutIds",
  "callOperands",
  "callFuncs",
  "loopBreakJumps",
  "loopContinueJumps",
  "exceptionJumps",
  "exceptionFinallyDepths",
  "finallyStack",
  "loopBreakStarts",
  "loopContinueStarts",
  "switchDispatchJumps",
  "switchClauseStarts",
  "switchDispatchStarts",
  "switchClauseStartStarts",
  "switchDefaultNodes",
  "switchDefaultIndexes",
  "switchCurrentClauses",
  "switchNodes",
  "localNames",
  "localNameScopes",
  "returnJumps",
  "localModuleSpecs",
  "localModuleImportTables",
  "localModuleImportSpecs",
  "localImportNames",
  "namespaceImportIds",
  "namespaceImportStarts",
  "namespaceImportCounts",
  "namespaceImportMemberIds",
  "namespaceImportFunctions",
  "namespaceConstantIds",
  "namespaceConstantStarts",
  "namespaceConstantCounts",
  "namespaceConstantMemberIds",
  "namespaceConstantValueIds",
  "modules",
  "ignoredImports",
  "moduleImports",
  "moduleSources",
  "warningMessages",
  "pluginErrors",
  "astNameIds",
  "undefinedVars",
  "nullVars",
  "integerVars",
  "funcParamLayoutStates",
  "exceptionReturnJumps",
  "runtimeExceptionSavedRegisters",
  "moduleSourceNames"
] as const;

function compilerContextFieldIndex(id: number, ctx: CompilerContext): number {
  return internTextIndex(id, COMPILER_CONTEXT_FIELDS, ctx);
}

function astTableFieldIndex(id: number, ctx: CompilerContext): number {
  return internTextIndex(id, AST_TABLE_FIELDS, ctx);
}

function astTableArrayField(id: number, ctx: CompilerContext): boolean {
  return internTextIndex(id, AST_TABLE_ARRAY_FIELDS, ctx) !== -1;
}

function compilerContextArrayField(id: number, ctx: CompilerContext): boolean {
  return internTextIndex(id, COMPILER_CONTEXT_ARRAY_FIELDS, ctx) !== -1;
}

function frameLayoutFieldIndex(id: number, ctx: CompilerContext): number {
  return internTextIndex(id, [
    "localSlots", "spillSlots", "slotCount", "frameSize", "stackAllocationSize",
  ], ctx);
}

function nameLocationFieldIndex(id: number, ctx: CompilerContext): number {
  if (internTextEquals(id, "kind", ctx)) return 0;
  if (internTextEquals(id, "offset", ctx) || internTextEquals(id, "slot", ctx)) return 1;
  if (internTextEquals(id, "register", ctx)) return 2;
  return -1;
}

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

export function tablePropertyAccess(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  // Do this before namespace/Bytes fast paths too: they must not erase ?.
  if ((table.flags[index] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return false;
  const obj = table.firstChildren[index];
  const prop = table.nextSiblings[obj];
  if (table.kinds[obj] === SyntaxKind.Identifier) {
    const namespaceId = astNameId(table, obj, ctx);
    const memberId = astNameId(table, prop, ctx);
    const constantId = namespaceId === -1 || memberId === -1
      ? undefined
      : namespaceConstant(namespaceId, memberId, ctx);
    const constantValue = constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
    if (constantValue !== undefined) {
      if (Number.isSafeInteger(constantValue)) movImm(dest, constantValue, ctx);
      else movFloatImm(dest, constantValue, ctx);
      return true;
    }
    const constantReg = constantId === undefined ? undefined : nameValueRegister(constantId, dest, ctx);
    if (constantReg !== undefined) {
      movReg(dest, constantReg, ctx);
      return true;
    }
  }
  if (table.kinds[obj] === SyntaxKind.Identifier && astTextEquals(table, prop, "length") === true) {
    const buf = getBufferById(astNameId(table, obj, ctx), ctx);
    if (buf !== -1) {
      if (ctx.arrayVars[buf] === 1) {
        const base = nameValueRegister(buf, dest === 8 ? 9 : 8, ctx);
        if (base === undefined) return false;
        loadElem(dest, base, -16, 8, false, ctx);
      } else {
        movImm(dest, bufferLength(buf, ctx), ctx);
      }
      return true;
    }
  }

  const resolvedObject = tableObjectAccess(table, index, ctx, evaluate);
  if (resolvedObject) {
    loadElem(dest, resolvedObject.base, resolvedObject.offset, 8, false, ctx);
    // CompilerContext.finallyScopeCache stores the Map used by block-scope
    // snapshots. Preserve its API kind when a local aliases this field.
    if (table.kinds[obj] === SyntaxKind.Identifier &&
        (astTextEquals(table, obj, "ctx") || astTextEquals(table, obj, "context")) &&
        astTextEquals(table, prop, "finallyScopeCache"))
      setApiResult(ctx, MAP_KIND);
    return true;
  }
  return pluginProperty(dest, table, index, ctx, evaluate);
}



export function expressionPropertyAccess(
  dest: number, pa: ts.PropertyAccessExpression, ctx: CompilerContext,
): boolean {
  // Legacy TypeScript-AST path must reject optional access before fast paths.
  if (pa.questionDotToken) return false;
  if (pa.expression.kind === SyntaxKind.Identifier) {
    const namespaceId = readIntern(identifierText(pa.expression as ts.Identifier), ctx);
    const memberId = readIntern(identifierText(pa.name), ctx);
    const constantId = namespaceId === -1 || memberId === -1
      ? undefined
      : namespaceConstant(namespaceId, memberId, ctx);
    const constantValue = constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
    if (constantValue !== undefined) {
      if (Number.isSafeInteger(constantValue)) movImm(dest, constantValue, ctx);
      else movFloatImm(dest, constantValue, ctx);
      return true;
    }
    const constantReg = constantId === undefined ? undefined : nameValueRegister(constantId, dest, ctx);
    if (constantReg !== undefined) {
      movReg(dest, constantReg, ctx);
      return true;
    }
  }
  const access = objectAccess(pa, ctx);
  if (access) {
    loadElem(dest, access.base, access.offset, 8, false, ctx);
    return true;
  }
  if (pa.expression.kind === SyntaxKind.Identifier) {
    const blob = getBlob(identifierText(pa.expression as ts.Identifier), ctx);
    if (blob !== -1) {
      if (identifierText(pa.name) === "size") { movImm(dest, blobLength(blob, ctx), ctx); return true; }
      if (identifierText(pa.name) === "type") {
        // Accommodated only when a type was given; otherwise a no-op zero.
        const type = blobType(blob, ctx);
        if (type >= 0) dataAddr(dest, type, ctx);
        else movImm(dest, 0, ctx);
        return true;
      }
    }
  }
  if (identifierText(pa.name) === "length") {
    if (pa.expression.kind === SyntaxKind.Identifier) {
      const buf = getBuffer(identifierText(pa.expression as ts.Identifier), ctx);
      if (buf !== -1) {
        if (ctx.arrayVars[buf] === 1) {
          const base = nameValueRegister(buf, dest === 8 ? 9 : 8, ctx);
          if (base === undefined) return false;
          loadElem(dest, base, -16, 8, false, ctx);
        } else {
          movImm(dest, bufferLength(buf, ctx), ctx);
        }
        return true;
      }
    }
    const str = evalString(pa.expression, ctx);
    if (str !== null) { movImm(dest, [...str].length, ctx); return true; }
  }
  return false;
}


const LINKED_SOURCE_FIELD_SIZE = 8;
const LINKED_SOURCE_SPECIFIER_INDEX = 0;
const LINKED_SOURCE_AST_INDEX = 1;
const LINKED_SOURCE_SOURCE_ID_INDEX = 2;
const LINKED_SOURCE_IMPORTER_ID_INDEX = 3;

function linkedSourceFieldIndex(fieldId: number, ctx: CompilerContext): number {
  if (internTextEquals(fieldId, "specifier", ctx)) return LINKED_SOURCE_SPECIFIER_INDEX;
  if (internTextEquals(fieldId, "ast", ctx)) return LINKED_SOURCE_AST_INDEX;
  if (internTextEquals(fieldId, "sourceId", ctx)) return LINKED_SOURCE_SOURCE_ID_INDEX;
  if (internTextEquals(fieldId, "importerId", ctx)) return LINKED_SOURCE_IMPORTER_ID_INDEX;
  return -1;
}

/** A local loaded from a LinkedSource[] parameter uses the canonical record ABI. */
function isLinkedSourceArrayElement(
  table: AstTable, localId: number, ctx: CompilerContext,
): boolean {
  const functionIndex = ctx.activeFunction;
  if (functionIndex < 0 || ctx.funcSources[functionIndex] !== table) return false;

  const parameterStart = ctx.funcParamStarts[functionIndex] ?? 0;
  const parameterCount = ctx.funcParamCounts[functionIndex] ?? 0;
  let sourceArrayId = -1;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    const layoutIndex = parameterStart + parameter;
    if (ctx.funcParamLayoutStates[layoutIndex] !== PARAM_LAYOUT_LINKED_SOURCE_ARRAY) continue;
    sourceArrayId = ctx.funcParamNames[layoutIndex];
    break;
  }
  if (sourceArrayId < 0) return false;

  const declaration = ctx.funcStmts[functionIndex] ?? -1;
  if (declaration < 0) return false;
  let body = table.firstChildren[declaration];
  while (body !== -1 && table.kinds[body] !== SyntaxKind.Block)
    body = table.nextSiblings[body];
  if (body === -1) return false;

  const visit = (node: number): boolean => {
    if (node < 0) return false;
    const kind = table.kinds[node];
    if (node !== body && (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction))
      return false;
    if (kind === SyntaxKind.VariableDeclaration) {
      const name = table.firstChildren[node];
      const initializer = name === -1 ? -1 : table.nextSiblings[name];
      if (name !== -1 && astNameId(table, name, ctx) === localId &&
          initializer !== -1 && table.kinds[initializer] === SyntaxKind.ElementAccessExpression) {
        const array = table.firstChildren[initializer];
        if (array !== -1 && table.kinds[array] === SyntaxKind.Identifier &&
            astNameId(table, array, ctx) === sourceArrayId) return true;
      }
    }
    if (kind === SyntaxKind.ForOfStatement) {
      const initializer = table.firstChildren[node];
      const group = initializer === -1 ? -1 : table.firstChildren[initializer];
      const declaration = group === -1 ? -1 :
        table.kinds[group] === SyntaxKind.VariableDeclarationList ? table.firstChildren[group] : group;
      const name = declaration === -1 ? -1 : table.firstChildren[declaration];
      const iterable = initializer === -1 ? -1 : table.nextSiblings[initializer];
      if (name !== -1 && astNameId(table, name, ctx) === localId &&
          iterable !== -1 && table.kinds[iterable] === SyntaxKind.Identifier &&
          astNameId(table, iterable, ctx) === sourceArrayId) return true;
    }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      if (visit(child)) return true;
    return false;
  };

  return visit(body);
}

/** Whether a current function parameter is explicitly declared as AstTable. */
function isAstTableParameter(table: AstTable, rootId: number, ctx: CompilerContext): boolean {
  const functionIndex = ctx.activeFunction;
  if (functionIndex < 0) return false;
  const parameterStart = ctx.funcParamStarts[functionIndex] ?? 0;
  const parameterCount = ctx.funcParamCounts[functionIndex] ?? 0;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    const index = parameterStart + parameter;
    if (ctx.funcParamNames[index] === rootId &&
        ctx.funcParamLayoutStates[index] === PARAM_LAYOUT_AST_TABLE) return true;
  }

  // Call-site layout propagation and import aliases can leave the cached byte
  // marker unknown. The source declaration is the authoritative type record.
  const declaration = ctx.funcStmts[functionIndex] ?? -1;
  if (declaration < 0) return false;
  let parameter = table.firstChildren[declaration];
  if (parameter >= 0 && table.kinds[parameter] === SyntaxKind.Identifier)
    parameter = table.nextSiblings[parameter];
  while (parameter >= 0 && table.kinds[parameter] !== SyntaxKind.Block) {
    if (table.kinds[parameter] === SyntaxKind.Parameter) {
      const name = table.firstChildren[parameter];
      if (name >= 0 && astNameId(table, name, ctx) === rootId &&
          table.parameterTypes[parameter] === AST_PARAMETER_AST_TABLE) return true;
    } else if (table.kinds[parameter] === SyntaxKind.Identifier &&
        astNameId(table, parameter, ctx) === rootId &&
        table.parameterTypes[parameter] === AST_PARAMETER_AST_TABLE) {
      return true;
    }
    parameter = table.nextSiblings[parameter];
  }
  return false;
}

/** A local initialized from a CompilerContext AstTable[] column retains the canonical record ABI. */
function isAstTableArrayElement(table: AstTable, localId: number, ctx: CompilerContext): boolean {
  const functionIndex = ctx.activeFunction;
  const functionSource = functionIndex < 0 ? undefined : ctx.funcSources[functionIndex] as AstTable | undefined;
  if (functionSource === undefined || functionSource.source.buffer !== table.source.buffer ||
      functionSource.source.length !== table.source.length) return false;

  const declaration = ctx.funcStmts[functionIndex] ?? -1;
  if (declaration < 0) return false;
  let body = table.firstChildren[declaration];
  while (body !== -1 && table.kinds[body] !== SyntaxKind.Block)
    body = table.nextSiblings[body];
  if (body === -1) return false;

  const visit = (node: number): boolean => {
    if (node < 0) return false;
    const kind = table.kinds[node];
    if (node !== body && (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction))
      return false;
    if (kind === SyntaxKind.VariableDeclaration) {
      const name = table.firstChildren[node];
      const initializer = name === -1 ? -1 : table.nextSiblings[name];
      if (name !== -1 && astNameId(table, name, ctx) === localId && initializer !== -1 &&
          table.kinds[initializer] === SyntaxKind.PropertyAccessExpression) {
        const receiver = table.firstChildren[initializer];
        const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
        if (receiver !== -1 && property !== -1 && table.kinds[receiver] === SyntaxKind.Identifier &&
            astTextEquals(table, property, "ast") &&
            isLinkedSourceArrayElement(table, astNameId(table, receiver, ctx), ctx)) return true;
      }
      if (name !== -1 && astNameId(table, name, ctx) === localId && initializer !== -1 &&
          table.kinds[initializer] === SyntaxKind.ElementAccessExpression) {
        const array = table.firstChildren[initializer];
        if (array !== -1 && table.kinds[array] === SyntaxKind.PropertyAccessExpression) {
          const receiver = table.firstChildren[array];
          const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
          if (receiver !== -1 && property !== -1 && table.kinds[receiver] === SyntaxKind.Identifier &&
              (astTextEquals(table, receiver, "ctx") || astTextEquals(table, receiver, "context")) &&
              (astTextEquals(table, property, "localModuleImportTables") ||
               astTextEquals(table, property, "moduleSources") ||
               astTextEquals(table, property, "funcSources") ||
               astTextEquals(table, property, "funcOwnerSources"))) return true;
        }
      }
    }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      if (visit(child)) return true;
    return false;
  };
  return visit(body);
}

function isAstTableValue(table: AstTable, rootId: number, ctx: CompilerContext): boolean {
  return isAstTableParameter(table, rootId, ctx) || isAstTableArrayElement(table, rootId, ctx);
}

function isLinkedImportArrayElement(
  table: AstTable, localId: number, ctx: CompilerContext,
): boolean {
  const functionIndex = ctx.activeFunction;
  const functionSource = functionIndex < 0 ? undefined : ctx.funcSources[functionIndex] as AstTable | undefined;
  if (functionSource === undefined || functionSource.source.buffer !== table.source.buffer ||
      functionSource.source.length !== table.source.length) return false;

  const parameterStart = ctx.funcParamStarts[functionIndex] ?? 0;
  const parameterCount = ctx.funcParamCounts[functionIndex] ?? 0;
  let importsId = -1;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    const layoutIndex = parameterStart + parameter;
    if (ctx.funcParamLayoutStates[layoutIndex] !== PARAM_LAYOUT_LINKED_IMPORT_ARRAY) continue;
    importsId = ctx.funcParamNames[layoutIndex];
    break;
  }
  if (importsId < 0) return false;

  const declaration = ctx.funcStmts[functionIndex] ?? -1;
  if (declaration < 0) return false;
  let body = table.firstChildren[declaration];
  while (body !== -1 && table.kinds[body] !== SyntaxKind.Block)
    body = table.nextSiblings[body];
  if (body < 0) return false;

  const visit = (node: number): boolean => {
    if (node < 0) return false;
    const kind = table.kinds[node];
    if (node !== body && (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction))
      return false;
    if (kind === SyntaxKind.ForOfStatement) {
      const initializer = table.firstChildren[node];
      const group = initializer < 0 ? -1 : table.firstChildren[initializer];
      const declarationNode = group < 0 ? -1 :
        table.kinds[group] === SyntaxKind.VariableDeclarationList ? table.firstChildren[group] : group;
      const name = declarationNode < 0 ? -1 : table.firstChildren[declarationNode];
      let iterable = initializer < 0 ? -1 : table.nextSiblings[initializer];
      if (iterable >= 0 && table.kinds[iterable] === SyntaxKind.BinaryExpression &&
          table.operatorKinds[iterable] === SyntaxKind.QuestionQuestionToken)
        iterable = table.firstChildren[iterable];
      if (name >= 0 && astNameId(table, name, ctx) === localId &&
          iterable >= 0 && table.kinds[iterable] === SyntaxKind.Identifier &&
          astNameId(table, iterable, ctx) === importsId) return true;
    }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      if (visit(child)) return true;
    return false;
  };
  return visit(body);
}

function linkedImportFieldIndex(field: number, ctx: CompilerContext): number {
  if (internTextEquals(field, "importerId", ctx)) return 0;
  if (internTextEquals(field, "specifier", ctx)) return 1;
  if (internTextEquals(field, "sourceId", ctx)) return 2;
  return -1;
}

/** Resolve an identifier-rooted table property chain to its runtime slot. */
export function tableObjectAccess(
  table: AstTable, index: number, ctx: CompilerContext,
  evaluate?: TableEvaluator,
): { base: number; offset: number; slot: number } | undefined {
  const properties: number[] = [];
  let root = index;
  while (table.kinds[root] === SyntaxKind.ParenthesizedExpression ||
         table.kinds[root] === SyntaxKind.AsExpression ||
         table.kinds[root] === SyntaxKind.NonNullExpression ||
         table.kinds[root] === SyntaxKind.SatisfiesExpression) {
    root = table.firstChildren[root];
    if (root === -1) return undefined;
  }
  while (table.kinds[root] === SyntaxKind.PropertyAccessExpression) {
    // Optional chaining needs a nullish branch; a plain slot load would
    // dereference null/undefined and change the source program's semantics.
    if ((table.flags[root] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
    const receiver = table.firstChildren[root];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1) return undefined;
    properties.unshift(astNameId(table, property, ctx));
    root = receiver;
    while (table.kinds[root] === SyntaxKind.ParenthesizedExpression ||
           table.kinds[root] === SyntaxKind.AsExpression ||
           table.kinds[root] === SyntaxKind.NonNullExpression ||
           table.kinds[root] === SyntaxKind.SatisfiesExpression) {
      root = table.firstChildren[root];
      if (root === -1) return undefined;
    }
  }
  if (properties.length === 0) return undefined;
  // The selfhost ELF writer receives the canonical compiler context as `ctx`.
  // These fields are represented by pointers to runtime arrays/Bytes buffers;
  // their length header lives 16 bytes before the first element.
  if (table.kinds[root] === SyntaxKind.Identifier && astTextEquals(table, root, "ctx") === true &&
      ctx.activeFunction >= 0) {
    const rootId = astNameId(table, root, ctx);
    const parameterStart = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
    const parameterCount = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
    let isContextParameter = false;
    for (let parameter = 0; parameter < parameterCount; parameter++) {
      if (ctx.funcParamNames[parameterStart + parameter] === rootId) {
        isContextParameter = true;
        break;
      }
    }
    if (isContextParameter && properties.length === 2) {
      const fieldId = properties[0];
      const memberId = properties[1];
      const fieldIndex = compilerContextFieldIndex(fieldId, ctx);
      if (fieldIndex >= 0) {
        const base = nameValueRegister(rootId, 8, ctx);
        if (base === undefined) return undefined;
        const pointer = base === 10 ? 11 : 10;
        const isLength = internTextEquals(memberId, "length", ctx);
        if (isLength && compilerContextArrayField(fieldId, ctx)) {
          loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
          return { base: pointer, offset: -16, slot: -1 };
        }
        if (internTextEquals(fieldId, "functionFrame", ctx)) {
          const frameField = frameLayoutFieldIndex(memberId, ctx);
          if (frameField >= 0) {
            loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
            return { base: pointer, offset: frameField * 8, slot: -1 };
          }
        }
        if (internTextEquals(fieldId, "instructs", ctx) ||
            internTextEquals(fieldId, "internPool", ctx)) {
          if (internTextEquals(memberId, "buffer", ctx))
            return { base, offset: fieldIndex * 8, slot: -1 };
          if (isLength) {
            loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
            return { base: pointer, offset: -16, slot: -1 };
          }
        }
        if ((internTextEquals(fieldId, "patchOffsets", ctx) ||
             internTextEquals(fieldId, "patchIndexes", ctx)) && isLength) {
          loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
          return { base: pointer, offset: -16, slot: -1 };
        }
      }
    }
  }
  let layout = -1;
  let base: number | undefined;
  if (table.kinds[root] === SyntaxKind.Identifier && astTextEquals(table, root, "location") === true &&
      properties.length === 1 && ctx.activeFunction >= 0) {
    const rootId = astNameId(table, root, ctx);
    const parameterStart = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
    const parameterCount = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
    let isLocationParameter = false;
    for (let parameter = 0; parameter < parameterCount; parameter++) {
      if (ctx.funcParamNames[parameterStart + parameter] === rootId) {
        isLocationParameter = true;
        break;
      }
    }
    const fieldIndex = nameLocationFieldIndex(properties[0], ctx);
    if (isLocationParameter && fieldIndex >= 0) {
      const locationBase = nameValueRegister(rootId, 8, ctx);
      if (locationBase === undefined) return undefined;
      return { base: locationBase, offset: fieldIndex * 8, slot: -1 };
    }
  }
  if (table.kinds[root] === SyntaxKind.Identifier && astTextEquals(table, root, "frame") === true &&
      properties.length === 1 && ctx.activeFunction >= 0) {
    const rootId = astNameId(table, root, ctx);
    const parameterStart = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
    const parameterCount = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
    let isFrameParameter = false;
    for (let parameter = 0; parameter < parameterCount; parameter++) {
      if (ctx.funcParamNames[parameterStart + parameter] === rootId) {
        isFrameParameter = true;
        break;
      }
    }
    const fieldIndex = frameLayoutFieldIndex(properties[0], ctx);
    if (isFrameParameter && fieldIndex >= 0) {
      const frameBase = nameValueRegister(rootId, 8, ctx);
      if (frameBase === undefined) return undefined;
      return { base: frameBase, offset: fieldIndex * 8, slot: -1 };
    }
  }
  if (table.kinds[root] === SyntaxKind.Identifier && properties.length === 1) {
    const rootId = astNameId(table, root, ctx);
    if (rootId >= 0 && isLinkedSourceArrayElement(table, rootId, ctx)) {
      const fieldIndex = linkedSourceFieldIndex(properties[0], ctx);
      if (fieldIndex >= 0) {
        const recordBase = nameValueRegister(rootId, 8, ctx);
        if (recordBase === undefined) return undefined;
        return {
          base: recordBase,
          offset: fieldIndex * LINKED_SOURCE_FIELD_SIZE,
          slot: -1,
        };
      }
    }
    if (rootId >= 0 && isLinkedImportArrayElement(table, rootId, ctx)) {
      const fieldIndex = linkedImportFieldIndex(properties[0], ctx);
      if (fieldIndex >= 0) {
        const recordBase = nameValueRegister(rootId, 8, ctx);
        if (recordBase === undefined) return undefined;
        return { base: recordBase, offset: fieldIndex * 8, slot: -1 };
      }
    }
  }
  if (table.kinds[root] === SyntaxKind.Identifier) {
    const rootId = astNameId(table, root, ctx);
    layout = rootId < 0 ? -1 : (ctx.objectLayouts[rootId] ?? -1);
    if (rootId >= 0 && ctx.activeFunction >= 0) {
      const start = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
      const count = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
      for (let parameter = 0; parameter < count; parameter++) {
        if (ctx.funcParamNames[start + parameter] !== rootId) continue;
        const layoutIndex = start + parameter;
        if (ctx.funcParamLayoutStates[layoutIndex] === 1)
          layout = ctx.funcParamLayoutIds[layoutIndex];
        break;
      }
    }
    // CompilerContext is a fixed-layout object returned by createContext().
    // Imported helper modules may not carry that module's inferred layout,
    // so resolve its direct fields against the canonical property order.
    if (rootId >= 0 && layout === -1 &&
        (astTextEquals(table, root, "ctx") === true || astTextEquals(table, root, "context") === true) &&
        ctx.activeFunction >= 0) {
      const start = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
      const count = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
      let isContextParameter = false;
      for (let parameter = 0; parameter < count; parameter++) {
        if (ctx.funcParamNames[start + parameter] === rootId) {
          isContextParameter = true;
          break;
        }
      }
      if (isContextParameter && properties.length === 1) {
        const fieldIndex = compilerContextFieldIndex(properties[0], ctx);
        if (fieldIndex >= 0) return {
          base: nameValueRegister(rootId, 8, ctx)!,
          offset: fieldIndex * 8,
          slot: -1,
        };
      }
      // CompilerContext.internPool and .instructs are Bytes instances:
      // their first two fields are the backing buffer and logical byte length.
      // Imported self-host helpers may not have a propagated nested object layout.
      if (isContextParameter && properties.length === 2 &&
          (internTextEquals(properties[0], "internPool", ctx) ||
           internTextEquals(properties[0], "instructs", ctx)) &&
          internTextEquals(properties[1], "length", ctx)) {
        const contextBase = nameValueRegister(rootId, 8, ctx);
        if (contextBase === undefined) return undefined;
        loadElem(9, contextBase, compilerContextFieldIndex(properties[0], ctx) * 8, 8, false, ctx);
        return { base: 9, offset: 8, slot: -1 };
      }
    }
    // AstTable is a fixed-layout compiler runtime record. Its parameters are
    // passed between parser/codegen helpers across module boundaries, where
    // ordinary call-site object-layout inference may not have propagated yet.
    if (rootId >= 0 &&
        (isAstTableValue(table, rootId, ctx) ||
         (layout < 0 &&
          (astTextEquals(table, root, "table") === true || astTextEquals(table, root, "ast") === true ||
           astTextEquals(table, root, "source") === true || astTextEquals(table, root, "entry") === true)))) {
      const fieldId = properties[0];
      const fieldIndex = astTableFieldIndex(fieldId, ctx);
      if (fieldIndex >= 0) {
        // A parameter may carry a partial inferred object layout from one
        // call site. AstTable is a canonical runtime record, so a missing
        // field in that partial layout must fall back to its fixed field slot.
        const tableBase = nameValueRegister(rootId, 8, ctx);
        if (tableBase === undefined) return undefined;
        // AstTable has one canonical record layout. A partial inferred object
        // shape may contain the same field at a different slot, so never use
        // that shape's offset for a registered AstTable field.
        if (properties.length === 1)
          return { base: tableBase, offset: fieldIndex * 8, slot: -1 };

        if (properties.length === 2 && internTextEquals(properties[1], "length", ctx)) {
          // AstTable's typed columns are SoA runtime arrays: their pointer is
          // stored in the record and their logical length is at pointer - 16.
          // source and literalBytes are Bytes records, whose length is +8.
          if (internTextEquals(fieldId, "source", ctx) ||
              internTextEquals(fieldId, "literalBytes", ctx)) {
            loadElem(9, tableBase, fieldIndex * 8, 8, false, ctx);
            return { base: 9, offset: 8, slot: -1 };
          }
          if (astTableArrayField(fieldId, ctx)) {
            loadElem(9, tableBase, fieldIndex * 8, 8, false, ctx);
            return { base: 9, offset: -16, slot: -1 };
          }
        }
      }
    }
    // Imported helpers can be compiled before their caller's parameter
    // layout has propagated. If the requested field identifies exactly one
    // registered object shape, use that shape as a structural fallback.
    if (rootId >= 0 && layout === -1) {
      const firstProperty = properties[0];
      let candidate = -1;
      for (let possible = 0; possible < ctx.objectPropStarts.length; possible++) {
        if (objectPropertySlotById(possible, firstProperty, ctx) < 0) continue;
        if (candidate !== -1) { candidate = -2; break; }
        candidate = possible;
      }
      if (candidate >= 0) layout = candidate;
    }
    base = rootId < 0 ? undefined : nameValueRegister(rootId, 8, ctx);
  } else if (table.kinds[root] === SyntaxKind.CallExpression && evaluate) {
    layout = objectReturnLayout(table, root, ctx);
    if (layout >= 0) {
      base = 10;
      if (!sourceUserCall(base, table, root, ctx, evaluate)) return undefined;
    }
  }
  if (base === undefined) return undefined;
  if (layout < 0) {
    // CompilerContext's canonical createContext() object keeps argNumbers at
    // slot 13 (after argVals). Imported functions may not have the defining
    // module's object layout in their local compile table.
    const rootId = table.kinds[root] === SyntaxKind.Identifier
      ? astNameId(table, root, ctx) : -1;
    let isContextParameter = false;
    if (rootId >= 0 && astTextEquals(table, root, "ctx") === true && ctx.activeFunction >= 0) {
      const start = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
      const count = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
      for (let parameter = 0; parameter < count; parameter++)
        if (ctx.funcParamNames[start + parameter] === rootId) {
          isContextParameter = true;
          break;
        }
    }
    if (isContextParameter && properties.length === 1 &&
        internTextEquals(properties[0], "argNumbers", ctx))
      return { base, offset: 13 * 8, slot: -1 };
    return undefined;
  }
  for (let i = 0; i < properties.length; i++) {
    const slot = objectPropertySlotById(layout, properties[i], ctx);
    if (slot < 0) return undefined;
    const offset = (slot - ctx.objectPropStarts[layout]) * 8;
    if (i === properties.length - 1) return { base, offset, slot };
    const childLayout = ctx.objectPropObjectIds[slot];
    if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT || childLayout === undefined || childLayout < 0)
      return undefined;
    const nextBase = base === 10 ? 11 : 10;
    loadElem(nextBase, base, offset, 8, false, ctx);
    base = nextBase;
    layout = childLayout;
  }
  return undefined;
}
