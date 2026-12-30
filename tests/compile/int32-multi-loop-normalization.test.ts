import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("multiple Int32 accumulators preserve signed results after overflow", async () => {
  const seed = [-1895825767, 105, -2147483648, 2147483647];
  const addend = -591751049;
  const expected = seed.map(value => {
    for (let index = 0; index < 4; index++) value = (Math.imul(value, 31) + addend) | 0;
    return value;
  });
  const result = await compileAndRun(`
    let addend = -591751049 | 0;
    let a = -1895825767 | 0;
    let b = 105 | 0;
    let c = -2147483648 | 0;
    let d = 2147483647 | 0;
    for (let i = 0; i < 4; i++) {
      a = (a * 31 + addend) | 0;
      b = (b * 31 + addend) | 0;
      c = (c * 31 + addend) | 0;
      d = (d * 31 + addend) | 0;
    }
    console.log(a + b + c + d);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe(`${expected.reduce((sum, value) => sum + value, 0)}\\n`);
});
