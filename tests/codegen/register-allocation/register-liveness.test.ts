import { expect, test } from "bun:test";
import type { RegisterProgram } from "../../../node_modules/codegen/register-program";
import { analyzeLiveness } from "../../../node_modules/codegen/register-liveness";
import { buildLiveIntervals } from "../../../node_modules/codegen/register-intervals";

function liveValue(
  table: ReturnType<typeof analyzeLiveness>, blockId: number, value: number, output: boolean,
): boolean {
  const block = table.blockIds.indexOf(blockId);
  const offsets = output ? table.liveOutOffsets : table.liveInOffsets;
  const values = output ? table.liveOutValues : table.liveInValues;
  return values.slice(offsets[block], offsets[block + 1]).includes(value);
}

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
