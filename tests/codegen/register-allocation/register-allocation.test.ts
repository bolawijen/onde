import { expect, test } from "bun:test";
import {
  allocationRegister, allocationSpillSlot, allocateFunctionBindingHomes,
  SYSV_CALLEE_SAVED_ALLOCATABLE, validateRegisterPool,
} from "../../../node_modules/codegen/register-allocation";
import { createContext, type CompileContext } from "../../../node_modules/codegen/context";

function allocate(values: number[], starts: number[], ends: number[]): { ctx: CompileContext; spillCount: number } {
  const ctx = createContext();
  ctx.functionIntervalValues = values.slice();
  ctx.functionIntervalStarts = starts.slice();
  ctx.functionIntervalEnds = ends.slice();
  ctx.functionIntervalCount = values.length;
  const spillCount = allocateFunctionBindingHomes(values.length, ctx);
  return { ctx, spillCount };
}

function intervals(values: number[], start: number, end: number) {
  return allocate(values, values.map(() => start), values.map(() => end));
}

test("6, 7, 8, 16, and 100 simultaneously-live locals allocate or spill", () => {
  for (const count of [6, 7, 8, 16, 100]) {
    const result = intervals(Array.from({ length: count }, (_, value) => value), 0, 20);
    expect(result.ctx.functionRegisterNumbers.length).toBe(Math.min(count, 5));
    expect(result.ctx.functionSpillValues.length).toBe(Math.max(0, count - 5));
  }
});

test("virtual locals are unlimited and overlapping values spill to unique slots", () => {
  const result = intervals(Array.from({ length: 100 }, (_, value) => value), 0, 10);
  expect(result.ctx.functionRegisterNumbers.length).toBe(5);
  expect(result.ctx.functionSpillValues.length).toBe(95);
  expect(new Set(result.ctx.functionSpillSlots).size).toBe(95);
  expect(result.spillCount).toBe(95);
});

test("dead virtual values release physical registers for reuse", () => {
  const { ctx } = allocate([1, 2, 3], [0, 3, 6], [2, 5, 8]);
  expect(allocationRegister(ctx.functionRegisterValues, ctx.functionRegisterNumbers, 1))
    .toBe(allocationRegister(ctx.functionRegisterValues, ctx.functionRegisterNumbers, 2));
  expect(allocationRegister(ctx.functionRegisterValues, ctx.functionRegisterNumbers, 2))
    .toBe(allocationRegister(ctx.functionRegisterValues, ctx.functionRegisterNumbers, 3));
  expect(ctx.functionSpillValues.length).toBe(0);
});

test("System V allocation excludes frame pointer and caller scratch registers", () => {
  expect(SYSV_CALLEE_SAVED_ALLOCATABLE).toEqual([3, 12, 13, 14, 15]);
  expect(() => validateRegisterPool([5])).toThrow("reserved physical register: 5");
  expect(() => validateRegisterPool([10])).toThrow("reserved physical register: 10");
});

test("allocator rejects duplicate virtual interval identities", () => {
  expect(() => allocate([4, 4], [0, 3], [2, 5]))
    .toThrow("duplicate live interval for virtual register 4");
});

test("shorter intervals evict the farthest-ending active value", () => {
  const { ctx } = allocate([0, 1, 2, 3, 4, 5], [0, 0, 0, 0, 0, 1], [100, 100, 100, 100, 100, 2]);
  expect(allocationRegister(ctx.functionRegisterValues, ctx.functionRegisterNumbers, 5)).toBeDefined();
  expect(ctx.functionRegisterValues.length).toBe(5);
  expect(ctx.functionSpillValues).toContain(0);
  expect(allocationRegister(ctx.functionRegisterValues, ctx.functionRegisterNumbers, 0)).toBeUndefined();
  expect(allocationSpillSlot(ctx.functionSpillValues, ctx.functionSpillSlots, 0)).toBe(0);
});

test("allocation input and output columns remain index-aligned", () => {
  const values = [8, 3], starts = [0, 1], ends = [2, 3];
  const { ctx } = allocate(values, starts, ends);
  expect(ctx.functionIntervalValues).toEqual([8, 3]);
  expect(ctx.functionIntervalStarts).toEqual([0, 1]);
  expect(ctx.functionIntervalEnds).toEqual([2, 3]);
  expect(ctx.functionRegisterValues.length).toBe(ctx.functionRegisterNumbers.length);
  expect(ctx.functionSpillValues.length).toBe(ctx.functionSpillSlots.length);
});
