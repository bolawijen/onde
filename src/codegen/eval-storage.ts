import { readIntern, readNameLocation, readNumericConstant, writeNameLocation } from "../name";
import { writeU32 } from "./args";
import type { AstTable } from "../parser/ast";
import { astText, astNameId } from "./ast-text";
import { addImm, movImm, subImm } from "./control-flow";
import type { CompilerContext } from "./context";
import { setIntegerVariable } from "./eval-integers";
import { loadNameLocation, storeNameLocation } from "./local-storage";

const R_R10 = 10;

export function variableDestination(nameId: number, ctx: CompilerContext): number | undefined {
  const location = writeNameLocation(nameId, ctx);
  if (location?.kind === "local") return R_R10;
  return location?.kind === "global" ? location.register ?? R_R10 : undefined;
}

export function assignmentDestination(nameId: number, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(nameId, ctx);
  if (location?.kind === "global") return location.register ?? R_R10;
  return location?.kind === "local" ? R_R10 : variableDestination(nameId, ctx);
}

export function commitVariableDestination(nameId: number, source: number, ctx: CompilerContext): void {
  const location = readNameLocation(nameId, ctx);
  if (location) storeNameLocation(location, source, ctx.functionFrame ?? undefined, ctx);
}

export function loadVariableDestination(nameId: number, destination: number, ctx: CompilerContext): void {
  const location = readNameLocation(nameId, ctx);
  if (location) loadNameLocation(destination, location, ctx.functionFrame ?? undefined, ctx);
}

export function nameValueRegister(nameId: number, scratch: number, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(nameId, ctx);
  if (location?.kind === "global" && location.register !== undefined && ctx.functionFrame === undefined)
    return location.register;
  if (location) {
    loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
    return scratch;
  }
  const constant = readNumericConstant(nameId, ctx);
  if (constant !== undefined && Number.isSafeInteger(constant)) {
    movImm(scratch, constant, ctx);
    return scratch;
  }
  return undefined;
}


export function tableNameDestination(table: AstTable, left: number, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(astNameId(table, left, ctx), ctx);
  return location ? R_R10 : undefined;
}

export function loadTableName(table: AstTable, left: number, destination: number, ctx: CompilerContext): void {
  const location = readNameLocation(astNameId(table, left, ctx), ctx);
  if (location) loadNameLocation(destination, location, ctx.functionFrame ?? undefined, ctx);
}

export function storeTableName(table: AstTable, left: number, source: number, ctx: CompilerContext): void {
  const location = readNameLocation(astNameId(table, left, ctx), ctx);
  if (location) storeNameLocation(location, source, ctx.functionFrame ?? undefined, ctx);
}

export function storeNameValue(nameId: number, source: number, ctx: CompilerContext): boolean {
  const location = readNameLocation(nameId, ctx);
  if (!location) return false;
  storeNameLocation(location, source, ctx.functionFrame ?? undefined, ctx);
  writeU32(ctx.stringVals, nameId, 0);
  return true;
}

export function updateNameByOne(nameId: number, increment: boolean, ctx: CompilerContext): boolean {
  // Undefined has no numeric update representation in the current value ABI.
  // Reject before loading its zero placeholder or emitting arithmetic.
  if (ctx.undefinedVars[nameId] === 1) return false;
  const location = readNameLocation(nameId, ctx);
  if (!location) return false;
  const reg = location.kind === "global" && location.register !== undefined ? location.register : R_R10;
  if (location.kind === "global" && location.register !== undefined) {
    // The cached global register already contains the current value.
  } else loadNameLocation(reg, location, ctx.functionFrame ?? undefined, ctx);
  if (increment) addImm(reg, 1, ctx);
  else subImm(reg, 1, ctx);
  storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
  // Numeric update expressions produce a number regardless of whether the
  // previous binding was boolean, null, or undefined. Clear stale primitive
  // tags before later typeof/property analysis observes the binding.
  writeU32(ctx.stringVals, nameId, 0);
  (ctx.stringVals as unknown as Record<number, number>)[nameId] = 0;
  ctx.runtimeStringVars[nameId] = 0;
  ctx.booleanVars[nameId] = 0;
  ctx.undefinedVars[nameId] = 0;
  ctx.nullVars[nameId] = 0;
  ctx.floatVars[nameId] = 0;
  setIntegerVariable(ctx, nameId, true);
  return true;
}
