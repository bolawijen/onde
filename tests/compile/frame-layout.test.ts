import { expect, test } from "bun:test";
import { createFunctionFrameLayout, localFrameOffset, spillFrameSlotOffset } from "../../src/node_modules/compiler/frame-layout";

test("function frame rejects stack allocations that do not fit sub rsp imm32", () => {
  expect(() => createFunctionFrameLayout(268_435_456, 0)).toThrow(
    "function frame stack allocation exceeds signed 32-bit immediate",
  );
});

test("function frame size stays 16-byte aligned without fractional rounding", () => {
  for (let locals = 0; locals < 128; locals++) {
    for (let spills = 0; spills < 8; spills++) {
      const frame = createFunctionFrameLayout(locals, spills);
      expect(frame.frameSize % 16).toBe(0);
      expect(frame.stackAllocationSize).toBe(frame.frameSize - 40);
      if (locals > 0) expect(localFrameOffset(frame, locals - 1)).toBe(-8 * (5 + locals));
      if (spills > 0) expect(spillFrameSlotOffset(frame, spills - 1)).toBe(-8 * (5 + locals + spills));
    }
  }
});
