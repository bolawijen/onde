import type * as ts from "typescript";
import { SyntaxKind as TypeScriptSyntaxKind } from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { AST_PARAMETER_ARRAY, AST_PARAMETER_BOOLEAN, AST_PARAMETER_BYTES, AST_PARAMETER_LINKED_SOURCE_ARRAY, AST_PARAMETER_NUMBER, AST_PARAMETER_STRING, AST_PARAMETER_STRING_ARRAY, AST_PARAMETER_UNDEFINED } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { identifierTextForId, nodeLength } from "../parser/ast";
import { identifierText } from "../parser/identifier";
import { PARAM_LAYOUT_LINKED_SOURCE_ARRAY } from "./context";
import type { CompilerContext } from "./context";
import { readIntern, readUtf8, writeIntern, pushLocalNameScope, writeNameLocation } from "../name";
import { writeU32 } from "./args";
import { storeNameLocation, compileFunctionFramePrologue, compileFunctionFrameEpilogue } from "./local-storage";
import { createFunctionFrameLayout } from "./frame-layout";
import { jmp, ret, patchJump, load, movImm } from "./control-flow";
import { addWarning, recordWarning, warnUnsupported } from "../diagnostic";
import { registerObjectLiteral } from "./object-literal";
import { astInternId } from "./ast-text";

// ─── functions ───────────────────────────────────────────────────────────
// User-defined functions are emitted as their own code blobs after the main
// body; every call is a near `call rel32` patched once all blobs have a
// position. Each function owns an rbp-relative frame for parameters and locals;
 // callee-saved registers are preserved by the canonical frame prologue/epilogue.
//
// All function/call state lives in CompilerContext as flat parallel arrays
// indexed by function id, so there is one home for the record and no module
// level mutable globals.
export const ARG_REG_COUNT = 6;
export const MAX_FUNCTION_PARAM_COUNT = 64;

export function stackArgumentAreaSize(argumentCount: number): number {
  const stackArgumentCount = argumentCount > ARG_REG_COUNT
    ? argumentCount - ARG_REG_COUNT
    : 0;
  return (stackArgumentCount + (stackArgumentCount % 2)) * 8;
}

function appendUnknownParameterLayouts(ctx: CompilerContext, count: number): void {
  const previous = ctx.funcParamLayoutStates;
  const required = ctx.funcParamNames.length;
  if (required > previous.length) {
    const capacity = Math.max(required, previous.length === 0 ? 8 : previous.length * 2);
    const states = new Uint8Array(capacity);
    states.set(previous);
    ctx.funcParamLayoutStates = states;
  }
  for (let i = 0; i < count; i++) ctx.funcParamLayoutIds.push(0);
}

export function argRegister(index: number): number {
  switch (index) {
    case 0: return 7;
    case 1: return 6;
    case 2: return 2;
    case 3: return 1;
    case 4: return 8;
    case 5: return 9;
    default: throw new RangeError("argument register index out of range");
  }
}

export { readNameArg } from "../name";

// Index of a top-level function by name, or -1 when it is not one.
export function funcIndexById(id: number, ctx: CompilerContext): number {
  return id < 0 ? -1 : ctx.funcNames.indexOf(id);
}

export function funcIndex(name: string, ctx: CompilerContext): number {
  return funcIndexById(readIntern(name, ctx), ctx);
}

/** Resolve a function name in the module that owns the call site. */
export function funcIndexInSource(name: string, source: AstTable, ctx: CompilerContext): number {
  return funcIndexInSourceById(readIntern(name, ctx), source, ctx);
}

/** Resolve a function from an already interned packed-AST identifier. */
export function funcIndexInSourceById(id: number, source: AstTable, ctx: CompilerContext): number {
  if (id < 0) return -1;
  for (let i = 0; i < ctx.funcNames.length; i++) {
    if (ctx.funcNames[i] !== id) continue;
    const owner = ctx.funcOwnerSources[i] as AstTable | undefined;
    if (owner === source) {
      // An unaliased named import has the same local and exported symbol
      // name. Resolve it to the original function record instead of creating
      // a second call target for an otherwise identical body.
      const bodySource = ctx.funcSources[i] as AstTable | undefined;
      if (bodySource && bodySource !== source) {
        for (let original = 0; original < ctx.funcNames.length; original++) {
          if (original !== i && ctx.funcNames[original] === id &&
              ctx.funcOwnerSources[original] === bodySource &&
              ctx.funcSources[original] === bodySource &&
              ctx.funcStmts[original] === ctx.funcStmts[i]) return original;
        }
      }
      return i;
    }
    // A parser wrapper can preserve the backing source object. Use that
    // identity only when it identifies one owner: distinct modules may have
    // byte-for-byte identical contents and must not share private functions.
    if (owner === undefined || owner.source !== source.source) continue;
    let ambiguous = false;
    for (let other = 0; other < ctx.funcOwnerSources.length; other++) {
      const otherOwner = ctx.funcOwnerSources[other] as AstTable | undefined;
      let sameSource = false;
      if (otherOwner !== undefined) sameSource = otherOwner.source === source.source;
      if (other !== i && ctx.funcNames[other] === id && sameSource) {
        ambiguous = true;
        break;
      }
    }
    if (!ambiguous) return i;
  }
  return -1;
}

