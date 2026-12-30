import { expect, test } from "bun:test";
import {
  allocateLinearScan, allocationRegister, allocationSpillSlot, SYSV_CALLEE_SAVED_ALLOCATABLE,
} from "../../../node_modules/codegen/register-allocation";

type AllocationColumns = {
  registerValues: number[];
  registerNumbers: number[];
  spillValues: number[];
  spillSlots: number[];
  frameSpillSlots: number;
};

function allocate(
  values: number[], starts: number[], ends: number[],
  physicalRegisters: readonly number[] = SYSV_CALLEE_SAVED_ALLOCATABLE,
): AllocationColumns {
  const registerValues: number[] = [], registerNumbers: number[] = [];
  const spillValues: number[] = [], spillSlots: number[] = [];
  const frameSpillSlots = allocateLinearScan(
    values, starts, ends, registerValues, registerNumbers, spillValues, spillSlots, physicalRegisters,
  );
  return { registerValues, registerNumbers, spillValues, spillSlots, frameSpillSlots };
}

function intervals(values: number[], start: number, end: number): AllocationColumns {
  return allocate(values, values.map(() => start), values.map(() => end));
}

test("6, 7, 8, 16, and 100 simultaneously-live locals allocate or spill", () => {
  for (const count of [6, 7, 8, 16, 100]) {
    const values = Array.from({ length: count }, (_, value) => value);
    const allocation = intervals(values, 0, 20);
    expect(allocation.registerNumbers.length).toBe(Math.min(count, 5));
    expect(allocation.spillValues.length).toBe(Math.max(0, count - 5));
  }
});

test("virtual locals are unlimited and overlapping values spill to unique slots", () => {
  const allocation = intervals(Array.from({ length: 100 }, (_, value) => value), 0, 10);
  expect(allocation.registerNumbers.length).toBe(5);
  expect(allocation.spillValues.length).toBe(95);
  expect(new Set(allocation.spillSlots).size).toBe(95);
  expect(allocation.frameSpillSlots).toBe(95);
});

test("dead virtual values release physical registers for reuse", () => {
  const result = allocate([1, 2, 3], [0, 3, 6], [2, 5, 8]);
  expect(allocationRegister(result.registerValues, result.registerNumbers, 1))
    .toBe(allocationRegister(result.registerValues, result.registerNumbers, 2));
  expect(allocationRegister(result.registerValues, result.registerNumbers, 2))
    .toBe(allocationRegister(result.registerValues, result.registerNumbers, 3));
  expect(result.spillValues.length).toBe(0);
});

test("System V allocation excludes frame pointer and caller scratch registers", () => {
  expect(SYSV_CALLEE_SAVED_ALLOCATABLE).toEqual([3, 12, 13, 14, 15]);
  expect(() => allocate([0], [0], [1], [5])).toThrow("reserved physical register: 5");
  expect(() => allocate([0], [0], [1], [10])).toThrow("reserved physical register: 10");
});

test("allocator rejects duplicate virtual interval identities", () => {
  expect(() => allocate([4, 4], [0, 3], [2, 5]))
    .toThrow("duplicate live interval for virtual register 4");
});

test("shorter intervals evict the farthest-ending active value", () => {
  const result = allocate([0, 1, 2, 3, 4, 5], [0, 0, 0, 0, 0, 1], [100, 100, 100, 100, 100, 2]);
  expect(allocationRegister(result.registerValues, result.registerNumbers, 5)).toBeDefined();
  expect(result.registerValues.length).toBe(5);
  expect(result.spillValues).toContain(0);
  expect(allocationRegister(result.registerValues, result.registerNumbers, 0)).toBeUndefined();
  expect(allocationSpillSlot(result.spillValues, result.spillSlots, 0)).toBe(0);
});

test("allocation input and output columns remain index-aligned", () => {
  const values = [8, 3], starts = [0, 1], ends = [2, 3];
  const result = allocate(values, starts, ends);
  expect(values).toEqual([8, 3]);
  expect(starts).toEqual([0, 1]);
  expect(ends).toEqual([2, 3]);
  expect(result.registerValues.length).toBe(result.registerNumbers.length);
  expect(result.spillValues.length).toBe(result.spillSlots.length);
});
