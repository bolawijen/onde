import { expect, test } from "bun:test";
import {
  allocateLinearScan, allocationRegister, allocationSpillSlot,
  spillFrameOffset, SYSV_CALLEE_SAVED_ALLOCATABLE,
  type LiveIntervalTable, type RegisterProgram,
} from "../../../node_modules/codegen/register-allocation";
import { analyzeLiveness } from "../../../node_modules/codegen/register-liveness";
import { buildLiveIntervals } from "../../../node_modules/codegen/register-intervals";
import { cloneAllocation } from "../../../node_modules/codegen/checkpoint-clones";
import { createContext } from "../../../node_modules/codegen/context";
import { createFunctionFrameLayout, spillFrameSlotOffset } from "../../../node_modules/codegen/frame-layout";

function intervals(values: number[], start: number, end: number): LiveIntervalTable {
  return { values, starts: values.map(() => start), ends: values.map(() => end) };
}

function liveValue(
  table: ReturnType<typeof analyzeLiveness>, blockId: number, value: number, output: boolean,
): boolean {
  const block = table.blockIds.indexOf(blockId);
  const offsets = output ? table.liveOutOffsets : table.liveInOffsets;
  const values = output ? table.liveOutValues : table.liveInValues;
  return values.slice(offsets[block], offsets[block + 1]).includes(value);
}

test("6, 7, 8, 16, and 100 simultaneously-live locals allocate or spill", () => {
  for (const count of [6, 7, 8, 16, 100]) {
    const values = Array.from({ length: count }, (_, value) => value);
    const allocation = allocateLinearScan(intervals(values, 0, 20));
    expect(allocation.registerNumbers.length).toBe(Math.min(count, 5));
    expect(allocation.spillValues.length).toBe(Math.max(0, count - 5));
  }
});

test("virtual locals are unlimited and overlapping values spill to unique slots", () => {
  const values = Array.from({ length: 100 }, (_, value) => value);
  const allocation = allocateLinearScan(intervals(values, 0, 10));
  expect(allocation.registerNumbers.length).toBe(5);
  expect(allocation.spillValues.length).toBe(95);
  expect(new Set(allocation.spillSlots).size).toBe(95);
  expect(allocation.frameSpillSlots).toBe(95);
  expect(allocation.spillValues.length).toBe(allocation.spillSlots.length);
});

test("dead virtual values release physical registers for reuse", () => {
  const allocation = allocateLinearScan({
    values: [1, 2, 3], starts: [0, 3, 6], ends: [2, 5, 8],
  });
  expect(allocationRegister(allocation, 1)).toBe(allocationRegister(allocation, 2));
  expect(allocationRegister(allocation, 2)).toBe(allocationRegister(allocation, 3));
  expect(allocation.spillValues.length).toBe(0);
});

test("liveness reaches a fixed point across branches and loop backedges using SoA operands", () => {
  const program: RegisterProgram = {
    blockIds: [0, 1, 2, 3, 4],
    blockInstructionOffsets: [0, 1, 2, 3, 4, 5],
    blockSuccessorOffsets: [0, 2, 3, 4, 6, 6],
    successors: [1, 2, 3, 3, 1, 4],
    instructionUseOffsets: [0, 0, 1, 2, 3, 4],
    uses: [7, 7, 8, 7],
    instructionDefOffsets: [0, 1, 2, 2, 2, 2],
    defs: [7, 8],
  };
  const live = analyzeLiveness(program);
  const intervals = buildLiveIntervals(program, live);
  expect(liveValue(live, 1, 7, false)).toBe(true);
  expect(liveValue(live, 3, 8, false)).toBe(true);
  expect(liveValue(live, 1, 8, true)).toBe(true);
  const row = intervals.values.indexOf(7);
  expect(intervals.ends[row]).toBeGreaterThan(intervals.starts[row]);
});

test("SoA offset validation rejects misaligned operand ranges", () => {
  const invalidProgram: RegisterProgram = {
    blockIds: [0], blockInstructionOffsets: [0, 2],
    blockSuccessorOffsets: [0, 0], successors: [],
    instructionUseOffsets: [0, 2, 1], uses: [1],
    instructionDefOffsets: [0, 0, 0], defs: [],
  };
  expect(() => analyzeLiveness(invalidProgram)).toThrow(
    "invalid register program instruction use offsets",
  );
});