// Record a call site: the rel32 operand to patch, and the callee it targets.
export function recordCall(operand: number, fi: number, ctx: CompilerContext): void {
  ctx.callOperands.push(operand);
  ctx.callFuncs.push(fi);
}

// True while a function body is being ted (i.e. `return` has a target).
export function inFunction(ctx: CompilerContext): boolean {
  return ctx.returnJumps !== null;
}

// Collect a `return` jump so the epilogue can be patched to it.
export function recordReturn(operand: number, ctx: CompilerContext): void {
  ctx.returnJumps!.push(operand);
}

// Keep an exceptional return separate from ordinary returns: only normal
// returns clear EDX, while a propagated throw leaves EDX set for the caller.
export function recordExceptionReturn(operand: number, ctx: CompilerContext): void {
  ctx.exceptionReturnJumps!.push(operand);
}

// Register every top-level `function f(a, b) { ... }` by its statement index.
// Destructured or default parameters are outside the supported subset and make
// the function invisible to call resolution.
type TableReturnInfo = { layout: number; paramIndex: number; arraySize: number; arrayFlags: number };

const RETURN_ARRAY_STRING_ELEMENTS = 1;
const RETURN_ARRAY_INTEGER_ELEMENTS = 2;
const RETURN_ARRAY_WORD_SIZE = 8;

function tableArrayReturnFlags(table: AstTable, array: number): number {
  let allStrings = true;
  let allIntegers = true;
  let count = 0;
  for (let element = table.firstChildren[array]; element !== -1; element = table.nextSiblings[element]) {
    count++;
    const kind = table.kinds[element];
    if (kind !== SyntaxKind.StringLiteral && kind !== SyntaxKind.NoSubstitutionTemplateLiteral)
      allStrings = false;
    if (kind !== SyntaxKind.NumericLiteral)
      allIntegers = false;
  }
  if (count === 0) return 0;
  return (allStrings ? RETURN_ARRAY_STRING_ELEMENTS : 0) |
    (allIntegers ? RETURN_ARRAY_INTEGER_ELEMENTS : 0);
}

function scanTableLocals(
  table: AstTable, node: number, ctx: CompilerContext, params: number[],
  localLayouts: Map<number, number>, localParamIndices: Map<number, number>,
  localArraySizes: Map<number, number>, localArrayFlags: Map<number, number>,
): number {
  let localCount = 1;
  if (table.kinds[node] === SyntaxKind.VariableDeclaration) {
    const name = table.firstChildren[node];
    const initializer = name === -1 ? -1 : table.nextSiblings[name];
    if (name !== -1 && initializer !== -1 && table.kinds[name] === SyntaxKind.Identifier) {
      const localId = astInternId(table, name, ctx);
      if (table.kinds[initializer] === SyntaxKind.ObjectLiteralExpression) {
        const layout = registerObjectLiteral(table, initializer, ctx);
        if (layout !== undefined) localLayouts.set(localId, layout);
      } else if (table.kinds[initializer] === SyntaxKind.ArrayLiteralExpression) {
        localArraySizes.set(localId, RETURN_ARRAY_WORD_SIZE);
        localArrayFlags.set(localId, tableArrayReturnFlags(table, initializer));
      } else if (table.kinds[initializer] === SyntaxKind.Identifier) {
        const sourceId = astInternId(table, initializer, ctx);
        const layout = localLayouts.get(sourceId);
        if (layout !== undefined) localLayouts.set(localId, layout);
        const arraySize = localArraySizes.get(sourceId);
        if (arraySize !== undefined) {
          localArraySizes.set(localId, arraySize);
          localArrayFlags.set(localId, localArrayFlags.get(sourceId) ?? 0);
        }
        if (layout === undefined && arraySize === undefined) {
          const paramIndex = localParamIndices.get(sourceId) ?? params.indexOf(sourceId);
          if (paramIndex >= 0) localParamIndices.set(localId, paramIndex);
        }
      }
    }
  }
  for (let nested = table.firstChildren[node]; nested !== -1; nested = table.nextSiblings[nested])
    localCount += scanTableLocals(
      table, nested, ctx, params, localLayouts, localParamIndices, localArraySizes, localArrayFlags,
    );
  return localCount;
}

function tableReturnBranchArrayInfo(
  table: AstTable, branch: number, ctx: CompilerContext,
  localArraySizes: Map<number, number>, localArrayFlags: Map<number, number>,
): { size: number; flags: number } {
  if (table.kinds[branch] === SyntaxKind.ArrayLiteralExpression)
    return { size: RETURN_ARRAY_WORD_SIZE, flags: tableArrayReturnFlags(table, branch) };
  if (table.kinds[branch] !== SyntaxKind.Identifier) return { size: 0, flags: 0 };
  const id = astInternId(table, branch, ctx);
  const size = localArraySizes.get(id) ?? 0;
  return { size, flags: size > 0 ? localArrayFlags.get(id) ?? 0 : 0 };
}

function tableReturnBranchLayout(
  table: AstTable, branch: number, ctx: CompilerContext, localLayouts: Map<number, number>,
): number {
  if (table.kinds[branch] === SyntaxKind.ObjectLiteralExpression) return -2;
  if (table.kinds[branch] !== SyntaxKind.Identifier) return -1;
  const id = astInternId(table, branch, ctx);
  return localLayouts.get(id) ?? -1;
}

