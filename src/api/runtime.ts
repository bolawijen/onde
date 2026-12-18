import type { CompilerContext } from "../codegen/context";
import { registerBufferById } from "../codegen/tables";

export const ARRAY_BUFFER_KIND = 3;
export const DATA_VIEW_KIND = 4;
export const MAP_KIND = 5;
export const SET_KIND = 6;
export const TEXT_ENCODER_KIND = 7;
export const BYTE_ARRAY_KIND = 1;

export function clearApiResult(ctx: CompilerContext): void {
  ctx.apiResultKind = 0;
  ctx.apiResultBufferSize = 0;
  ctx.apiResultSigned = 0;
  ctx.apiResultLength = 0;
}

export function setApiResult(
  ctx: CompilerContext, kind: number, bufferSize = 0, signed = false, length = 0,
): void {
  ctx.apiResultKind = kind;
  ctx.apiResultBufferSize = bufferSize;
  ctx.apiResultSigned = signed ? 1 : 0;
  ctx.apiResultLength = length;
}

export function registerApiResultById(nameId: number, ctx: CompilerContext): boolean {
  const kind = ctx.apiResultKind;
  if (nameId < 0 || kind === 0) {
    clearApiResult(ctx);
    return false;
  }
  if (ctx.apiResultBufferSize > 0)
    registerBufferById(nameId, ctx.apiResultBufferSize, ctx.apiResultSigned === 1,
      ctx.apiResultLength, ctx);
  ctx.arrayVars[nameId] = kind;
  clearApiResult(ctx);
  return true;
}

export function apiModuleForKind(kind: number): string | undefined {
  switch (kind) {
    case ARRAY_BUFFER_KIND: return "ArrayBuffer";
    case DATA_VIEW_KIND: return "DataView";
    case MAP_KIND: return "Map";
    case SET_KIND: return "Set";
    case TEXT_ENCODER_KIND: return "TextEncoder";
    default: return undefined;
  }
}
