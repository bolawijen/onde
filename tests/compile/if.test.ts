import { describe, test, expect } from "bun:test";
import { compile } from "../harness";

describe("compile:if statements", () => {
  test("`true` executes then branch", () => {
    const ctx = compile("if (true);", {
      vars: { flag: true }
    });

    expect(Array.from(ctx.warnings)).toEqual([]);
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
  //   expect(Array.from(ctx.warnings)).toEqual([]);
  //   expect(ctx.vars).toHaveLength(2);
  // });

  test("source-table if/else lowers the else branch", () => {
    const withElse = compile("if (true) { let thenValue = 1; } else { let elseValue = 2; }");
    const withoutElse = compile("if (true) { let thenValue = 1; }");

    expect(Array.from(withElse.warnings)).toEqual([]);
    expect(withElse.instructs.length).toBeGreaterThan(withoutElse.instructs.length);
  });

  test("source-table nested if/else-if/else emits all branch paths", () => {
    const nested = compile(
      "if (true) { let first = 1; } else if (false) { let second = 2; } else { let third = 3; }"
    );
    const simpleElse = compile(
      "if (true) { let first = 1; } else { let third = 3; }"
    );

    expect(Array.from(nested.warnings)).toEqual([]);
    expect(nested.instructs.length).toBeGreaterThan(simpleElse.instructs.length);
  });
});