function tableReturnBranchParamIndex(
  table: AstTable, branch: number, ctx: CompilerContext, params: number[],
  localParamIndices: Map<number, number>,
): number {
  if (table.kinds[branch] !== SyntaxKind.Identifier) return -1;
  const id = astInternId(table, branch, ctx);
  return localParamIndices.get(id) ?? params.indexOf(id);
}

function scanTableReturns(
  table: AstTable, node: number, ctx: CompilerContext, params: number[],
  localLayouts: Map<number, number>, localParamIndices: Map<number, number>,
  localArraySizes: Map<number, number>, localArrayFlags: Map<number, number>, result: TableReturnInfo,
): void {
  if (table.kinds[node] === SyntaxKind.ReturnStatement &&
      result.layout < 0 && result.paramIndex < 0 && result.arraySize === 0) {
    const value = table.firstChildren[node];
    if (value !== -1 && table.kinds[value] === SyntaxKind.ObjectLiteralExpression) {
      result.layout = registerObjectLiteral(table, value, ctx) ?? -1;
    } else if (value !== -1 && table.kinds[value] === SyntaxKind.ArrayLiteralExpression) {
      result.arraySize = RETURN_ARRAY_WORD_SIZE;
      result.arrayFlags = tableArrayReturnFlags(table, value);
    } else if (value !== -1 && table.kinds[value] === SyntaxKind.ConditionalExpression) {
      const condition = table.firstChildren[value];
      const whenTrue = condition === -1 ? -1 : table.nextSiblings[condition];
      const whenFalse = whenTrue === -1 ? -1 : table.nextSiblings[whenTrue];
      if (whenTrue !== -1 && whenFalse !== -1) {
        const trueLayout = tableReturnBranchLayout(table, whenTrue, ctx, localLayouts);
        const falseLayout = tableReturnBranchLayout(table, whenFalse, ctx, localLayouts);
        const trueParamIndex = tableReturnBranchParamIndex(table, whenTrue, ctx, params, localParamIndices);
        const falseParamIndex = tableReturnBranchParamIndex(table, whenFalse, ctx, params, localParamIndices);
        if (trueParamIndex >= 0 && trueParamIndex === falseParamIndex)
          result.paramIndex = trueParamIndex;
        if (trueLayout === -2 && falseLayout === -2) {
          const shared = registerObjectLiteral(table, whenTrue, ctx);
          if (shared !== undefined && registerObjectLiteral(table, whenFalse, ctx, shared) !== undefined)
            result.layout = shared;
        } else if (trueLayout === -2 && falseLayout >= 0) {
          result.layout = registerObjectLiteral(table, whenTrue, ctx, falseLayout) ?? -1;
        } else if (falseLayout === -2 && trueLayout >= 0) {
          result.layout = registerObjectLiteral(table, whenFalse, ctx, trueLayout) ?? -1;
        } else if (trueLayout >= 0 && trueLayout === falseLayout) {
          result.layout = trueLayout;
        }
        const trueArray = tableReturnBranchArrayInfo(table, whenTrue, ctx, localArraySizes, localArrayFlags);
        const falseArray = tableReturnBranchArrayInfo(table, whenFalse, ctx, localArraySizes, localArrayFlags);
        if (trueArray.size > 0 && trueArray.size === falseArray.size &&
            trueArray.flags === falseArray.flags) {
          result.arraySize = trueArray.size;
          result.arrayFlags = trueArray.flags;
        }
      }
    } else if (value !== -1 && table.kinds[value] === SyntaxKind.Identifier) {
      const id = astInternId(table, value, ctx);
      result.layout = localLayouts.get(id) ?? -1;
      if (result.layout < 0) result.paramIndex = localParamIndices.get(id) ?? params.indexOf(id);
      result.arraySize = localArraySizes.get(id) ?? 0;
      result.arrayFlags = result.arraySize > 0 ? localArrayFlags.get(id) ?? 0 : 0;
    }
  }
  for (let nested = table.firstChildren[node]; nested !== -1; nested = table.nextSiblings[nested])
    scanTableReturns(
      table, nested, ctx, params, localLayouts, localParamIndices, localArraySizes, localArrayFlags, result,
    );
}

function tableArrowFunctionInfo(
  table: AstTable, arrow: number, ctx: CompilerContext,
): { params: number[]; body: number } | undefined {
  if (table.kinds[arrow] !== SyntaxKind.ArrowFunction) return undefined;
  const params: number[] = [];
  let child = table.firstChildren[arrow];
  while (child !== -1 && table.kinds[child] === SyntaxKind.Parameter) {
    const name = table.firstChildren[child];
    if (name === -1 || table.kinds[name] !== SyntaxKind.Identifier ||
        table.nextSiblings[name] !== -1) return undefined;
    params[params.length] = astInternId(table, name, ctx);
    child = table.nextSiblings[child];
  }
  if (child === -1 || table.nextSiblings[child] !== -1) return undefined;
  return { params, body: child };
}

