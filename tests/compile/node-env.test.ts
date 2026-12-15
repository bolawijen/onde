import { expect, test } from "bun:test";
import { compile } from "../harness";

test("source NODE_ENV comparisons lower in either operand order", () => {
  for (const source of [
    'if (process.env.NODE_ENV === "test") {}',
    'if ("test" !== process.env.NODE_ENV) {}',
    'if (!(process.env.NODE_ENV !== "test")) {}',
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(20);
  }
});

test("source NODE_ENV comparison rejects nonliteral targets", () => {
  const ctx = compile("if (process.env.NODE_ENV === target) {}");

  expect(ctx.warnings.some((warning) => warning.includes("IfStatement condition"))).toBe(true);
});

test("source NODE_ENV comparison handles empty and prefix-sharing values", () => {
  const empty = compile('if (process.env.NODE_ENV === "") {}');
  const short = compile('if (process.env.NODE_ENV === "test") {}');
  const longer = compile('if (process.env.NODE_ENV === "testing") {}');

  expect(empty.warnings).toEqual([]);
  expect(short.warnings).toEqual([]);
  expect(longer.warnings).toEqual([]);
  expect(short.instructs.buffer.subarray(0, short.instructs.length)).not.toEqual(
    longer.instructs.buffer.subarray(0, longer.instructs.length),
  );
});
