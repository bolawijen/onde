import { expect, test } from "bun:test";
import { compileAndRun } from "../../harness";

test("logical &&: both true operands take the branch", async () => {
  const result = await compileAndRun(`
    const a = 1;
    const b = 2;
    if (a == 1 && b == 2) console.log("and");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("and\n");
  expect(result.stderr).toBe("");
});

test("logical &&: false left operand skips the right call", async () => {
  const result = await compileAndRun(`
    let calls = 0;
    function stop(): number {
      calls += 1;
      return 1;
    }
    if (false && stop()) console.log("wrong");
    else console.log(calls);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n");
  expect(result.stderr).toBe("");
});

test("logical ||: false left operand evaluates the right operand", async () => {
  const result = await compileAndRun(`
    const a = 0;
    if (a || true) console.log("or");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("or\n");
  expect(result.stderr).toBe("");
});

test("logical ||: true left operand skips the right call", async () => {
  const result = await compileAndRun(`
    let calls = 0;
    function stop(): number {
      calls += 1;
      return 1;
    }
    if (true || stop()) console.log(calls);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n");
  expect(result.stderr).toBe("");
});

test("logical &&: returns the selected operand value", async () => {
  const result = await compileAndRun(`
    function andValue(left: number): number {
      return left && 9;
    }
    console.log(andValue(0));
    console.log(andValue(3));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n9\n");
  expect(result.stderr).toBe("");
});

test("logical ||: returns the selected operand value", async () => {
  const result = await compileAndRun(`
    function orValue(left: number): number {
      return left || 9;
    }
    console.log(orValue(3));
    console.log(orValue(0));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("3\n9\n");
  expect(result.stderr).toBe("");
});
