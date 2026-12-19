import { expect, test } from "bun:test";
import { bunArg } from "../../src/node_modules/compiler/call-arguments";
import { createContext } from "../../src/node_modules/compiler/context";
import { pushReg } from "../../src/node_modules/compiler/control-flow";

function contextWithProcessStack() {
  const ctx = createContext();
  ctx.processStackBaseOffset = ctx.internPool.length;
  ctx.internPool.push(new Uint8Array(8));
  return ctx;
}

test("Bun argv loads use a saved process-entry stack pointer after temporary pushes", () => {
  const ctx = contextWithProcessStack();

  pushReg(0, ctx);
  bunArg(9, 2, ctx);

  expect(ctx.patchIndexes).toEqual([ctx.processStackBaseOffset]);
  expect(ctx.patchOffsets[0]).toBeGreaterThan(1);
  expect(ctx.instructs.length).toBeGreaterThan(ctx.patchOffsets[0] + 4);
});

test("Bun argv loads use the same process stack base inside function frames", () => {
  const topLevel = contextWithProcessStack();
  const functionBody = contextWithProcessStack();
  functionBody.localNames = [];

  pushReg(0, topLevel);
  pushReg(0, functionBody);
  bunArg(9, 2, topLevel);
  bunArg(9, 2, functionBody);

  expect(topLevel.patchIndexes).toEqual([topLevel.processStackBaseOffset]);
  expect(functionBody.patchIndexes).toEqual([functionBody.processStackBaseOffset]);
  expect(Array.from(topLevel.instructs.buffer.slice(1, topLevel.instructs.length)))
    .toEqual(Array.from(functionBody.instructs.buffer.slice(1, functionBody.instructs.length)));
});
