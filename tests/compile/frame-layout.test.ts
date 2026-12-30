import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import {
  createFunctionFrameLayout, localFrameOffset, spillFrameSlotOffset,
} from "../../node_modules/codegen/frame-layout";

test("function frame rejects stack allocations that do not fit sub rsp imm32", () => {
  expect(() => createFunctionFrameLayout(268_435_456, 0, 0, createContext())).toThrow(
    "function frame stack allocation exceeds signed 32-bit immediate",
  );
});

test("function frame size stays 16-byte aligned without fractional rounding", () => {
  const ctx = createContext();
  for (let locals = 0; locals < 128; locals++) {
    for (let spills = 0; spills < 8; spills++) {
      createFunctionFrameLayout(locals, spills, 0, ctx);
      expect(ctx.functionFrameSize % 16).toBe(0);
      expect(ctx.functionFrameStackAllocationSize).toBe(ctx.functionFrameSize - 40);
      if (locals > 0) expect(localFrameOffset(locals - 1, ctx)).toBe(-8 * (5 + locals));
      if (spills > 0) expect(spillFrameSlotOffset(spills - 1, ctx)).toBe(-8 * (5 + locals + spills));
    }
  }
});
