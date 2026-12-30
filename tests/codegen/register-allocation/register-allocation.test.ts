import { expect, test } from "bun:test";
import {
  allocateLinearScan,
  analyzeLiveness,
  buildLiveIntervals,
  spillFrameOffset,
  SYSV_CALLEE_SAVED_ALLOCATABLE,
  type RegisterProgram,
} from "../../../node_modules/codegen/register-allocation";
import { createContext } from "../../../node_modules/codegen/context";
import { createFunctionFrameLayout, spillFrameSlotOffset } from "../../../node_modules/codegen/frame-layout";

test("6, 7, 8, 16, and 100 simultaneously-live locals allocate or spill", () => {
  for (const count of [6, 7, 8, 16, 100]) {
    const intervals = Array.from({ length: count }, (_, value) => ({
      value, start: 0, end: 20,
    }));
    const allocation = allocateLinearScan(intervals);
    expect(allocation.registers.size).toBe(Math.min(count, 5));
    expect(allocation.spillSlots.size).toBe(Math.max(0, count - 5));
  }
});

test("virtual locals are unlimited and overlapping values spill to unique slots", () => {
  const intervals = Array.from({ length: 100 }, (_, value) => ({
    value, start: 0, end: 10,
  }));
  const allocation = allocateLinearScan(intervals);

  expect(allocation.registers.size).toBe(5);
  expect(allocation.spillSlots.size).toBe(95);
  expect(new Set(allocation.spillSlots.values()).size).toBe(95);
  expect(allocation.frameSpillSlots).toBe(95);
});

test("dead virtual values release physical registers for reuse", () => {
  const allocation = allocateLinearScan([
    { value: 1, start: 0, end: 2 },
    { value: 2, start: 3, end: 5 },
    { value: 3, start: 6, end: 8 },
  ]);

  expect(allocation.registers.get(1)).toBe(allocation.registers.get(2));
  expect(allocation.registers.get(2)).toBe(allocation.registers.get(3));
  expect(allocation.spillSlots.size).toBe(0);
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

  expect(live.get(1)!.liveIn.has(7)).toBe(true);
  expect(live.get(3)!.liveIn.has(8)).toBe(true);
  expect(live.get(1)!.liveOut.has(8)).toBe(true);
  expect(intervals.get(7)!.end).toBeGreaterThan(intervals.get(7)!.start);
});

test("SoA offset validation rejects misaligned operand ranges", () => {
  const invalidProgram: RegisterProgram = {
    blockIds: [0],
    blockInstructionOffsets: [0, 2],
    blockSuccessorOffsets: [0, 0],
    successors: [],
    instructionUseOffsets: [0, 2, 1],
    uses: [1],
    instructionDefOffsets: [0, 0, 0],
    defs: [],
  };
  expect(() => analyzeLiveness(invalidProgram)).toThrow(
    "invalid register program instruction use offsets",
  );
});

test("System V allocation excludes frame pointer and caller scratch registers", () => {
  expect(SYSV_CALLEE_SAVED_ALLOCATABLE).toEqual([3, 12, 13, 14, 15]);
  expect(() => allocateLinearScan([{ value: 0, start: 0, end: 1 }], [5])).toThrow(
    "reserved physical register: 5",
  );
  expect(() => allocateLinearScan([{ value: 0, start: 0, end: 1 }], [10])).toThrow(
    "reserved physical register: 10",
  );
});

test("allocator rejects duplicate virtual interval identities", () => {
  expect(() => allocateLinearScan([
    { value: 4, start: 0, end: 2 },
    { value: 4, start: 3, end: 5 },
  ])).toThrow("duplicate live interval for virtual register 4");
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
  const allocation = allocateLinearScan([
    { value: 0, start: 0, end: 100 },
    { value: 1, start: 0, end: 100 },
    { value: 2, start: 0, end: 100 },
    { value: 3, start: 0, end: 100 },
    { value: 4, start: 0, end: 100 },
    { value: 5, start: 1, end: 2 },
  ]);

  expect(allocation.registers.has(5)).toBe(true);
  expect(allocation.registers.size).toBe(5);
  expect(allocation.spillSlots.size).toBe(1);
  expect(allocation.spillSlots.has(0)).toBe(true);
  expect(allocation.registers.has(0)).toBe(false);
});

test("spill offsets account for the control-flow range before spills", () => {
  const allocation = allocateLinearScan(Array.from({ length: 9 }, (_, value) => ({
    value, start: 0, end: 10,
  })));
  const ctx = createContext();
  createFunctionFrameLayout(2, allocation.frameSpillSlots, 3, ctx);

  expect(allocation.frameSpillSlots).toBe(4);
  expect(spillFrameOffset(
    0, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount,
    ctx.functionFrameControlFlowSlotCount,
  )).toBe(spillFrameSlotOffset(0, ctx));
  expect(spillFrameOffset(
    3, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount,
    ctx.functionFrameControlFlowSlotCount,
  )).toBe(spillFrameSlotOffset(3, ctx));
  expect(() => spillFrameOffset(
    0, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount, -1,
  )).toThrow("invalid control-flow slot count");
});
