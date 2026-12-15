import { expect, test } from "bun:test";
import {
  createFunctionFrameLayout,
  localFrameOffset,
  spillFrameSlotOffset,
} from "../../../src/codegen/frame-layout";

test("local and spill slots occupy disjoint rbp-relative ranges", () => {
  const frame = createFunctionFrameLayout(3, 2);

  expect(frame).toEqual({
    localSlots: 3,
    spillSlots: 2,
    slotCount: 5,
    frameSize: 48,
  });
  expect([0, 1, 2].map((slot) => localFrameOffset(frame, slot))).toEqual([-8, -16, -24]);
  expect([0, 1].map((slot) => spillFrameSlotOffset(frame, slot))).toEqual([-32, -40]);
});

test("function frames reserve ABI-aligned space for odd slot counts", () => {
  expect(createFunctionFrameLayout(1, 0).frameSize).toBe(16);
  expect(createFunctionFrameLayout(2, 0).frameSize).toBe(16);
  expect(createFunctionFrameLayout(3, 0).frameSize).toBe(32);
  expect(createFunctionFrameLayout(0, 0).frameSize).toBe(0);
});

test("frame layout rejects invalid counts and out-of-range slots", () => {
  expect(() => createFunctionFrameLayout(-1, 0)).toThrow("invalid local slot count");
  expect(() => createFunctionFrameLayout(0, 1.5)).toThrow("invalid spill slot count");

  const frame = createFunctionFrameLayout(1, 1);
  expect(() => localFrameOffset(frame, 1)).toThrow("invalid local slot");
  expect(() => spillFrameSlotOffset(frame, 1)).toThrow("invalid spill slot");
});
