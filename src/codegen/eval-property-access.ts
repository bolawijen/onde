import type * as ts from "typescript";
import { AST_FLAG_OPTIONAL_ACCESS, type AstTable } from "../parser/ast";
import { identifierText } from "../parser/identifier";
import { SyntaxKind } from "../parser/syntax";
import { readIntern, readInternText, readNumericConstant } from "../name";
import { namespaceConstant } from "./context";
import type { CompilerContext } from "./context";
import { astText, astNameId, astTextEquals } from "./ast-text";
import { loadElem, movImm, movFloatImm, movReg } from "./control-flow";
import { dataAddr } from "./tables";
import { objectAccess } from "./object";
import { getBlob, getBuffer, blobLength, blobType, bufferLength, evalString, objectPropertySlotById, PROP_OBJECT } from "./tables";
import { nameValueRegister } from "./eval-storage";
import { objectReturnLayout } from "./eval-object-layout";
import { sourceUserCall } from "./calls";
import { mapTableSize, mapExpressionSize } from "../api/Map";
import { setTableSize, setExpressionSize } from "../api/Set";

const COMPILER_CONTEXT_FIELDS = ["instructLength","instructs","internPool","internStarts","internLengths","dataOffsets","builtins","namedImports","importOffsets","callArgStarts","callArgCounts","argKinds","argVals","argNumbers","stringVals","runtimeStringVars","floatVars","booleanVars","integerVars","bufferSizes","arrayVars","bufferSigned","bufferLengths","objectPropStarts","objectPropCounts","objectPropNames","objectPropValues","objectLayouts","objectPropRootNames","objectPropRootLayouts","objectPropValueTypes","objectPropObjectIds","objectDepth","objectInitIndices","blobLengths","blobOffsets","blobTypes","patchIndexes","patchOffsets","patchKinds","identifiers","vars","globalNameIds","globalOffsets","constantIds","constantValues","imports","funcNames","funcParamStarts","funcParamCounts","funcParamNames","funcLocalCounts","funcStmts","funcSources","funcOwnerSources","funcOffsets","funcReturnLayouts","funcReturnParamIndices","funcParamLayouts","activeFunction","callOperands","callFuncs","loopBreakJumps","loopContinueJumps","loopBreakStarts","loopContinueStarts","switchDispatchJumps","switchClauseStarts","switchDispatchStarts","switchClauseStartStarts","switchDefaultNodes","switchDefaultIndexes","switchCurrentClauses","switchNodes","localNames","functionFrame","localNameScopes","returnJumps","flags","warnings","pluginErrors","deferPluginErrors","localModuleSpecs","localModuleImportTables","localModuleImportSpecs","localImportNames","namespaceImportIds","namespaceImportStarts","namespaceImportCounts","namespaceImportMemberIds","namespaceImportFunctions","namespaceConstantIds","namespaceConstantStarts","namespaceConstantCounts","namespaceConstantMemberIds","namespaceConstantValueIds","modules","ignoredImports","moduleImports","namespaceImports","moduleSources","moduleIdentifierCounts","materializedConstants"];


const AST_TABLE_FIELDS = [
  "source", "nodeCount", "kinds", "firstChildren", "nextSiblings",
  "starts", "operatorKinds", "flags", "tails", "owners", "ends", "building",
];

function compilerContextFieldIndex(name: string): number {
  for (let index = 0; index < COMPILER_CONTEXT_FIELDS.length; index++)
    if (COMPILER_CONTEXT_FIELDS[index] === name) return index;
  return -1;
}

function astTableFieldIndex(name: string): number {
  for (let index = 0; index < AST_TABLE_FIELDS.length; index++)
    if (AST_TABLE_FIELDS[index] === name) return index;
  return -1;
}

function compilerContextArrayField(name: string): boolean {
  switch (name) {
    case "internStarts": case "internLengths": case "dataOffsets":
    case "builtins": case "namedImports": case "importOffsets":
    case "callArgStarts": case "callArgCounts": case "argNumbers":
    case "runtimeStringVars": case "floatVars": case "booleanVars":
    case "bufferSizes": case "arrayVars": case "bufferSigned": case "bufferLengths":
    case "objectPropStarts": case "objectPropCounts": case "objectPropNames":
    case "objectPropValues": case "objectLayouts": case "objectPropRootNames":
    case "objectPropRootLayouts": case "objectPropValueTypes": case "objectPropObjectIds":
    case "objectInitIndices": case "blobLengths": case "blobOffsets": case "blobTypes":
    case "patchOffsets": case "patchIndexes": case "patchKinds":
    case "identifiers": case "identifierPaths": case "imports": case "vars":
    case "globalNameIds": case "globalOffsets": case "constantIds": case "constantValues":
    case "funcNames": case "funcParamStarts": case "funcParamCounts": case "funcParamNames":
    case "funcLocalCounts": case "funcStmts": case "funcSources": case "funcOwnerSources":
    case "funcOffsets": case "funcReturnLayouts": case "funcReturnParamIndices":
    case "funcParamLayoutIds": case "callOperands": case "callFuncs":
    case "loopBreakJumps": case "loopContinueJumps": case "loopBreakStarts":
    case "loopContinueStarts": case "switchDispatchJumps": case "switchClauseStarts":
    case "switchDispatchStarts": case "switchClauseStartStarts": case "switchDefaultNodes":
    case "switchDefaultIndexes": case "switchCurrentClauses": case "switchNodes":
    case "localNames": case "localNameScopes": case "returnJumps":
    case "localModuleSpecs": case "localModuleImportTables": case "localModuleImportSpecs":
    case "localImportNames": case "namespaceImportIds": case "namespaceImportStarts":
    case "namespaceImportCounts": case "namespaceImportMemberIds": case "namespaceImportFunctions":
    case "namespaceConstantIds": case "namespaceConstantStarts": case "namespaceConstantCounts":
    case "namespaceConstantMemberIds": case "namespaceConstantValueIds": case "modules":
    case "ignoredImports": case "moduleImports": case "moduleSources":
      return true;
    default:
      return false;
  }
}

