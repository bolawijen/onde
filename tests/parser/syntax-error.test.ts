import { describe, test, expect } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

describe("parse:syntax error", () => {
  test("unsupported expression is reported as a SyntaxError", () => {
    expect(() => parse(toBytes("const value = class {}; "))).toThrow(SyntaxError);
  });

  test("malformed variable declaration is reported as a SyntaxError", () => {
    expect(() => parse(toBytes("const = 1;"))).toThrow(SyntaxError);
  });
});
