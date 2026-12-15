import type { CompilerContext } from "./context";
import { readInternText } from "../name";
import { addImm, load, movReg, popReg, pushReg, store, subImm } from "./control-flow";
import { movPatch } from "./patch";
import { localFrameOffset } from "./frame-layout";
import type { FunctionFrameLayout } from "./frame-layout";

type NameLocation =
  | { kind: "local"; slot: number }
  | { kind: "global"; offset: number; register?: number };

const FRAME_POINTER = 5;
const STACK_POINTER = 4;
const SAVED_REGISTERS = [3, 12, 13, 14, 15] as const;

/**
 * Emit the canonical x86-64 function prologue.
 *
 * rbp is established before saving the five remaining callee-saved registers,
 * so local slot zero is always [rbp - 48]. The frame allocation is patched in
 * from the completed local/spill layout by the caller.
 */
export function compileFunctionFramePrologue(
  frame: FunctionFrameLayout,
  ctx: CompilerContext,
): void {
  pushReg(FRAME_POINTER, ctx);
  movReg(FRAME_POINTER, STACK_POINTER, ctx);
  for (const register of SAVED_REGISTERS) pushReg(register, ctx);
  if (frame.stackAllocationSize > 0)
    subImm(STACK_POINTER, frame.stackAllocationSize, ctx);
}

/** Restore the stack and callee-saved registers in the exact reverse order. */
export function compileFunctionFrameEpilogue(
  frame: FunctionFrameLayout,
  ctx: CompilerContext,
): void {
  if (frame.stackAllocationSize > 0)
    addImm(STACK_POINTER, frame.stackAllocationSize, ctx);
  for (let i = SAVED_REGISTERS.length - 1; i >= 0; i--)
    popReg(SAVED_REGISTERS[i], ctx);
  popReg(FRAME_POINTER, ctx);
}

/** Load a function-local stack slot into a general-purpose register. */
export function loadLocalSlot(
  destination: number,
  slot: number,
  frame: FunctionFrameLayout,
  ctx: CompilerContext,
): void {
  load(destination, FRAME_POINTER, localFrameOffset(frame, slot), ctx);
}

/** Store a general-purpose register into a function-local stack slot. */
export function storeLocalSlot(
  slot: number,
  source: number,
  frame: FunctionFrameLayout,
  ctx: CompilerContext,
): void {
  store(FRAME_POINTER, localFrameOffset(frame, slot), source, ctx);
}

/** Read a canonical binding location into a scratch register. */
export function loadNameLocation(
  destination: number,
  location: NameLocation,
  frame: FunctionFrameLayout | undefined,
  ctx: CompilerContext,
): void {
  if (location.kind === "global") {
    const scratch = destination === 10 ? 11 : 10;
    movPatch(scratch, location.offset, ctx);
    load(destination, scratch, 0, ctx);
    return;
  }
  const activeFrame = frame ?? ctx.functionFrame ?? undefined;
  if (!activeFrame) throw new Error("local name load requires an active function frame");
  loadLocalSlot(destination, location.slot, activeFrame, ctx);
}

/** Write a register value back to a canonical binding location. */
export function storeNameLocation(
  location: NameLocation,
  source: number,
  frame: FunctionFrameLayout | undefined,
  ctx: CompilerContext,
): void {
  if (location.kind === "global") {
    const scratch = source === 10 ? 11 : 10;
    movPatch(scratch, location.offset, ctx);
    store(scratch, 0, source, ctx);
    if (location.register !== undefined && location.register !== source)
      movReg(location.register, source, ctx);
    return;
  }
  const activeFrame = frame ?? ctx.functionFrame ?? undefined;
  if (!activeFrame) throw new Error("local name store requires an active function frame");
  if (location.slot >= activeFrame.localSlots) {
    const functionName = ctx.activeFunction >= 0
      ? readInternText(ctx.funcNames[ctx.activeFunction], ctx) ?? "<unknown>"
      : "<module>";
    const allocated = ctx.localNames?.map((id) => readInternText(id, ctx) ?? String(id)).join(", ") ?? "";
    throw new RangeError(
      `local slot ${location.slot} exceeds frame capacity ${activeFrame.localSlots} in function "${functionName}" (params=${ctx.funcParamCounts[ctx.activeFunction] ?? 0}, scanned=${ctx.funcLocalCounts[ctx.activeFunction] ?? 0}); allocated=[${allocated}]`,
    );
  }
  storeLocalSlot(location.slot, source, activeFrame, ctx);
}
