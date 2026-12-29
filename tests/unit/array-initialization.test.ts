import { expect, test } from "bun:test";
import { initializeArray } from "../../node_modules/codegen/array";
import { createContext } from "../../node_modules/codegen/context";

test("array initialization propagates element lowering failures", () => {
  const ctx = createContext();
  expect(() => initializeArray(0, 1, ctx, () => { throw new SyntaxError("unsupported element"); }))
    .toThrow("unsupported element");
});
