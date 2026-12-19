/**
 * Stable rbp-relative stack-frame layout shared by locals and allocator spills.
 *
 * Slot zero is always the first eight-byte slot below rbp. Local slots are
 * laid out before spill slots; the complete frame is rounded up to the ABI
 * stack-alignment boundary.
 */

export const FUNCTION_SAVED_REGISTER_SLOTS = 5;
const MAX_SAFE_FRAME_SLOTS = 1_125_899_906_842_623;

export type FunctionFrameLayout = {
  localSlots: number;
  spillSlots: number;
  slotCount: number;
  /** Total rbp-relative frame depth, including the five saved-register slots. */
  frameSize: number;
  /** Bytes to subtract from rsp after saving rbx and r12-r15. */
  stackAllocationSize: number;
};

function assertSlotCount(value: number, label: string): void {
  if (value < 0 || value > MAX_SAFE_FRAME_SLOTS || value % 1 !== 0)
    throw new RangeError(`invalid ${label} slot count: ${value}`);
}

/** Build a frame with stable local/spill ranges and 16-byte stack alignment. */
export function createFunctionFrameLayout(
  localSlots: number,
  spillSlots: number,
): FunctionFrameLayout {
  assertSlotCount(localSlots, "local");
  assertSlotCount(spillSlots, "spill");
  const slotCount = localSlots + spillSlots;
  if (FUNCTION_SAVED_REGISTER_SLOTS + slotCount > MAX_SAFE_FRAME_SLOTS ||
      (FUNCTION_SAVED_REGISTER_SLOTS + slotCount) % 1 !== 0)
    throw new RangeError("function frame is too large");

  // Function entry has rsp % 16 == 8. push rbp aligns it; saving five
  // callee-saved registers moves it back to 8. The remaining allocation must
  // therefore be 8 mod 16 so rsp is aligned before every call.
  const unalignedFrameSize = (FUNCTION_SAVED_REGISTER_SLOTS + slotCount) * 8;
  const frameSize = unalignedFrameSize + (16 - unalignedFrameSize % 16) % 16;
  const stackAllocationSize = frameSize - FUNCTION_SAVED_REGISTER_SLOTS * 8;
  // sub rsp, imm32 sign-extends its immediate. Reject frames that cannot be
  // represented instead of silently emitting a negative/wrapped allocation.
  if (stackAllocationSize > 0x7fffffff)
    throw new RangeError("function frame stack allocation exceeds signed 32-bit immediate");
  return {
    localSlots,
    spillSlots,
    slotCount,
    frameSize,
    stackAllocationSize,
  };
}

/** Return the negative rbp-relative displacement for a zero-based frame slot. */
export function frameSlotOffset(slot: number, frameSize: number): number {
  if (slot < 0 || slot > MAX_SAFE_FRAME_SLOTS || slot % 1 !== 0)
    throw new RangeError(`invalid frame slot: ${slot}`);
  if (frameSize < 0 || frameSize > MAX_SAFE_FRAME_SLOTS * 8 || frameSize % 16 !== 0)
    throw new RangeError(`invalid function frame size: ${frameSize}`);
  const offset = -8 * (slot + 1);
  if (-offset > frameSize)
    throw new RangeError(`frame slot ${slot} exceeds frame size ${frameSize}`);
  return offset;
}

/** Resolve a local slot, keeping it disjoint from allocator spill slots. */
export function localFrameOffset(layout: FunctionFrameLayout, slot: number): number {
  if (slot < 0 || slot >= layout.localSlots || slot % 1 !== 0)
    throw new RangeError(`invalid local slot: ${slot}`);
  return frameSlotOffset(FUNCTION_SAVED_REGISTER_SLOTS + slot, layout.frameSize);
}

/** Resolve a spill slot after the local-slot range. */
export function spillFrameSlotOffset(layout: FunctionFrameLayout, slot: number): number {
  if (slot < 0 || slot >= layout.spillSlots || slot % 1 !== 0)
    throw new RangeError(`invalid spill slot: ${slot}`);
  return frameSlotOffset(FUNCTION_SAVED_REGISTER_SLOTS + layout.localSlots + slot, layout.frameSize);
}