test("System V allocation excludes frame pointer and caller scratch registers", () => {
  expect(SYSV_CALLEE_SAVED_ALLOCATABLE).toEqual([3, 12, 13, 14, 15]);
  expect(() => allocateLinearScan(intervals([0], 0, 1), [5])).toThrow("reserved physical register: 5");
  expect(() => allocateLinearScan(intervals([0], 0, 1), [10])).toThrow("reserved physical register: 10");
});

test("allocator rejects duplicate virtual interval identities", () => {
  expect(() => allocateLinearScan({ values: [4, 4], starts: [0, 3], ends: [2, 5] }))
    .toThrow("duplicate live interval for virtual register 4");
});

test("spill frame offsets reject invalid ownership and out-of-frame slots", () => {
  expect(spillFrameOffset(0, 48)).toBe(-48);
  expect(spillFrameOffset(0, 64, 1)).toBe(-56);
  expect(spillFrameOffset(1, 64, 1)).toBe(-64);
  expect(() => spillFrameOffset(-1, 64)).toThrow("invalid spill slot");
  expect(() => spillFrameOffset(2, 64, 1)).toThrow("exceeds frame size");
  expect(() => spillFrameOffset(0, 10)).toThrow("invalid spill frame size");
  expect(() => spillFrameOffset(0, 64, -1)).toThrow("invalid local slot count");
});

test("shorter intervals evict the farthest-ending active value", () => {
  const allocation = allocateLinearScan({
    values: [0, 1, 2, 3, 4, 5],
    starts: [0, 0, 0, 0, 0, 1],
    ends: [100, 100, 100, 100, 100, 2],
  });
  expect(allocationRegister(allocation, 5)).toBeDefined();
  expect(allocation.registerValues.length).toBe(5);
  expect(allocation.spillValues.length).toBe(1);
  expect(allocation.spillValues).toContain(0);
  expect(allocationRegister(allocation, 0)).toBeUndefined();
  expect(allocationSpillSlot(allocation, 0)).toBe(0);
});

test("spill offsets account for the control-flow range before spills", () => {
  const allocation = allocateLinearScan(intervals(
    Array.from({ length: 9 }, (_, value) => value), 0, 10,
  ));
  const ctx = createContext();
  createFunctionFrameLayout(2, allocation.frameSpillSlots, 3, ctx);
  expect(allocation.frameSpillSlots).toBe(4);
  expect(spillFrameOffset(0, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount,
    ctx.functionFrameControlFlowSlotCount)).toBe(spillFrameSlotOffset(0, ctx));
  expect(spillFrameOffset(3, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount,
    ctx.functionFrameControlFlowSlotCount)).toBe(spillFrameSlotOffset(3, ctx));
  expect(() => spillFrameOffset(0, ctx.functionFrameSize,
    ctx.functionFrameLocalSlotCount, -1)).toThrow("invalid control-flow slot count");
});

test("allocation, interval, and liveness columns remain index-aligned", () => {
  const allocation = allocateLinearScan({ values: [8, 3], starts: [0, 1], ends: [2, 3] });
  expect(allocation.intervalValues.length).toBe(allocation.intervalStarts.length);
  expect(allocation.intervalValues.length).toBe(allocation.intervalEnds.length);
  expect(allocation.registerValues.length).toBe(allocation.registerNumbers.length);
  expect(allocation.spillValues.length).toBe(allocation.spillSlots.length);
});

test("checkpoint clones every allocation column independently", () => {
  const allocation = allocateLinearScan({ values: [10, 2], starts: [0, 1], ends: [3, 4] });
  const snapshot = cloneAllocation(allocation);
  snapshot.registerValues[0] = 999;
  snapshot.spillValues[0] = 999;
  snapshot.intervalStarts[0] = 999;
  expect(allocation.registerValues.includes(999)).toBe(false);
  expect(allocation.spillValues.includes(999)).toBe(false);
  expect(allocation.intervalStarts.includes(999)).toBe(false);
});