function registerTableArrowFunction(
  table: AstTable, source: AstTable, declaration: number, arrow: number, ctx: CompilerContext,
): void {
  const nameNode = table.firstChildren[declaration];
  if (nameNode === -1 || table.kinds[nameNode] !== SyntaxKind.Identifier) return;
  const info = tableArrowFunctionInfo(table, arrow, ctx);
  if (!info) {
    addArrowWarning(table, arrow, ctx, "requires simple identifier parameters and one body");
    return;
  }
  if (info.params.length > MAX_FUNCTION_PARAM_COUNT) {
    addArrowWarning(table, arrow, ctx, `has ${info.params.length} parameters; the current limit is ${MAX_FUNCTION_PARAM_COUNT}`);
    return;
  }
  let conciseBody = info.body;
  while (table.kinds[conciseBody] === SyntaxKind.ParenthesizedExpression)
    conciseBody = table.firstChildren[conciseBody];
  if (table.kinds[conciseBody] === SyntaxKind.ObjectLiteralExpression ||
      table.kinds[conciseBody] === SyntaxKind.ArrayLiteralExpression) {
    addArrowWarning(table, arrow, ctx, "object/array concise bodies are not supported");
    return;
  }
  // This first implementation intentionally supports module-scope bindings.
  // There is no lexical closure environment in the current native ABI.
  // Intern directly from the packed source span; decode only on the rare
  // duplicate-binding diagnostic path.
  const functionNameId = astInternId(table, nameNode, ctx);
  if (ctx.funcNames.some((id, index) =>
      id === functionNameId && ctx.funcOwnerSources[index] === source)) {
    const functionName = identifierTextForId(table.nameIds[nameNode]) ?? String(functionNameId);
    addArrowWarning(table, arrow, ctx, `duplicates function binding "${functionName}"`);
    return;
  }

  const params = info.params;
  ctx.funcNames.push(functionNameId);
  ctx.funcParamStarts.push(ctx.funcParamNames.length);
  ctx.funcParamCounts.push(params.length);
  ctx.funcParamNames.push(...params);
  appendUnknownParameterLayouts(ctx, params.length);
  ctx.funcStmts.push(arrow);
  ctx.funcSources.push(source);
  ctx.funcOwnerSources.push(source);
  ctx.funcOffsets.push(-1);

  const localLayouts = new Map<number, number>();
  const localParamIndices = new Map<number, number>();
  const localArraySizes = new Map<number, number>();
  const localArrayFlags = new Map<number, number>();
  const localCount = scanTableLocals(
    table, info.body, ctx, params, localLayouts, localParamIndices, localArraySizes, localArrayFlags,
  );
  const returnInfo = { layout: -1, paramIndex: -1, arraySize: 0, arrayFlags: 0 };
  if (table.kinds[info.body] === SyntaxKind.Block) {
    scanTableReturns(
      table, info.body, ctx, params, localLayouts, localParamIndices, localArraySizes, localArrayFlags, returnInfo,
    );
  }
  ctx.funcLocalCounts.push(localCount);
  ctx.funcReturnLayouts.push(returnInfo.layout);
  ctx.funcReturnParamIndices.push(returnInfo.paramIndex);
  ctx.funcReturnArraySizes.push(returnInfo.arraySize);
  ctx.funcReturnArrayFlags.push(returnInfo.arrayFlags);
}

function addArrowWarning(table: AstTable, arrow: number, ctx: CompilerContext, detail: string): void {
  recordWarning(ctx, `source ArrowFunction at byte ${table.starts[arrow]} ${detail}`);
}