function frameLayoutFieldIndex(name: string): number {
  switch (name) {
    case "localSlots": return 0;
    case "spillSlots": return 1;
    case "slotCount": return 2;
    case "frameSize": return 3;
    case "stackAllocationSize": return 4;
    default: return -1;
  }
}

function nameLocationFieldIndex(name: string): number {
  switch (name) {
    case "kind": return 0;
    case "offset": case "slot": return 1;
    case "register": return 2;
    default: return -1;
  }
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
    const buf = getBuffer(astText(table, obj), ctx);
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
    return true;
  }
  if (astTextEquals(table, prop, "size") === true)
    return mapTableSize(dest, table, obj, ctx, evaluate) || setTableSize(dest, table, obj, ctx, evaluate);

  return false;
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
  if (identifierText(pa.name) === "size")
    return mapExpressionSize(dest, pa.expression, ctx) || setExpressionSize(dest, pa.expression, ctx);
  return false;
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
      const field = readInternText(properties[0], ctx);
      const member = readInternText(properties[1], ctx);
      const fieldIndex = compilerContextFieldIndex(field ?? "");
      if (fieldIndex >= 0) {
        const base = nameValueRegister(rootId, 8, ctx);
        if (base === undefined) return undefined;
        const pointer = base === 10 ? 11 : 10;
        if (member === "length" && compilerContextArrayField(field ?? "")) {
          loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
          return { base: pointer, offset: -16, slot: -1 };
        }
        if (field === "functionFrame") {
          const frameField = frameLayoutFieldIndex(member ?? "");
          if (frameField >= 0) {
            loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
            return { base: pointer, offset: frameField * 8, slot: -1 };
          }
        }
        if (field === "instructs" || field === "internPool") {
          if (member === "buffer") return { base, offset: fieldIndex * 8, slot: -1 };
          if (member === "length") {
            loadElem(pointer, base, fieldIndex * 8, 8, false, ctx);
            return { base: pointer, offset: -16, slot: -1 };
          }
        }
        if ((field === "patchOffsets" || field === "patchIndexes") && member === "length") {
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
    const field = readInternText(properties[0], ctx);
    const fieldIndex = nameLocationFieldIndex(field ?? "");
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
    const field = readInternText(properties[0], ctx);
    const fieldIndex = frameLayoutFieldIndex(field ?? "");
    if (isFrameParameter && fieldIndex >= 0) {
      const frameBase = nameValueRegister(rootId, 8, ctx);
      if (frameBase === undefined) return undefined;
      return { base: frameBase, offset: fieldIndex * 8, slot: -1 };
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
        const field = readInternText(properties[0], ctx);
        const fieldIndex = COMPILER_CONTEXT_FIELDS.indexOf(field ?? "");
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
          (readInternText(properties[0], ctx) === "internPool" ||
           readInternText(properties[0], ctx) === "instructs") &&
          readInternText(properties[1], ctx) === "length") {
        const contextBase = nameValueRegister(rootId, 8, ctx);
        if (contextBase === undefined) return undefined;
        loadElem(9, contextBase, compilerContextFieldIndex(
          readInternText(properties[0], ctx) ?? ""
        ) * 8, 8, false, ctx);
        return { base: 9, offset: 8, slot: -1 };
      }
    }
    // AstTable is a fixed-layout compiler runtime record. Its parameters are
    // passed between parser/codegen helpers across module boundaries, where
    // ordinary call-site object-layout inference may not have propagated yet.
    if (rootId >= 0 && layout === -1 && properties.length === 1 &&
        (astTextEquals(table, root, "table") === true || astTextEquals(table, root, "ast") === true ||
         astTextEquals(table, root, "source") === true || astTextEquals(table, root, "entry") === true)) {
      const field = readInternText(properties[0], ctx);
      const fieldIndex = astTableFieldIndex(field ?? "");
      if (fieldIndex >= 0) {
        const tableBase = nameValueRegister(rootId, 8, ctx);
        if (tableBase === undefined) return undefined;
        return { base: tableBase, offset: fieldIndex * 8, slot: -1 };
      }
      // The source column is a Bytes object. Its fixed layout is
      // { buffer, length }, matching the compiler's other Bytes fast paths.
      if (properties.length === 2 &&
          readInternText(properties[0], ctx) === "source" &&
          readInternText(properties[1], ctx) === "length") {
        const tableBase = nameValueRegister(rootId, 8, ctx);
        if (tableBase === undefined) return undefined;
        loadElem(9, tableBase, AST_TABLE_FIELDS.indexOf("source") * 8, 8, false, ctx);
        return { base: 9, offset: 8, slot: -1 };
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
        properties[0] === readIntern("argNumbers", ctx))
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
