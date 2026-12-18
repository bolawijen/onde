import { AST_FLAG_OPTIONAL_ACCESS, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";

const CONTEXT_BYTE_SEQUENCE_FIELDS = ["instructs", "internPool", "argKinds", "argVals", "stringVals"];
const CONTEXT_WORD_SEQUENCE_FIELDS = [
  "internStarts", "internLengths", "dataOffsets", "builtins", "namedImports",
  "importOffsets", "callArgStarts", "callArgCounts", "argNumbers", "runtimeStringVars",
  "floatVars", "booleanVars", "bufferSizes", "arrayVars", "integerArrayVars", "bufferSigned", "bufferLengths",
  "objectPropStarts", "objectPropCounts", "objectPropNames", "objectPropValues",
  "objectLayouts", "objectPropRootNames", "objectPropRootLayouts", "objectPropValueTypes",
  "objectPropObjectIds", "objectInitIndices", "blobLengths", "blobOffsets", "blobTypes",
  "patchOffsets", "patchIndexes", "patchKinds", "identifiers", "identifierPaths", "imports",
  "vars", "globalNameIds", "globalOffsets", "constantIds", "constantValues", "funcNames",
  "funcParamStarts", "funcParamCounts", "funcParamNames", "funcLocalCounts", "funcStmts",
  "funcSources", "funcOwnerSources", "funcOffsets", "funcReturnLayouts",
  "funcReturnParamIndices", "funcReturnArraySizes", "funcReturnArrayFlags", "funcParamLayoutIds", "callOperands", "callFuncs",
  "loopBreakJumps", "loopContinueJumps", "exceptionJumps", "finallyStack", "loopBreakStarts", "loopContinueStarts",
  "switchDispatchJumps", "switchClauseStarts", "switchDispatchStarts",
  "switchClauseStartStarts", "switchDefaultNodes", "switchDefaultIndexes",
  "switchCurrentClauses", "switchNodes", "localNames", "localNameScopes", "returnJumps",
  "localModuleSpecs", "localModuleImportTables", "localModuleImportSpecs", "localImportNames",
  "namespaceImportIds", "namespaceImportStarts", "namespaceImportCounts",
  "namespaceImportMemberIds", "namespaceImportFunctions", "namespaceConstantIds",
  "namespaceConstantStarts", "namespaceConstantCounts", "namespaceConstantMemberIds",
  "namespaceConstantValueIds", "modules", "ignoredImports", "moduleImports", "moduleSources",
  "warningMessages", "pluginErrors",
];

const PLUGIN_MODULE_COLUMN_COUNT = 6;
const CONTEXT_SEQUENCE_BYTE_SIZE = 1;
const CONTEXT_SEQUENCE_WORD_SIZE = 8;

export function contextSequenceElementSize(
  table: AstTable, receiver: number, ctx: CompilerContext,
): number | undefined {
  if (receiver < 0 || ctx.activeFunction < 0 ||
      ctx.funcSources[ctx.activeFunction] !== table) return undefined;

  const parameterStart = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
  const parameterCount = ctx.funcParamCounts[ctx.activeFunction] ?? 0;

  // exceptionJumps is a nested context sequence: indexing the outer
  // CompilerContext field returns an inner number[] whose elements are
  // eight-byte jump offsets. Keep this source shape explicit so Array.push
  // lowering can recognize ctx.exceptionJumps[index] without alias metadata.
  if (table.kinds[receiver] === SyntaxKind.ElementAccessExpression &&
      (table.flags[receiver] & AST_FLAG_OPTIONAL_ACCESS) === 0) {
    const sequence = table.firstChildren[receiver];
    const argument = sequence < 0 ? -1 : table.nextSiblings[sequence];
    if (sequence >= 0 && argument >= 0 &&
        table.kinds[sequence] === SyntaxKind.PropertyAccessExpression &&
        (table.flags[sequence] & AST_FLAG_OPTIONAL_ACCESS) === 0) {
      const context = table.firstChildren[sequence];
      const field = context < 0 ? -1 : table.nextSiblings[context];
      if (context >= 0 && field >= 0 &&
          table.kinds[context] === SyntaxKind.Identifier &&
          table.kinds[field] === SyntaxKind.Identifier &&
          (astTextEquals(table, context, "ctx") || astTextEquals(table, context, "context")) &&
          astTextEquals(table, field, "exceptionJumps")) {
        const contextId = astNameId(table, context, ctx);
        for (let parameter = 0; parameter < parameterCount; parameter++)
          if (ctx.funcParamNames[parameterStart + parameter] === contextId)
            return CONTEXT_SEQUENCE_WORD_SIZE;
      }
    }
  }

  // PluginModuleTable is a six-column SoA tuple. Every column stores an
  // eight-byte value (string pointer, number, or function pointer).
  if (table.kinds[receiver] === SyntaxKind.ElementAccessExpression &&
      (table.flags[receiver] & AST_FLAG_OPTIONAL_ACCESS) === 0) {
    const modules = table.firstChildren[receiver];
    const column = modules === -1 ? -1 : table.nextSiblings[modules];
    if (modules !== -1 && column !== -1 &&
        table.kinds[modules] === SyntaxKind.PropertyAccessExpression &&
        (table.flags[modules] & AST_FLAG_OPTIONAL_ACCESS) === 0 &&
        table.kinds[column] === SyntaxKind.NumericLiteral) {
      const context = table.firstChildren[modules];
      const field = context === -1 ? -1 : table.nextSiblings[context];
      if (context !== -1 && field !== -1 &&
          table.kinds[context] === SyntaxKind.Identifier &&
          table.kinds[field] === SyntaxKind.Identifier &&
          (astTextEquals(table, context, "ctx") || astTextEquals(table, context, "context")) &&
          astTextEquals(table, field, "modules")) {
        const contextId = astNameId(table, context, ctx);
        let isContextParameter = false;
        for (let parameter = 0; parameter < parameterCount; parameter++) {
          if (ctx.funcParamNames[parameterStart + parameter] === contextId) {
            isContextParameter = true;
            break;
          }
        }
        const columnIndex = numericLiteralValue(table, column);
        if (isContextParameter && columnIndex >= 0 && columnIndex < PLUGIN_MODULE_COLUMN_COUNT)
          return CONTEXT_SEQUENCE_WORD_SIZE;
      }
    }
    return undefined;
  }

  if (table.kinds[receiver] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[receiver] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const context = table.firstChildren[receiver];
  const field = context === -1 ? -1 : table.nextSiblings[context];
  if (context === -1 || field === -1 || table.kinds[context] !== SyntaxKind.Identifier ||
      table.kinds[field] !== SyntaxKind.Identifier ||
      (!astTextEquals(table, context, "ctx") && !astTextEquals(table, context, "context")) ||
      ctx.activeFunction < 0) return undefined;

  const contextId = astNameId(table, context, ctx);
  let isContextParameter = false;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    if (ctx.funcParamNames[parameterStart + parameter] === contextId) {
      isContextParameter = true;
      break;
    }
  }
  if (!isContextParameter) return undefined;

  for (let __byteFieldIndex = 0; __byteFieldIndex < CONTEXT_BYTE_SEQUENCE_FIELDS.length; __byteFieldIndex++) {
    const name = CONTEXT_BYTE_SEQUENCE_FIELDS[__byteFieldIndex];
    if (astTextEquals(table, field, name)) return CONTEXT_SEQUENCE_BYTE_SIZE;
  }
  for (let __wordFieldIndex = 0; __wordFieldIndex < CONTEXT_WORD_SEQUENCE_FIELDS.length; __wordFieldIndex++) {
    const name = CONTEXT_WORD_SEQUENCE_FIELDS[__wordFieldIndex];
    if (astTextEquals(table, field, name)) return CONTEXT_SEQUENCE_WORD_SIZE;
  }
  return undefined;
}
