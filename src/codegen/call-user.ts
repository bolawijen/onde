import { SyntaxKind } from "../parser/syntax";
import { readIntern } from "../name";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
import { ARG_REG_COUNT, MAX_FUNCTION_PARAM_COUNT, stackArgumentAreaSize } from "./functions";
import { argRegister, funcIndexInSource, recordCall } from "./functions";
import { addImm, call, load, movFloatImm, movImm, movReg, popReg, pushReg, store, subImm } from "./control-flow";
import { movPatch } from "./patch";
import { tableTypeof } from "./call-types";
import { stringAddr } from "./tables";
import { objectValueLayout } from "./eval-object-layout";
import { checkCallException } from "./call-exceptions";
import { sourceCallArguments } from "./call-spread";

const CALL_CALL_R_RAX = 0;

function siblingCount(table: AstTable, first: number): number {
  let count = 0;
  for (let sibling = first; sibling !== -1; sibling = table.nextSiblings[sibling]) count++;
  return count;
}

function resolveNamespaceFunction(table: AstTable, receiver: number, property: number, ctx: CompilerContext): number {
  const namespaceId = readIntern(astText(table, receiver), ctx);
  const memberId = readIntern(astText(table, property), ctx);
  return namespaceId === -1 || memberId === -1 ? -1 : namespaceFunction(namespaceId, memberId, ctx) ?? -1;
}

function unwrapExpression(table: AstTable, node: number): number {
  while (node !== -1 && (
    table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[node] === SyntaxKind.AsExpression ||
    table.kinds[node] === SyntaxKind.NonNullExpression ||
    table.kinds[node] === SyntaxKind.SatisfiesExpression
  )) node = table.firstChildren[node];
  return node;
}

function isBunArgv(table: AstTable, index: number): boolean {
  const expression = unwrapExpression(table, index);
  if (expression === -1 || table.kinds[expression] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[expression];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  return receiver !== -1 && property !== -1 &&
    table.kinds[receiver] === SyntaxKind.Identifier &&
    table.kinds[property] === SyntaxKind.Identifier &&
    astText(table, receiver) === "Bun" &&
    astText(table, property) === "argv";
}

function resolveUserFunction(table: AstTable, index: number, ctx: CompilerContext): number {
  const callee = unwrapExpression(table, table.firstChildren[index]);
  if (callee === -1) return -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) {
    const name = astText(table, callee);
    const resolved = funcIndexInSource(name, table, ctx);
    if (resolved !== -1) return resolved;

    // Imported aliases can own a call site while sharing the original body.
    // Resolve recursive/sibling calls against that body source as a fallback;
    // owner-source lookup remains preferred to avoid cross-module name leaks.
    const id = readIntern(name, ctx);
    if (id !== -1) {
      for (let i = 0; i < ctx.funcNames.length; i++) {
        if (ctx.funcNames[i] === id && ctx.funcSources[i] === table) return i;
      }
    }
    return -1;
  }
  if (table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return -1;
  const receiverNode = table.firstChildren[callee];
  const property = receiverNode === -1 ? -1 : table.nextSiblings[receiverNode];
  const receiver = unwrapExpression(table, receiverNode);
  if (receiver === -1 || property === -1 || table.kinds[receiver] !== SyntaxKind.Identifier) return -1;
  return resolveNamespaceFunction(table, receiver, property, ctx);
}

function inferCallParameterLayouts(table: AstTable, index: number, ctx: CompilerContext): boolean {
  let changed = false;
  if (table.kinds[index] === SyntaxKind.CallExpression) {
    const target = resolveUserFunction(table, index, ctx);
    if (target >= 0) {
      const argumentsList = sourceCallArguments(table, index);
      if (argumentsList === undefined) return changed;
      const start = ctx.funcParamStarts[target] ?? 0;
      const count = ctx.funcParamCounts[target] ?? 0;
      for (let parameter = 0; parameter < count && parameter < argumentsList.length; parameter++) {
        const inferred = objectValueLayout(table, argumentsList[parameter], ctx);
        if (inferred >= 0) {
          const layoutIndex = start + parameter;
          const state = ctx.funcParamLayoutStates[layoutIndex] ?? 0;
          if (state === 0) {
            ctx.funcParamLayoutIds[layoutIndex] = inferred;
            ctx.funcParamLayoutStates[layoutIndex] = 1;
            changed = true;
          } else if (state === 1 && ctx.funcParamLayoutIds[layoutIndex] !== inferred) {
            ctx.funcParamLayoutStates[layoutIndex] = 2;
            changed = true;
          }
        }
      }
    }
  }
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child]) {
    if (table.kinds[child] === SyntaxKind.FunctionDeclaration) continue;
    if (inferCallParameterLayouts(table, child, ctx)) changed = true;
  }
  return changed;
}

