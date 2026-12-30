import { expect, test } from "bun:test";
import { compile } from "../harness";

test("NameLocation parameters are numeric row ids", () => {
  const result = compile(
    "function address(location: NameLocation) { " +
    "return location; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
