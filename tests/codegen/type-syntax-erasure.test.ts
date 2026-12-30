import { expect, test } from "bun:test";
import { compile } from "../harness";

test("selfhost parser consumes interface and type alias declarations without code", () => {
  const ctx = compile("interface Shape { value: number } type Count = number;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBe(0);
});

test("interface and type alias declarations are erased before native lowering", () => {
  const plain = compile("let answer = 40 + 2;");
  const withTypes = compile(
    "interface Shape { value: number } type Count = number; let answer = 40 + 2;",
  );

  expect(Array.from(withTypes.instructs)).toEqual(Array.from(plain.instructs));
  expect(Array.from(withTypes.warnings)).toEqual([]);
});
