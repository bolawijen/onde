import { expect, test } from "bun:test";
import { compile } from "../harness";

test("NameLocation parameters expose the shared SoA properties", () => {
  const result = compile(
    "function address(location: NameLocation) { " +
    "if (location.kind === 'global') return location.offset; " +
    "return location.slot; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
