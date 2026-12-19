import { AST_FLAG_OPTIONAL_ACCESS, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import { astNameId, astTextEquals } from "./ast-text";

const CONTEXT_BYTE_SEQUENCE_FIELDS = ["instructs", "internPool", "argKinds", "argVals", "stringVals", "funcParamLayoutStates"];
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
  if (receiver < 0 || ctx.activeFunction < 0) return undefined;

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
          astTextEquals(table, field, "exceptionJumps"))
        return CONTEXT_SEQUENCE_WORD_SIZE;
    }

    const modules = table.firstChildren[receiver];
    const column = modules < 0 ? -1 : table.nextSiblings[modules];
    if (modules >= 0 && column >= 0 &&
        table.kinds[modules] === SyntaxKind.PropertyAccessExpression &&
        (table.flags[modules] & AST_FLAG_OPTIONAL_ACCESS) === 0 &&
        table.kinds[column] === SyntaxKind.NumericLiteral) {
      const context = table.firstChildren[modules];
      const field = context < 0 ? -1 : table.nextSiblings[context];
      if (context >= 0 && field >= 0 &&
          table.kinds[context] === SyntaxKind.Identifier &&
          table.kinds[field] === SyntaxKind.Identifier &&
          (astTextEquals(table, context, "ctx") || astTextEquals(table, context, "context")) &&
          astTextEquals(table, field, "modules")) {
        const columnIndex = numericLiteralValue(table, column);
        if (columnIndex >= 0 && columnIndex < PLUGIN_MODULE_COLUMN_COUNT)
          return CONTEXT_SEQUENCE_WORD_SIZE;
      }
    }
    return undefined;
  }

  if (table.kinds[receiver] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[receiver] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const context = table.firstChildren[receiver];
  const field = context < 0 ? -1 : table.nextSiblings[context];
  if (context < 0 || field < 0 ||
      table.kinds[context] !== SyntaxKind.Identifier ||
      table.kinds[field] !== SyntaxKind.Identifier ||
      (!astTextEquals(table, context, "ctx") && !astTextEquals(table, context, "context")))
    return undefined;

  for (let index = 0; index < CONTEXT_BYTE_SEQUENCE_FIELDS.length; index++)
    if (astTextEquals(table, field, CONTEXT_BYTE_SEQUENCE_FIELDS[index]))
      return CONTEXT_SEQUENCE_BYTE_SIZE;
  for (let index = 0; index < CONTEXT_WORD_SEQUENCE_FIELDS.length; index++)
    if (astTextEquals(table, field, CONTEXT_WORD_SEQUENCE_FIELDS[index]))
      return CONTEXT_SEQUENCE_WORD_SIZE;
  return undefined;
}