export function collectFunctions(sf: ts.SourceFile, ctx: CompilerContext, append = false): void {
  if (!append) {
    ctx.funcNames.length = 0;
    ctx.funcParamStarts.length = 0;
    ctx.funcParamCounts.length = 0;
    ctx.funcParamNames.length = 0;
    ctx.funcParamLayoutStates = new Uint8Array(0);
    ctx.funcParamLayoutIds.length = 0;
    ctx.funcLocalCounts.length = 0;
    ctx.funcStmts.length = 0;
    ctx.funcSources.length = 0;
    ctx.funcOwnerSources.length = 0;
    ctx.funcOffsets.length = 0;
    ctx.funcReturnLayouts.length = 0;
    ctx.funcReturnParamIndices.length = 0;
    ctx.funcReturnArraySizes.length = 0;
    ctx.funcReturnArrayFlags.length = 0;
    ctx.callOperands.length = 0;
    ctx.callFuncs.length = 0;
  }

  const table = sf as unknown as AstTable;
  if (table.source) {
    for (let si = table.firstChildren[0]; si !== -1; si = table.nextSiblings[si]) {
      if (table.kinds[si] === SyntaxKind.VariableStatement) {
        for (let declarationGroup = table.firstChildren[si]; declarationGroup !== -1;
            declarationGroup = table.nextSiblings[declarationGroup]) {
          if (table.kinds[declarationGroup] !== SyntaxKind.VariableDeclarationList &&
              table.kinds[declarationGroup] !== SyntaxKind.VariableDeclaration) continue;
          const declarations: number[] = [];
          if (table.kinds[declarationGroup] === SyntaxKind.VariableDeclaration) {
            declarations[0] = declarationGroup;
          } else {
            for (let declaration = table.firstChildren[declarationGroup]; declaration !== -1;
                declaration = table.nextSiblings[declaration]) {
              if (table.kinds[declaration] === SyntaxKind.VariableDeclaration)
                declarations[declarations.length] = declaration;
            }
          }
          for (let declarationIndex = 0; declarationIndex < declarations.length; declarationIndex++) {
            const declaration = declarations[declarationIndex];
            const name = table.firstChildren[declaration];
            const initializer = name === -1 ? -1 : table.nextSiblings[name];
            if (initializer !== -1 && table.kinds[initializer] === SyntaxKind.ArrowFunction)
              registerTableArrowFunction(table, table, declaration, initializer, ctx);
          }
        }
        continue;
      }
      if (table.kinds[si] !== SyntaxKind.FunctionDeclaration) continue;
      let bodyNode = table.firstChildren[si];
      while (bodyNode !== -1 && table.kinds[bodyNode] !== SyntaxKind.Block) bodyNode = table.nextSiblings[bodyNode];
      if (bodyNode === -1) continue;
      const nameNode = table.firstChildren[si];
      if (nameNode === -1 || table.kinds[nameNode] !== SyntaxKind.Identifier) continue;
      const params: number[] = [];
      let child = table.nextSiblings[nameNode];
      while (child !== -1 && table.kinds[child] !== SyntaxKind.Block) {
        if (table.kinds[child] === SyntaxKind.Parameter) {
          // Packed TypeScript AST wraps a parameter and its type annotation
          // in a Parameter node. Only its identifier occupies an ABI slot.
          const parameterName = table.firstChildren[child];
          if (parameterName === -1 || table.kinds[parameterName] !== SyntaxKind.Identifier) break;
          params[params.length] = astInternId(table, parameterName, ctx);
        } else if (table.kinds[child] === SyntaxKind.Identifier) {
          // Retain compatibility with the legacy flattened parameter layout.
          params[params.length] = astInternId(table, child, ctx);
        } else {
          break;
        }
        child = table.nextSiblings[child];
      }
      if (params.length > MAX_FUNCTION_PARAM_COUNT) {
        recordWarning(ctx, "function declaration exceeds the current parameter limit");
        continue;
      }
      ctx.funcNames.push(astInternId(table, nameNode, ctx));
      ctx.funcParamStarts.push(ctx.funcParamNames.length);
      ctx.funcParamCounts.push(params.length);
      ctx.funcParamNames.push(...params);
      appendUnknownParameterLayouts(ctx, params.length);
      const layoutStart = ctx.funcParamNames.length - params.length;
      for (let parameter = 0; parameter < params.length; parameter++) {
        if (functionParameterTypeTag(table, si, parameter) === AST_PARAMETER_LINKED_SOURCE_ARRAY)
          ctx.funcParamLayoutStates[layoutStart + parameter] = PARAM_LAYOUT_LINKED_SOURCE_ARRAY;
      }
      ctx.funcStmts.push(si);
      ctx.funcSources.push(sf);
      ctx.funcOwnerSources.push(sf);
      ctx.funcOffsets.push(-1);
      let returnLayout = -1;
      let returnParamIndex = -1;
      const body = bodyNode;
      const localLayouts = new Map<number, number>();
      const localParamIndices = new Map<number, number>();
      const localArraySizes = new Map<number, number>();
      const localArrayFlags = new Map<number, number>();
      let localSlotCount = 0;
      let returnArraySize = 0;
      let returnArrayFlags = 0;
      if (body !== -1) {
        localSlotCount = scanTableLocals(
          table, body, ctx, params, localLayouts, localParamIndices, localArraySizes, localArrayFlags,
        );
        const returnInfo = { layout: -1, paramIndex: -1, arraySize: 0, arrayFlags: 0 };
        scanTableReturns(
          table, body, ctx, params, localLayouts, localParamIndices, localArraySizes, localArrayFlags, returnInfo,
        );
        returnLayout = returnInfo.layout;
        returnParamIndex = returnInfo.paramIndex;
        returnArraySize = returnInfo.arraySize;
        returnArrayFlags = returnInfo.arrayFlags;
      }
      ctx.funcLocalCounts.push(localSlotCount);
      ctx.funcReturnLayouts.push(returnLayout);
      ctx.funcReturnParamIndices.push(returnParamIndex);
      ctx.funcReturnArraySizes.push(returnArraySize);
      ctx.funcReturnArrayFlags.push(returnArrayFlags);
    }
    return;
  }

  for (let si = 0; si < sf.statements.length; si++) {
    const stmt = sf.statements[si];
    if (stmt.kind !== SyntaxKind.FunctionDeclaration) continue;
    const fn = stmt as ts.FunctionDeclaration;
    if (!fn.name || !fn.body) {
      warnUnsupported(fn, "function declaration without a name or body is not supported", ctx);
      continue;
    }

    const params: number[] = [];
    let supported = fn.parameters.length <= MAX_FUNCTION_PARAM_COUNT;
    if (!supported)
      warnUnsupported(fn, `functions support at most ${MAX_FUNCTION_PARAM_COUNT} parameters`, ctx);
    for (let paramIndex = 0; paramIndex < fn.parameters.length; paramIndex++) {
      const param = fn.parameters[paramIndex];
      if (param.name.kind !== SyntaxKind.Identifier || param.initializer || param.dotDotDotToken) {
        supported = false;
        warnUnsupported(param, "destructured, default, and rest parameters are not supported", ctx);
        break;
      }
      params[params.length] = writeIntern(identifierText(param.name as ts.Identifier), ctx);
    }
    if (!supported) continue;

    ctx.funcNames.push(writeIntern(identifierText(fn.name), ctx));
    ctx.funcParamStarts.push(ctx.funcParamNames.length);
    ctx.funcParamCounts.push(params.length);
    ctx.funcParamNames.push(...params);
    appendUnknownParameterLayouts(ctx, params.length);
    ctx.funcLocalCounts.push(fn.body.end - fn.body.pos);
    ctx.funcStmts.push(si);
    ctx.funcSources.push(sf);
    ctx.funcOwnerSources.push(sf);
    ctx.funcOffsets.push(-1);
    ctx.funcReturnLayouts.push(-1);
    ctx.funcReturnParamIndices.push(-1);
    ctx.funcReturnArraySizes.push(0);
    ctx.funcReturnArrayFlags.push(0);
  }
}