// Resolve object-parameter layouts before emitting any function body. Without
// this pass, a callee emitted earlier than its caller sees unknown parameters
// and loses otherwise-lowerable property/condition expressions. Iterate because
// a caller may itself receive a known object layout from another function.
export function inferFunctionParameterLayouts(ctx: CompilerContext): void {
  const previousFunction = ctx.activeFunction;
  const sources = ctx.moduleSources;
  const maxPasses = ctx.funcNames.length + 1;
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    ctx.activeFunction = -1;
    for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex++) {
      const table = sources[sourceIndex];
      for (let node = table.firstChildren[0]; node !== -1; node = table.nextSiblings[node]) {
        if (table.kinds[node] === SyntaxKind.FunctionDeclaration) continue;
        if (inferCallParameterLayouts(table, node, ctx)) changed = true;
      }
    }
    for (let fi = 0; fi < ctx.funcNames.length; fi++) {
      const table = ctx.funcSources[fi] as AstTable;
      const declaration = ctx.funcStmts[fi];
      let body = table.firstChildren[declaration];
      while (body !== -1 && table.kinds[body] !== SyntaxKind.Block)
        body = table.nextSiblings[body];
      if (body === -1) continue;
      ctx.activeFunction = fi;
      for (let node = table.firstChildren[body]; node !== -1; node = table.nextSiblings[node]) {
        if (inferCallParameterLayouts(table, node, ctx)) changed = true;
      }
    }
    if (!changed) break;
  }
  ctx.activeFunction = previousFunction;
}

// Lower calls to functions declared in the current source AST. Arguments are
// evaluated directly into the platform argument registers, then the shared
// rel32 call record is patched after function bodies are emitted.
function containsSourceCall(table: AstTable, index: number): boolean {
  if (index === -1) return false;
  if (table.kinds[index] === SyntaxKind.CallExpression) return true;
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child]) {
    if (containsSourceCall(table, child)) return true;
  }
  return false;
}

function lowerSourceCallArgument(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  if (isBunArgv(table, index)) {
    const dataOffset = ctx.processStackBaseOffset;
    if (!Number.isSafeInteger(dataOffset) || dataOffset < 0) return false;
    const baseRegister = [10, 11, 8, 9, 0].find(register => register !== dest);
    if (baseRegister === undefined) return false;
    // Forward the original process argc/argv vector, independent of temporary
    // pushes, stack arguments, and the current function's local frame.
    movPatch(baseRegister, dataOffset, ctx);
    load(baseRegister, baseRegister, 0, ctx);
    movReg(dest, baseRegister, ctx);
    return true;
  }
  const numeric = unwrapExpression(table, index);
  if (numeric !== -1 && (
    table.kinds[numeric] === SyntaxKind.NumericLiteral ||
    table.kinds[numeric] === SyntaxKind.PrefixUnaryExpression
  )) {
    const operand = table.kinds[numeric] === SyntaxKind.PrefixUnaryExpression
      ? table.firstChildren[numeric]
      : numeric;
    if (operand === -1 || table.kinds[operand] !== SyntaxKind.NumericLiteral) return false;
    const expression = astText(table, numeric).replaceAll("_", "");
    const value = Number(expression);
    if (!Number.isFinite(value)) return false;
    if (Number.isSafeInteger(value)) movImm(dest, value, ctx);
    else movFloatImm(dest, value, ctx);
    return true;
  }
  if (table.kinds[index] === SyntaxKind.TypeOfExpression) {
    const operand = table.firstChildren[index];
    const type = operand === -1 ? undefined : tableTypeof(table, operand, ctx);
    if (type === undefined) return false;
    stringAddr(dest, type, ctx);
    return true;
  }
  return expr(dest, table, ctx, index);
}

