import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("loop promotion preserves spilled values while borrowing five cached registers", async () => {
  const keepValues = [101, 102, 103, 104, 105, 106];
  const values = Array.from({ length: 9 }, (_, index) => index + 1);
  const iterations = 40;
  const keep = keepValues.map((value, index) => `let keep${index} = ${value};`).join("\n");
  const bindings = values.map((value, index) => `let value${index} = ${value};`).join("\n");
  const updates = values.map((_, index) => `value${index} = (value${index} * 3 + 1) | 0;`).join("\n");
  const sum = [...keepValues.map((_, index) => `keep${index}`),
    ...values.map((_, index) => `value${index}`)].join(" + ");
  const result = await compileAndRun(`${keep}\n${bindings}\nfor (let i = 0; i < ${iterations}; i++) {\n${updates}\n}\nconsole.log(${sum});`);
  let expected = keepValues.reduce((total, value) => total + value, 0);
  for (let index = 0; index < values.length; index++) {
    let value = values[index];
    for (let iteration = 0; iteration < iterations; iteration++) value = (value * 3 + 1) | 0;
    expected += value;
  }
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(`${expected}\n`);
  expect(result.stderr).toBe("");
});