// Lay out the function blobs after the main body and patch the calls. The body
// walker is injected so this module stays free of a walker dependency.
export function functionBlobs(
  index: number,
  sf: ts.SourceFile,
  walkStatement: (index: number, stmt: ts.Statement | AstTable, ctx: CompilerContext) => void,
  walkExpression: (index: number, table: AstTable, ctx: CompilerContext) => boolean,
  ctx: CompilerContext,
): void {
  if (ctx.funcNames.length === 0) return;

  // Main body ends here: skip over the function blobs, then lay them out.
  const over = jmp(ctx);
  if (ctx.deferPluginErrors) {
    // The native selfhost artifact is a command-line compiler, not a library
    // containing every compatibility helper. Start from calls in its entry
    // body, then discover calls while compiling each reachable function. This
    // keeps TypeScript-frontend-only and otherwise unused helpers out of the
    // native bootstrap dependency graph.
    let callIndex = 0;
    while (callIndex < ctx.callFuncs.length) {
      const target = ctx.callFuncs[callIndex++];
      if (!Number.isInteger(target) || target < 0 || target >= ctx.funcNames.length)
        throw new RangeError(`function call target is outside the function table: ${target}`);
      if (ctx.funcOffsets[target] !== -1) continue;

      // Aliases can be called independently while sharing one function body.
      // Resolve them by the declaring source and statement identity.
      let owner = target;
      for (let candidate = 0; candidate < target; candidate++) {
        if (ctx.funcSources[candidate] === ctx.funcSources[target] &&
            ctx.funcStmts[candidate] === ctx.funcStmts[target]) {
          owner = candidate;
          break;
        }
      }
      if (ctx.funcOffsets[owner] === -1)
        compileFunction(index, ctx.funcSources[owner] ?? sf, owner, walkStatement, walkExpression, ctx);

      const offset = ctx.funcOffsets[owner];
      if (offset < 0)
        throw new RangeError(`reachable function ${owner} was not emitted`);
      for (let alias = 0; alias < ctx.funcNames.length; alias++) {
        if (ctx.funcSources[alias] === ctx.funcSources[owner] &&
            ctx.funcStmts[alias] === ctx.funcStmts[owner])
          ctx.funcOffsets[alias] = offset;
      }
    }
  } else {
    // Normal compilation retains all declared function bodies.
    for (let i = 0; i < ctx.funcNames.length; i++) {
      let owner = -1;
      for (let candidate = 0; candidate < i; candidate++) {
        if (ctx.funcSources[candidate] === ctx.funcSources[i] &&
            ctx.funcStmts[candidate] === ctx.funcStmts[i]) {
          owner = candidate;
          break;
        }
      }
      if (owner === -1) {
        compileFunction(index, ctx.funcSources[i] ?? sf, i, walkStatement, walkExpression, ctx);
      } else {
        ctx.funcOffsets[i] = ctx.funcOffsets[owner];
      }
    }
  }
  patchJump(over, ctx.instructs.length, ctx);

  for (let i = 0; i < ctx.callOperands.length; i++) {
    const target = ctx.callFuncs[i];
    const offset = ctx.funcOffsets[target];
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new RangeError(`function call target ${target} has no emitted body`);
    patchJump(ctx.callOperands[i], offset, ctx);
  }
}

const PARAM_STORAGE_BYTES = 1;
const PARAM_STORAGE_ARRAY = 2;
const PARAM_STORAGE_STRING = 4;
const PARAM_STORAGE_STRING_ELEMENTS = 8;
const PARAM_STORAGE_BOOLEAN = 16;

/** Array element layout returned by a packed-AST user function call. */
export function functionReturnArrayInfo(
  table: AstTable, callIndex: number, ctx: CompilerContext,
): { size: number; stringElements: boolean; integerElements: boolean } | undefined {
  if (table.kinds[callIndex] !== SyntaxKind.CallExpression) return undefined;
  let callee = table.firstChildren[callIndex];
  while (callee !== -1 && (
    table.kinds[callee] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[callee] === SyntaxKind.AsExpression ||
    table.kinds[callee] === SyntaxKind.NonNullExpression ||
    table.kinds[callee] === SyntaxKind.SatisfiesExpression
  )) callee = table.firstChildren[callee];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return undefined;
  const functionId = astInternId(table, callee, ctx);
  const functionIndex = funcIndexInSourceById(functionId, table, ctx);
  if (functionIndex < 0) return undefined;
  const size = ctx.funcReturnArraySizes[functionIndex] ?? 0;
  if (size <= 0) return undefined;
  const flags = ctx.funcReturnArrayFlags[functionIndex] ?? 0;
  return {
    size,
    stringElements: (flags & RETURN_ARRAY_STRING_ELEMENTS) !== 0,
    integerElements: (flags & RETURN_ARRAY_INTEGER_ELEMENTS) !== 0,
  };
}

