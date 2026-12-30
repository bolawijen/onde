import { expect, test } from "bun:test";
import { allocateFunctionBindingHomes } from "../../../node_modules/codegen/register-allocation";
import { checkpointContext } from "../../../node_modules/codegen/checkpoint";
import { createContext } from "../../../node_modules/codegen/context";
import { createFunctionFrameLayout, spillFrameSlotOffset } from "../../../node_modules/codegen/frame-layout";
import { spillFrameOffset } from "../../../node_modules/codegen/register-frame";

test("spill frame offsets reject invalid ownership and out-of-frame slots", () => {
  expect(spillFrameOffset(0, 48)).toBe(-48);
  expect(spillFrameOffset(0, 64, 1)).toBe(-56);
  expect(spillFrameOffset(1, 64, 1)).toBe(-64);
  expect(() => spillFrameOffset(-1, 64)).toThrow("invalid spill slot");
  expect(() => spillFrameOffset(2, 64, 1)).toThrow("exceeds frame size");
  expect(() => spillFrameOffset(0, 10)).toThrow("invalid spill frame size");
  expect(() => spillFrameOffset(0, 64, -1)).toThrow("invalid local slot count");
});

test("spill offsets account for the control-flow range before spills", () => {
  const source = createContext();
  source.functionIntervalValues = Array.from({ length: 9 }, (_, value) => value);
  source.functionIntervalStarts = source.functionIntervalValues.map(() => 0);
  source.functionIntervalEnds = source.functionIntervalValues.map(() => 10);
  source.functionIntervalCount = 9;
  const spillCount = allocateFunctionBindingHomes(9, source);
  const ctx = createContext();
  createFunctionFrameLayout(2, spillCount, 3, ctx);
  expect(spillCount).toBe(4);
  expect(spillFrameOffset(0, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount,
    ctx.functionFrameControlFlowSlotCount)).toBe(spillFrameSlotOffset(0, ctx));
  expect(spillFrameOffset(3, ctx.functionFrameSize, ctx.functionFrameLocalSlotCount,
    ctx.functionFrameControlFlowSlotCount)).toBe(spillFrameSlotOffset(3, ctx));
  expect(() => spillFrameOffset(0, ctx.functionFrameSize,
    ctx.functionFrameLocalSlotCount, -1)).toThrow("invalid control-flow slot count");
});

test("checkpoint clones every allocation and interval column independently", () => {
  const ctx = createContext();
  ctx.functionIntervalValues = [0, 1];
  ctx.functionIntervalStarts = [0, 1];
  ctx.functionIntervalEnds = [2, 3];
  ctx.functionIntervalCount = 2;
  ctx.functionRegisterValues = [10, 2];
  ctx.functionRegisterNumbers = [12, 13];
  ctx.functionSpillValues = [8, 4];
  ctx.functionSpillSlots = [1, 0];
  const snapshot = checkpointContext(ctx);
  snapshot.functionIntervalValues[0] = 999;
  snapshot.functionIntervalStarts[0] = 999;
  snapshot.functionIntervalEnds[0] = 999;
  snapshot.functionRegisterValues[0] = 999;
  snapshot.functionRegisterNumbers[0] = 999;
  snapshot.functionSpillValues[0] = 999;
  snapshot.functionSpillSlots[0] = 999;
  expect(ctx.functionIntervalValues.includes(999)).toBe(false);
  expect(ctx.functionIntervalStarts.includes(999)).toBe(false);
  expect(ctx.functionIntervalEnds.includes(999)).toBe(false);
  expect(ctx.functionRegisterValues.includes(999)).toBe(false);
  expect(ctx.functionRegisterNumbers.includes(999)).toBe(false);
  expect(ctx.functionSpillValues.includes(999)).toBe(false);
  expect(ctx.functionSpillSlots.includes(999)).toBe(false);
});
