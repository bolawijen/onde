import { readIntern } from "../../node_modules/codegen/name";
import { expect, test } from "bun:test";
import { compile } from "../harness";

test("source NODE_ENV comparisons lower in either operand order", () => {
  for (const source of [
    'if (process.env.NODE_ENV === "test") {}',
    'if ("test" !== process.env.NODE_ENV) {}',
    'if (!(process.env.NODE_ENV !== "test")) {}',
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("source NODE_ENV comparison rejects nonliteral targets", () => {
  expect(() => compile("if (process.env.NODE_ENV === target) {}")).toThrow();
});

test("source NODE_ENV comparison handles empty and prefix-sharing values", () => {
  const empty = compile('if (process.env.NODE_ENV === "") {}');
  const short = compile('if (process.env.NODE_ENV === "test") {}');
  const longer = compile('if (process.env.NODE_ENV === "testing") {}');

  expect(Array.from(empty.warnings)).toEqual([]);
  expect(Array.from(short.warnings)).toEqual([]);
  expect(Array.from(longer.warnings)).toEqual([]);
  expect(short.instructs.buffer.subarray(0, short.instructs.length)).not.toEqual(
    longer.instructs.buffer.subarray(0, longer.instructs.length),
  );
});

test("source NODE_ENV lowers the compiler environment value", () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "onde-lowering";
    const ctx = compile("console.log(process.env.NODE_ENV);");
    expect(readIntern("onde-lowering", ctx)).toBeGreaterThanOrEqual(0);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("source NODE_ENV does not lower a shadowed process parameter", () => {
  expect(() => compile(
    "function read(process: string): string { return process.env.NODE_ENV; }",
  )).toThrow();
});
