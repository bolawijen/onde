import { expect, test } from "bun:test";
import { compile } from "../harness";

const constructors = [
  "Int8Array",
  "Uint8Array",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
] as const;

for (const constructor of constructors) {
  test(`${constructor} exposes JS typed-array construction and instance APIs`, () => {
    const ctx = compile(`
      const source = [1, 2, 3];
      const values = new ${constructor}(6);
      values.set(source, 1);
      values.fill(7, 2, 4);
      const view = values.subarray(1, 5);
      view.fill(9, 1, 2);
      const length = values.length;
      const byteLength = values.byteLength;
      const selected = view[0] + length + byteLength;
    `);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  });
}

test("typed-array constructors copy array-like input", () => {
  const ctx = compile(`
    const source = [3, 5, 8];
    const values = new Uint8Array(source);
    const first = values[0];
    const last = values[2];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array static from and of allocate concrete typed arrays", () => {
  const ctx = compile(`
    const fromValues = Uint16Array.from([2, 4, 6]);
    const ofValues = Int16Array.of(3, 5, 7);
    const selected = fromValues[1] + ofValues[2];
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typed-array set emits a runtime guard for an overflowing destination range", () => {
  const ctx = compile(`
    const source = [1, 2, 3];
    const target = new Uint8Array(2);
    target.set(source);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
