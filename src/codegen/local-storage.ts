import type { CompilerContext } from "./context";
import { load, store } from "./control-flow";
import { localFrameOffset, type FunctionFrameLayout } from "./frame-layout";

/** Load a function-local stack slot into a general-purpose register. */
export function loadLocalSlot(
  destination: number,
  slot: number,
  frame: FunctionFrameLayout,
  ctx: CompilerContext,
): void {
  load(destination, 5, localFrameOffset(frame, slot), ctx);
}

/** Store a general-purpose register into a function-local stack slot. */
export function storeLocalSlot(
  slot: number,
  source: number,
  frame: FunctionFrameLayout,
  ctx: CompilerContext,
): void {
  store(5, localFrameOffset(frame, slot), source, ctx);
}
