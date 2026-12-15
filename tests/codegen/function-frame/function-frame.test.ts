import { expect, test } from "bun:test";
import { createContext } from "../../../src/codegen/context";
import { readLocalNameSlot, writeLocalNameSlot, writeIntern } from "../../../src/name";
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
    frameSize: 80,
    stackAllocationSize: 40,
  });
  expect([0, 1, 2].map((slot) => localFrameOffset(frame, slot))).toEqual([-48, -56, -64]);
  expect([0, 1].map((slot) => spillFrameSlotOffset(frame, slot))).toEqual([-72, -80]);
});

test("function frames reserve ABI-aligned space for odd slot counts", () => {
  expect(createFunctionFrameLayout(0, 0)).toMatchObject({ frameSize: 48, stackAllocationSize: 8 });
  expect(createFunctionFrameLayout(1, 0)).toMatchObject({ frameSize: 48, stackAllocationSize: 8 });
  expect(createFunctionFrameLayout(2, 0)).toMatchObject({ frameSize: 64, stackAllocationSize: 24 });
  expect(createFunctionFrameLayout(3, 0)).toMatchObject({ frameSize: 64, stackAllocationSize: 24 });
});

test("frame layout rejects invalid counts and out-of-range slots", () => {
  expect(() => createFunctionFrameLayout(-1, 0)).toThrow("invalid local slot count");
  expect(() => createFunctionFrameLayout(0, 1.5)).toThrow("invalid spill slot count");

  const frame = createFunctionFrameLayout(1, 1);
  expect(() => localFrameOffset(frame, 1)).toThrow("invalid local slot");
  expect(() => spillFrameSlotOffset(frame, 1)).toThrow("invalid spill slot");
});

test("local stack-slot identity is independent of the physical register limit", () => {
  const ctx = createContext();
  ctx.localNames = [];
  const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"];

  for (let i = 0; i < names.length; i++) {
    const id = writeIntern(names[i], ctx);
    expect(writeLocalNameSlot(id, ctx)).toBe(i);
  }

  expect(ctx.localNames).toHaveLength(7);
  expect(readLocalNameSlot(writeIntern("eta", ctx), ctx)).toBe(6);
  expect(readLocalNameSlot(writeIntern("missing", ctx), ctx)).toBeUndefined();
});
