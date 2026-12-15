/**
 * Stable rbp-relative stack-frame layout shared by locals and allocator spills.
 *
 * Slot zero is always the first eight-byte slot below rbp. Local slots are
 * laid out before spill slots; the complete frame is rounded up to the ABI
 * stack-alignment boundary.
 */

export type FunctionFrameLayout = {
  localSlots: number;
  spillSlots: number;
  slotCount: number;
  frameSize: number;
};

function assertSlotCount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0)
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
  if (!Number.isSafeInteger(slotCount) || slotCount > Math.floor(Number.MAX_SAFE_INTEGER / 8))
    throw new RangeError("function frame is too large");
  const rawSize = slotCount * 8;
  const frameSize = Math.ceil(rawSize / 16) * 16;
  return { localSlots, spillSlots, slotCount, frameSize };
}

/** Return the negative rbp-relative displacement for a zero-based frame slot. */
export function frameSlotOffset(slot: number, frameSize: number): number {
  if (!Number.isSafeInteger(slot) || slot < 0)
    throw new RangeError(`invalid frame slot: ${slot}`);
  if (!Number.isSafeInteger(frameSize) || frameSize < 0 || frameSize % 16 !== 0)
    throw new RangeError(`invalid function frame size: ${frameSize}`);
  const offset = -8 * (slot + 1);
  if (-offset > frameSize)
    throw new RangeError(`frame slot ${slot} exceeds frame size ${frameSize}`);
  return offset;
}

/** Resolve a local slot, keeping it disjoint from allocator spill slots. */
export function localFrameOffset(layout: FunctionFrameLayout, slot: number): number {
  if (!Number.isSafeInteger(slot) || slot < 0 || slot >= layout.localSlots)
    throw new RangeError(`invalid local slot: ${slot}`);
  return frameSlotOffset(slot, layout.frameSize);
}

/** Resolve a spill slot after the local-slot range. */
export function spillFrameSlotOffset(layout: FunctionFrameLayout, slot: number): number {
  if (!Number.isSafeInteger(slot) || slot < 0 || slot >= layout.spillSlots)
    throw new RangeError(`invalid spill slot: ${slot}`);
  return frameSlotOffset(layout.localSlots + slot, layout.frameSize);
}
