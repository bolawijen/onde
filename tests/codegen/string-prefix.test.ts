import { expect, test } from "bun:test";
import { startsWith, cStringEndsWith, cStringEquals, cStringIncludes } from "../../node_modules/codegen/string";
import { compile } from "../harness";

test("C string comparisons reject embedded NUL throughout the counted UTF-8 bytes", () => {
  for (const compare of [startsWith, cStringEndsWith, cStringEquals, cStringIncludes]) {
    const ctx = compile("");
    const before = ctx.instructs.length;
    for (const text of ["\0x", "a\0b", "é🍃\0"])
      expect(compare(1, 0, text, ctx)).toBe(false);
    expect(ctx.instructs.length).toBe(before);
    expect(compare(1, 0, "é🍃", ctx)).toBe(true);
    expect(compare(1, 0, "", ctx)).toBe(true);
  }
});