/** Declared scalar return type from parser-owned AST metadata. */
export function functionReturnType(table: AstTable, declaration: number): string | undefined {
  return table.returnTypes[declaration] === AST_PARAMETER_NUMBER ? "number" : undefined;
}

function functionParameterTypeTag(
  table: AstTable, declaration: number, parameterIndex: number,
): number {
  let parameter = table.firstChildren[declaration];
  if (parameter === -1) return 0;
  // Function declarations store the function name before positional parameters.
  if (table.kinds[parameter] === SyntaxKind.Identifier)
    parameter = table.nextSiblings[parameter];
  let current = 0;
  while (parameter !== -1 && table.kinds[parameter] !== SyntaxKind.Block) {
    if (current === parameterIndex) return table.parameterTypes[parameter] ?? 0;
    current++;
    parameter = table.nextSiblings[parameter];
  }
  return 0;
}

export function functionParameterType(
  table: AstTable, declaration: number, parameterIndex: number,
): string | undefined {
  const kind = functionParameterTypeTag(table, declaration, parameterIndex);
  if (kind === AST_PARAMETER_BOOLEAN) return "boolean";
  if (kind === AST_PARAMETER_NUMBER) return "number";
  if (kind === AST_PARAMETER_STRING) return "string";
  if (kind === AST_PARAMETER_UNDEFINED) return "undefined";
  return undefined;
}

function functionParameterStorage(
  table: AstTable, declaration: number, parameterIndex: number,
): number | undefined {
  const kind = functionParameterTypeTag(table, declaration, parameterIndex);
  if (kind === AST_PARAMETER_BYTES) return PARAM_STORAGE_BYTES;
  if (kind === AST_PARAMETER_ARRAY || kind === AST_PARAMETER_LINKED_SOURCE_ARRAY) return PARAM_STORAGE_ARRAY;
  if (kind === AST_PARAMETER_STRING_ARRAY)
    return PARAM_STORAGE_ARRAY | PARAM_STORAGE_STRING_ELEMENTS;
  if (kind === AST_PARAMETER_STRING) return PARAM_STORAGE_STRING;
  if (kind === AST_PARAMETER_BOOLEAN) return PARAM_STORAGE_BOOLEAN;
  return undefined;
}

function bindFunctionParameters(fi: number, ctx: CompilerContext): void {
  const table = ctx.funcSources[fi] as AstTable;
  const declaration = ctx.funcStmts[fi];
  for (let i = 0; i < ctx.funcParamCounts[fi]; i++) {
    const id = ctx.funcParamNames[ctx.funcParamStarts[fi] + i];
    const location = writeNameLocation(id, ctx);
    if (location === undefined) continue;
    let source: number;
    if (i < ARG_REG_COUNT) {
      source = argRegister(i);
    } else {
      source = 0;
      load(source, 5, 16 + (i - ARG_REG_COUNT) * 8, ctx);
    }
    storeNameLocation(location, source, ctx.functionFrame ?? undefined, ctx);
    // Intern ids are shared across functions. Clear old binding facts before
    // applying this parameter's own annotation so a same-named local in a
    // previously emitted function cannot leak its buffer/string kind here.
    ctx.bufferSizes[id] = undefined;
    ctx.arrayVars[id] = 0;
    ctx.bufferSigned[id] = 0;
    ctx.bufferLengths[id] = undefined;
    ctx.runtimeStringVars[id] = 0;
    ctx.floatVars[id] = 0;
    ctx.booleanVars[id] = 0;
    if (id < ctx.integerVars.length) ctx.integerVars[id] = 0;
    ctx.objectLayouts[id] = undefined;
    writeU32(ctx.stringVals, id, 0);
    if (table?.source && table.kinds[declaration] !== SyntaxKind.ArrowFunction) {
      const storage = functionParameterStorage(table, declaration, i);
      if (storage !== undefined) {
        if ((storage & PARAM_STORAGE_BYTES) !== 0) {
          ctx.bufferSizes[id] = 1;
          ctx.arrayVars[id] = 1;
        } else if ((storage & PARAM_STORAGE_ARRAY) !== 0) {
          ctx.bufferSizes[id] = 8;
          ctx.arrayVars[id] = 1;
          ctx.bufferSigned[id] = (storage & PARAM_STORAGE_STRING_ELEMENTS) !== 0 ? 1 : 0;
        }
        if ((storage & PARAM_STORAGE_STRING) !== 0)
          ctx.runtimeStringVars[id] = 1;
        if ((storage & PARAM_STORAGE_BOOLEAN) !== 0)
          ctx.booleanVars[id] = 1;
      }
    } else if (!table?.source) {
      // The TypeScript compatibility frontend stores a SourceFile rather than
      // a packed AST table. Retain exact primitive annotations for typeof,
      // without narrowing unions such as boolean | undefined.
      const source = ctx.funcSources[fi] as ts.SourceFile | undefined;
      const statement = source?.statements[declaration] as ts.FunctionDeclaration | undefined;
      const parameter = statement?.parameters[i];
      if (parameter?.type?.kind === TypeScriptSyntaxKind.BooleanKeyword)
        ctx.booleanVars[id] = 1;
    }
  }
}

