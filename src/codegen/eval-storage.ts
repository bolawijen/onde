import { readNameLocation, writeNameLocation } from "../name";
import type { CompilerContext } from "./context";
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
  if (location?.kind === "global" && location.register !== undefined) return location.register;
  if (location) {
    loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
    return scratch;
  }
  return undefined;
}

