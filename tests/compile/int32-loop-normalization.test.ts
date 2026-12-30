import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("Int32 loop accumulator preserves a negative result after overflow", async () => {
  const seed = -1895825767;
  const addend = -591751049;
  let expected = seed;
  for (let index = 0; index < 4; index++)
    expected = (Math.imul(expected, 31) + addend) | 0;

  const result = await compileAndRun(`
    let x = -1895825767 | 0;
    let y = -591751049 | 0;
    for (let i = 0; i < 4; i++) {
      x = (x * 31 + y) | 0;
    }
    console.log(x);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe(`${expected}\n`);
});