function userCallArguments(
  table: AstTable,
  argumentsList: number[],
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
  argIndex: number,
): boolean {
  if (argIndex >= argumentsList.length) return true;
  const arg = argumentsList[argIndex];

  // Keep the stack aligned while preserving earlier register arguments across
  // a nested call. Stack-passed arguments live above this temporary save area.
  const preservePrevious = containsSourceCall(table, arg);
  const preserveCount = argIndex < ARG_REG_COUNT ? argIndex : ARG_REG_COUNT;
  const alignmentPad = preservePrevious && (preserveCount & 1) !== 0;
  if (preservePrevious) {
    if (alignmentPad) subImm(4, 8, ctx);
    for (let previous = 0; previous < preserveCount; previous++)
      pushReg(argRegister(previous), ctx);
  }

  const stackArgument = argIndex >= ARG_REG_COUNT;
  const destination = stackArgument ? CALL_CALL_R_RAX : argRegister(argIndex);
  const supported = lowerSourceCallArgument(destination, table, arg, ctx, expr);

  if (preservePrevious) {
    for (let previous = preserveCount - 1; previous >= 0; previous--)
      popReg(argRegister(previous), ctx);
    if (alignmentPad) addImm(4, 8, ctx);
  }
  if (!supported) return false;
  if (stackArgument)
    store(4, (argIndex - ARG_REG_COUNT) * 8, CALL_CALL_R_RAX, ctx);

  return userCallArguments(table, argumentsList, ctx, expr, argIndex + 1);
}

