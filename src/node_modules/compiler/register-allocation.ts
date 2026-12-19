/**
 * Function-local virtual register allocation.
 *
 * This module is deliberately independent of x86 byte emission: lowering must
 * first produce virtual-register use/def records and a CFG. Physical register
 * numbers are assigned only after liveness is known. Until the emitter consumes
 * this result, the legacy direct-register path remains unchanged.
 */

import { frameSlotOffset, FUNCTION_SAVED_REGISTER_SLOTS } from "./frame-layout";

export type VirtualRegister = number;

export type RegisterInstruction = {
  uses: readonly VirtualRegister[];
  defs: readonly VirtualRegister[];
};

export type RegisterBlock = {
  id: number;
  instructions: readonly RegisterInstruction[];
  successors: readonly number[];
};

export type LiveBlock = {
  liveIn: Set<VirtualRegister>;
  liveOut: Set<VirtualRegister>;
};

export type LiveInterval = {
  value: VirtualRegister;
  start: number;
  end: number;
};

export type RegisterAllocation = {
  registers: Map<VirtualRegister, number>;
  spillSlots: Map<VirtualRegister, number>;
  intervals: Map<VirtualRegister, LiveInterval>;
  frameSpillSlots: number;
};

export const SYSV_CALLEE_SAVED_ALLOCATABLE = [3, 12, 13, 14, 15] as const;

function assertVirtualRegister(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`invalid virtual register: ${value}`);
}

function validateBlocks(blocks: readonly RegisterBlock[]): Map<number, RegisterBlock> {
  const byId = new Map<number, RegisterBlock>();
  for (const block of blocks) {
    if (!Number.isSafeInteger(block.id) || block.id < 0 || byId.has(block.id))
      throw new RangeError(`invalid or duplicate basic block id: ${block.id}`);
    byId.set(block.id, block);
    for (const instruction of block.instructions) {
      for (const value of instruction.uses) assertVirtualRegister(value);
      for (const value of instruction.defs) assertVirtualRegister(value);
    }
  }
  for (const block of blocks)
    for (const successor of block.successors)
      if (!byId.has(successor)) throw new RangeError(`unknown CFG successor block: ${successor}`);
  return byId;
}

/** Backward fixed-point liveness over the complete control-flow graph. */
export function analyzeLiveness(blocks: readonly RegisterBlock[]): Map<number, LiveBlock> {
  const byId = validateBlocks(blocks);
  const facts = new Map<number, LiveBlock>();
  const blockUse = new Map<number, Set<number>>();
  const blockDef = new Map<number, Set<number>>();
  for (const block of blocks) {
    const use = new Set<number>();
    const def = new Set<number>();
    for (const instruction of block.instructions) {
      for (const value of instruction.uses) if (!def.has(value)) use.add(value);
      for (const value of instruction.defs) def.add(value);
    }
    blockUse.set(block.id, use);
    blockDef.set(block.id, def);
    facts.set(block.id, { liveIn: new Set(), liveOut: new Set() });
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = blocks.length - 1; i >= 0; i--) {
      const block = blocks[i];
      const fact = facts.get(block.id)!;
      const nextOut = new Set<number>();
      for (const successor of block.successors)
        for (const value of facts.get(successor)!.liveIn) nextOut.add(value);
      const nextIn = new Set(blockUse.get(block.id)!);
      for (const value of nextOut)
        if (!blockDef.get(block.id)!.has(value)) nextIn.add(value);
      if (!sameSet(fact.liveOut, nextOut) || !sameSet(fact.liveIn, nextIn)) {
        fact.liveOut = nextOut;
        fact.liveIn = nextIn;
        changed = true;
      }
    }
  }
  return facts;
}

function sameSet(left: Set<number>, right: Set<number>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) if (!right.has(value)) return false;
  return true;
}

function touchInterval(
  intervals: Map<VirtualRegister, LiveInterval>, value: number, at: number,
): void {
  let interval = intervals.get(value);
  if (!interval) {
    interval = { value, start: at, end: at };
    intervals.set(value, interval);
  } else {
    interval.start = at < interval.start ? at : interval.start;
    interval.end = Math.max(interval.end, at);
  }
}

function intervalMap(intervals: LiveInterval[]): Map<VirtualRegister, LiveInterval> {
  const result = new Map<VirtualRegister, LiveInterval>();
  for (const interval of intervals) result.set(interval.value, interval);
  return result;
}

function compareIntervals(left: LiveInterval, right: LiveInterval): number {
  if (left.start !== right.start) return left.start - right.start;
  if (left.end !== right.end) return left.end - right.end;
  return left.value - right.value;
}

function sortIntervals(intervals: LiveInterval[]): void {
  for (let index = 1; index < intervals.length; index++) {
    const value = intervals[index];
    let position = index;
    while (position > 0 && compareIntervals(intervals[position - 1], value) > 0) {
      intervals[position] = intervals[position - 1];
      position--;
    }
    intervals[position] = value;
  }
}

/**
 * Build conservative linear intervals in deterministic block order.
 * Values live across a CFG edge span the whole source/target block range;
 * this safely handles loops and joins, though it may retain values longer
 * than an eventual split-interval allocator.
 */