//  one function as a code blob:
//   push all six variable registers            ; frame: keep the caller's variable slots
//   mov <slot>, <arg reg>    ; bind parameters
//   <body>
//   pop all six variable registers             ; epilogue (all `return`s jump here)
//   ret
function walkTableFunctionBody(
  table: AstTable, fi: number,
  walkStatement: (index: number, stmt: ts.Statement | AstTable, ctx: CompilerContext) => void,
  walkExpression: (index: number, table: AstTable, ctx: CompilerContext) => boolean,
  ctx: CompilerContext,
): void {
  const declaration = ctx.funcStmts[fi];
  let child = table.firstChildren[declaration];
  if (table.kinds[declaration] === SyntaxKind.ArrowFunction) {
    while (child !== -1 && table.kinds[child] === SyntaxKind.Parameter)
      child = table.nextSiblings[child];
    if (child === -1) return;
    if (table.kinds[child] === SyntaxKind.Block) {
      walkStatement(child, table, ctx);
      return;
    }
    if (walkExpression(child, table, ctx))
      recordReturn(jmp(ctx), ctx);
    return;
  }
  while (child !== -1 && table.kinds[child] !== SyntaxKind.Block) child = table.nextSiblings[child];
  if (child !== -1) walkStatement(child, table, ctx);
}

function walkTypeScriptFunctionBody(
  index: number, sf: ts.SourceFile, fi: number,
  walkStatement: (index: number, stmt: ts.Statement | AstTable, ctx: CompilerContext) => void,
  ctx: CompilerContext,
): void {
  const fn = sf.statements[ctx.funcStmts[fi]] as ts.FunctionDeclaration;
  walkStatement(index, fn.body!, ctx);
}

function walkFunctionBody(
  index: number, sf: ts.SourceFile, fi: number,
  walkStatement: (index: number, stmt: ts.Statement | AstTable, ctx: CompilerContext) => void,
  walkExpression: (index: number, table: AstTable, ctx: CompilerContext) => boolean,
  ctx: CompilerContext,
): void {
  const table = sf as unknown as AstTable;
  if (table.source) walkTableFunctionBody(table, fi, walkStatement, walkExpression, ctx);
  else walkTypeScriptFunctionBody(index, sf, fi, walkStatement, ctx);
}

function finishFunction(ctx: CompilerContext): void {
  const normalReturn = ctx.instructs.length;
  // Every normal return and implicit fallthrough reports EDX = 0.
  movImm(2, 0, ctx);
  const epilogue = ctx.instructs.length;
  if (ctx.functionFrame) compileFunctionFrameEpilogue(ctx.functionFrame, ctx);
  ret(ctx);
  const returns = ctx.returnJumps;
  const exceptionReturns = ctx.exceptionReturnJumps;
  ctx.returnJumps = null;
  ctx.exceptionReturnJumps = null;
  ctx.localNames = null;
  ctx.localNameScopes = [];
  ctx.functionFrame = null;
  ctx.activeFunction = -1;
  if (returns) {
    for (const operand of returns) patchJump(operand, normalReturn, ctx);
  }
  if (exceptionReturns) {
    for (const operand of exceptionReturns) patchJump(operand, epilogue, ctx);
  }
}

function functionLocalSlotCapacity(_sf: ts.SourceFile, fi: number, ctx: CompilerContext): number {
  return ctx.funcLocalCounts[fi] ?? 0;
}

function compileFunction(
  index: number,
  sf: ts.SourceFile, fi: number,
  walkStatement: (index: number, stmt: ts.Statement | AstTable, ctx: CompilerContext) => void,
  walkExpression: (index: number, table: AstTable, ctx: CompilerContext) => boolean,
  ctx: CompilerContext,
): void {
  const previousSourceName = ctx.currentSourceFileName;
  const functionSource = sf as unknown as AstTable;
  let sourceIndex = -1;
  for (let sourcePosition = 0; sourcePosition < ctx.moduleSources.length; sourcePosition++) {
    if (ctx.moduleSources[sourcePosition] === functionSource) {
      sourceIndex = sourcePosition;
      break;
    }
  }
  if (sourceIndex >= 0) ctx.currentSourceFileName = ctx.moduleSourceNames[sourceIndex];
  else ctx.currentSourceFileName = previousSourceName;
  ctx.funcOffsets[fi] = ctx.instructs.length;
  ctx.localNames = [];
  ctx.localNameScopes = [];
  ctx.activeFunction = fi;
  ctx.functionFrame = createFunctionFrameLayout(
    ctx.funcParamCounts[fi] + functionLocalSlotCapacity(sf, fi, ctx),
    0,
  );
  compileFunctionFramePrologue(ctx.functionFrame, ctx);
  pushLocalNameScope(ctx);
  bindFunctionParameters(fi, ctx);
  ctx.returnJumps = [];
  ctx.exceptionReturnJumps = [];
  // Warning collection is a Set in selfhost mode; diagnostics are already
  // deduplicated at insertion time and are not rewritten by array index.
  walkFunctionBody(index, sf, fi, walkStatement, walkExpression, ctx);
  finishFunction(ctx);
  ctx.currentSourceFileName = previousSourceName;
}
