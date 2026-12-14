import { describe, test, expect } from "bun:test";
import { compile } from "../harness";

describe("compile:if statements", () => {
  test("`true` executes then branch", () => {
    const ctx = compile("if (true);", {
      vars: { flag: true }
    });

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  });

  // test("reports unsupported property conditions once", () => {
  //   const ast = compile("if (state.ready) {}");
  //   const ctx = createContext();
  //   zimmerframe(ctx).walk(ast);
  //   expect(ctx.warnings).toHaveLength(1);
  //   expect(ctx.warnings[0]).toContain("IfStatement condition");
  // });

  // test("walks indexed statements in the block", () => {
  //   const ast = parse(toBytes("let flag = 1; if (flag) { let value = 2; }"));
  //   const ctx = createContext();
  //   zimmerframe(ctx).walk(ast);
  //   expect(ctx.warnings).toEqual([]);
  //   expect(ctx.vars).toHaveLength(2);
  // });
});