export function buildLiveIntervals(
  blocks: readonly RegisterBlock[],
  liveness = analyzeLiveness(blocks),
): Map<VirtualRegister, LiveInterval> {
  const intervals = new Map<VirtualRegister, LiveInterval>();
  let position = 0;
  for (const block of blocks) {
    const blockStart = position;
    const fact = liveness.get(block.id);
    if (!fact) throw new RangeError(`missing liveness for block: ${block.id}`);
    for (const value of fact.liveIn) touchInterval(intervals, value, blockStart);
    for (const instruction of block.instructions) {
      for (const value of instruction.uses) touchInterval(intervals, value, position);
      for (const value of instruction.defs) touchInterval(intervals, value, position);
      position++;
    }
    const blockEnd = Math.max(blockStart, position - 1);
    for (const value of fact.liveOut) touchInterval(intervals, value, blockEnd);
    position++;
  }
  return intervals;
}

function validateRegisterPool(registers: readonly number[]): void {
  const seen = new Set<number>();
  for (const register of registers) {
    if (!Number.isInteger(register) || register < 0 || register > 15)
      throw new RangeError(`invalid physical register: ${register}`);
    if (seen.has(register)) throw new RangeError(`duplicate physical register: ${register}`);
    if (register === 4 || register === 5 || register === 10 || register === 11 ||
        register === 0 || register === 1 || register === 2 || register === 6 ||
        register === 7 || register === 8 || register === 9)
      throw new RangeError(`reserved physical register: ${register}`);
    seen.add(register);
  }
}

/** Linear scan with stable whole-interval homes and unique spill slots. */
export function allocateLinearScan(
  intervals: Iterable<LiveInterval>,
  physicalRegisters: readonly number[] = SYSV_CALLEE_SAVED_ALLOCATABLE,
): RegisterAllocation {
  validateRegisterPool(physicalRegisters);
  const ordered: LiveInterval[] = [];
  for (const interval of intervals) ordered.push(interval);
  sortIntervals(ordered);
  const seenValues = new Set<number>();
  for (const interval of ordered) {
    if (!Number.isSafeInteger(interval.value) || interval.value < 0 ||
        !Number.isSafeInteger(interval.start) || !Number.isSafeInteger(interval.end) ||
        interval.start < 0 || interval.end < interval.start)
      throw new RangeError(`invalid live interval for virtual register ${interval.value}`);
    if (seenValues.has(interval.value))
      throw new RangeError(`duplicate live interval for virtual register ${interval.value}`);
    seenValues.add(interval.value);
  }
  const registers = new Map<number, number>();
  const spillSlots = new Map<number, number>();
  const active: LiveInterval[] = [];
  let nextSpillSlot = 0;

  for (const current of ordered) {
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].end < current.start) active.splice(i, 1);
    }
    sortIntervals(active);

    const occupied = new Set<number>();
    for (const interval of active) occupied.add(registers.get(interval.value)!);
    let free: number | undefined;
    for (const register of physicalRegisters) {
      if (!occupied.has(register)) { free = register; break; }
    }
    if (free !== undefined) {
      registers.set(current.value, free);
      active.push(current);
      continue;
    }

    // Keep the shorter-lived value in a register when it ends before the
    // active interval with the farthest end. The evicted value is assigned a
    // single spill home for its entire interval, so this needs no split-range
    // transitions: every use still has one stable location.
    let farthestIndex = -1;
    for (let i = 0; i < active.length; i++) {
      if (farthestIndex === -1 || active[i].end > active[farthestIndex].end)
        farthestIndex = i;
    }
    const farthest = farthestIndex < 0 ? undefined : active[farthestIndex];
    if (farthest && farthest.end > current.end) {
      const register = registers.get(farthest.value)!;
      registers.delete(farthest.value);
      if (!spillSlots.has(farthest.value)) spillSlots.set(farthest.value, nextSpillSlot++);
      active.splice(farthestIndex, 1);
      registers.set(current.value, register);
      active.push(current);
    } else {
      if (!spillSlots.has(current.value)) spillSlots.set(current.value, nextSpillSlot++);
    }
  }

  return {
    registers,
    spillSlots,
    intervals: intervalMap(ordered),
    frameSpillSlots: nextSpillSlot,
  };
}

/** Validate a stack-frame spill slot before encoding its rbp-relative address. */
export function spillFrameOffset(slot: number, frameSize: number, localSlots = 0): number {
  if (!Number.isSafeInteger(slot) || slot < 0)
    throw new RangeError(`invalid spill slot: ${slot}`);
  if (!Number.isSafeInteger(localSlots) || localSlots < 0)
    throw new RangeError(`invalid local slot count: ${localSlots}`);
  if (!Number.isSafeInteger(frameSize) || frameSize < 0 || frameSize % 16 !== 0)
    throw new RangeError(`invalid spill frame size: ${frameSize}`);
  return frameSlotOffset(FUNCTION_SAVED_REGISTER_SLOTS + localSlots + slot, frameSize);
}
