import { expect, test } from "bun:test";
import { compile } from "../harness";

test("native compiler lowers omitted classic for clauses", () => {
  for (const source of [
    "for (;;) {}",
    "for (let index = 0; ; index++) {}",
    "for (; 1; ) {}",
  ]) {
    const ctx = compile(source);

    expect(ctx.warnings).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("native compiler still rejects unresolved loop conditions", () => {
  const ctx = compile("for (let index = 0; state.ready; index++) {}");

  expect(ctx.warnings.some((warning) => warning.includes("for-loop condition"))).toBe(true);
});

test("an omitted condition emits an unconditional loop back-edge", () => {
  const ctx = compile("for (;;) {}");
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(ctx.warnings).toEqual([]);
  expect(Array.from(code)).toEqual([0xe9, 0xfb, 0xff, 0xff, 0xff]);
});