export function sourceUserCall(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const fi = resolveUserFunction(table, index, ctx);
  if (fi === -1) return false;
  const argumentsList = sourceCallArguments(table, index);
  if (argumentsList === undefined) {
    ctx.warnings.add(`source function call at byte ${table.starts[index]} uses a spread argument that is not a static array literal`);
    return false;
  }
  const argumentCount = argumentsList.length;
  if (argumentCount > MAX_FUNCTION_PARAM_COUNT) {
    ctx.warnings.add(`source function call at byte ${table.starts[index]} has too many arguments`);
    return false;
  }
  const parameterCount = ctx.funcParamCounts[fi] ?? 0;
  if (argumentCount !== parameterCount) {
    ctx.warnings.add(
      `source function call at byte ${table.starts[index]} expects ${parameterCount} arguments but got ${argumentCount}`,
    );
    return false;
  }
  // Function parameters do not have local object literals to establish their
  // shape. Infer each parameter's layout from the object arguments at call
  // sites, then use that shape while lowering property access in the body.
  const layoutStart = ctx.funcParamStarts[fi] ?? 0;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    const inferred = objectValueLayout(table, argumentsList[parameter], ctx);
    if (inferred >= 0) {
      const layoutIndex = layoutStart + parameter;
      const state = ctx.funcParamLayoutStates[layoutIndex] ?? 0;
      if (state === 0) {
        ctx.funcParamLayoutIds[layoutIndex] = inferred;
        ctx.funcParamLayoutStates[layoutIndex] = 1;
      } else if (state === 1 && ctx.funcParamLayoutIds[layoutIndex] !== inferred) {
        ctx.funcParamLayoutStates[layoutIndex] = 2;
      }
    }
  }

  const stackSize = stackArgumentAreaSize(argumentCount);
  if (stackSize > 0) subImm(4, stackSize, ctx);
  if (!userCallArguments(table, argumentsList, ctx, expr, 0)) {
    if (stackSize > 0) addImm(4, stackSize, ctx);
    ctx.warnings.add(`source function argument at byte ${table.starts[index]} cannot be lowered`);
    return false;
  }
  // Tag the target parameter so its indexed reads use the forwarded argv vector.
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    if (isBunArgv(table, argumentsList[parameter])) {
      const parameterId = ctx.funcParamNames[layoutStart + parameter];
      if (parameterId !== undefined) ctx.arrayVars[parameterId] = 2;
    }
  }
  recordCall(call(ctx), fi, ctx);
  if (stackSize > 0) addImm(4, stackSize, ctx);
  checkCallException(ctx);
  if (dest !== CALL_CALL_R_RAX) movReg(dest, CALL_CALL_R_RAX, ctx);
  return true;
}
export function sourceUserCall(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const fi = resolveUserFunction(table, index, ctx);
  if (fi === -1) return false;
  const argumentCount = siblingCount(table, table.nextSiblings[table.firstChildren[index]]);
  if (argumentCount > MAX_FUNCTION_PARAM_COUNT) {
    ctx.warnings.add(`source function call at byte ${table.starts[index]} has too many arguments`);
    return false;
  }
  const parameterCount = ctx.funcParamCounts[fi] ?? 0;
  if (argumentCount !== parameterCount) {
    ctx.warnings.add(
      `source function call at byte ${table.starts[index]} expects ${parameterCount} arguments but got ${argumentCount}`,
    );
    return false;
  }
  // Function parameters do not have local object literals to establish their
  // shape. Infer each parameter's layout from the object arguments at call
  // sites, then use that shape while lowering property access in the body.
  const layoutStart = ctx.funcParamStarts[fi] ?? 0;
  let argument = table.nextSiblings[table.firstChildren[index]];
  for (let parameter = 0; parameter < parameterCount && argument !== -1; parameter++) {
    const inferred = objectValueLayout(table, argument, ctx);
    if (inferred >= 0) {
      const layoutIndex = layoutStart + parameter;
      const state = ctx.funcParamLayoutStates[layoutIndex] ?? 0;
      if (state === 0) {
        ctx.funcParamLayoutIds[layoutIndex] = inferred;
        ctx.funcParamLayoutStates[layoutIndex] = 1;
      } else if (state === 1 && ctx.funcParamLayoutIds[layoutIndex] !== inferred) {
        ctx.funcParamLayoutStates[layoutIndex] = 2;
      }
    }
    argument = table.nextSiblings[argument];
  }

  const stackSize = stackArgumentAreaSize(argumentCount);
  if (stackSize > 0) subImm(4, stackSize, ctx);
  if (!userCallArguments(table, table.nextSiblings[table.firstChildren[index]], ctx, expr, 0)) {
    if (stackSize > 0) addImm(4, stackSize, ctx);
    ctx.warnings.add(`source function argument at byte ${table.starts[index]} cannot be lowered`);
    return false;
  }
  // Tag the target parameter so its indexed reads use the forwarded argv vector.
  argument = table.nextSiblings[table.firstChildren[index]];
  for (let parameter = 0; parameter < parameterCount && argument !== -1; parameter++) {
    if (isBunArgv(table, argument)) {
      const parameterId = ctx.funcParamNames[layoutStart + parameter];
      if (parameterId !== undefined) ctx.arrayVars[parameterId] = 2;
    }
    argument = table.nextSiblings[argument];
  }
  recordCall(call(ctx), fi, ctx);
  if (stackSize > 0) addImm(4, stackSize, ctx);
  checkCallException(ctx);
  if (dest !== CALL_CALL_R_RAX) movReg(dest, CALL_CALL_R_RAX, ctx);
  return true;
}

