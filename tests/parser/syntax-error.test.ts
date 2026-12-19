import { describe, test, expect } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";


describe("parse:syntax error", () => {
  test("unsupported expression is reported", () => {
    expect(() => {
      const ctx = parse(toBytes("const value = class {}; "));
      //   expect(ctx.warnings.some((warning) => warning.includes("expression form is not implemented or cannot be lowered"))).toBe(true);
    }).toThrow()
  });
})