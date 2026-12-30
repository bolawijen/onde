import { expect, test } from "bun:test";
import { startsWith } from "../../node_modules/codegen/string-prefix";
import { compile } from "../harness";

test("startsWith leaves embedded-NUL prefixes to the fallback path", () => {
  const ctx = compile("");
  const before = ctx.instructs.length;

  expect(startsWith(1, 0, "a\0b", ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});
