import { expect, test } from "bun:test";
import { compile } from "../harness";

test("NameLocation parameters expose the shared SoA properties", () => {
  const result = compile(
    "function address(location: NameLocation) { " +
    "return location.offset; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
