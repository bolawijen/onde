import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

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
  const watchdog = code.findIndex((value, index) =>
    value === 0xf0 && code[index + 1] === 0x48 && code[index + 2] === 0xff && code[index + 3] === 0x0d);
  expect(watchdog).toBeGreaterThanOrEqual(0);
  const backedge = code.indexOf(0xe9, watchdog + 14);
  expect(backedge).toBeGreaterThan(watchdog);
  const bytes = new DataView(code.buffer, code.byteOffset, code.byteLength);
  expect(backedge + 5 + bytes.getInt32(backedge + 1, true)).toBe(0);
  expect(ctx.loopWatchdogJumps).toHaveLength(1);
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

test("function loops defer the update until after the body and on continue", async () => {
  const result = await compileAndRun(`
    function copy(source: number[], target: Uint8Array, offset: number) {
      for (let index = 0; index < source.length; index++) {
        if (index === 1) continue;
        target[offset++] = source[index];
      }
      return offset;
    }
    const out = new Uint8Array(3);
    const count = copy([11, 22, 33], out, 0);
    console.log(count);
    console.log(out[0]);
    console.log(out[1]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("2\n11\n33\n");
});
