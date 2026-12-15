import { expect, test } from "bun:test";
import {
  allocateLinearScan,
  analyzeLiveness,
  buildLiveIntervals,
  spillFrameOffset,
  SYSV_CALLEE_SAVED_ALLOCATABLE,
  type RegisterBlock,
} from "../../src/codegen/register-allocation";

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

test("liveness reaches a fixed point across branches and loop backedges", () => {
  const blocks: RegisterBlock[] = [
    { id: 0, instructions: [{ uses: [], defs: [7] }], successors: [1, 2] },
    { id: 1, instructions: [{ uses: [7], defs: [8] }], successors: [3] },
    { id: 2, instructions: [{ uses: [7], defs: [] }], successors: [3] },
    { id: 3, instructions: [{ uses: [8], defs: [] }], successors: [1, 4] },
    { id: 4, instructions: [{ uses: [7], defs: [] }], successors: [] },
  ];
  const live = analyzeLiveness(blocks);
  const intervals = buildLiveIntervals(blocks, live);

  expect(live.get(1)!.liveIn.has(7)).toBe(true);
  expect(live.get(3)!.liveIn.has(8)).toBe(true);
  expect(live.get(1)!.liveOut.has(8)).toBe(true);
  expect(intervals.get(7)!.end).toBeGreaterThan(intervals.get(7)!.start);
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

test("spill frame offsets reject invalid ownership and out-of-frame slots", () => {
  expect(spillFrameOffset(0, 16)).toBe(-8);
  expect(spillFrameOffset(1, 16)).toBe(-16);
  expect(() => spillFrameOffset(-1, 16)).toThrow("invalid spill slot");
  expect(() => spillFrameOffset(2, 16)).toThrow("exceeds frame size");
  expect(() => spillFrameOffset(0, 10)).toThrow("invalid spill frame size");
});
