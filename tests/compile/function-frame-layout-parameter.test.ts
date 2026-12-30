import { expect, test } from "bun:test";
import { compile } from "../harness";

test("FunctionFrameLayout parameter exposes numeric fields", () => {
  const result = compile(
    "function frameSize(layout: FunctionFrameLayout) { return layout.frameSize; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
