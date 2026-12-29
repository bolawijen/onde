import { expect, test } from "bun:test";
import { compile } from "../harness";

test("compiler lowers omitted classic for clauses", () => {
  for (const source of [
    "for (;;) {}",
    "for (let index = 0; ; index++) {}",
    "for (; 1; ) {}",
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("for rejects an unresolved condition", () => {
  expect(() => compile("for (let index = 0; state.ready; index++) {}"))
    .toThrow("unresolved property state.ready");
});

test("an omitted condition emits an unconditional loop back-edge", () => {
  const ctx = compile("for (;;) {}");
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from(code)).toEqual([0xe9, 0xfb, 0xff, 0xff, 0xff]);
});

test("prefix increment and decrement update the variable", () => {
  const baseline = compile("let index = 0; index;");
  const baselineCode = Array.from(baseline.instructs.buffer.subarray(0, baseline.instructs.length));

  for (const operator of ["++", "--"]) {
    const ctx = compile(`let index = 0; ${operator}index;`);
    const code = Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(code).not.toEqual(baselineCode);
  }
});
