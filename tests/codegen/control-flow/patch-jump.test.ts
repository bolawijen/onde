import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { patchJump } from "../../../node_modules/codegen/control-flow";

test("patchJump writes a checked rel32 displacement into Bytes", () => {
  const ctx = createContext();
  ctx.instructs.push(0xe9, 0, 0, 0, 0, 0x90, 0x90);

  patchJump(1, 7, ctx);

  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length)))
    .toEqual([0xe9, 2, 0, 0, 0, 0x90, 0x90]);
});
