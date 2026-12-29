import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("for-in unrolls object and array keys in source compilation", () => {
  for (const source of [
    'let result = 0; for (const key in { first: 1, "second": 2, 3: 3 }) { result = 1; }',
    'let result = 0; for (const key in ["a", "b"]) { result = 1; }',
  ]) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("for-in object spreads keep the first occurrence of duplicate keys", () => {
  const ctx = compile(`
    let result = 0;
    for (const key in {
      first: 1,
      ...{ first: 2, second: 3 },
      last: 4,
    }) result = result + 1;
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("for-in accepts an empty collection and rejects dynamic keys in source compilation", () => {
  const empty = compile("for (const key in {}) { console.log(key); }");
  expect(Array.from(empty.warnings)).toEqual([]);
  expect(empty.instructs.length).toBe(0);

  const dynamic = compile("for (const key in record) { console.log(key); }");
  expect(Array.from(dynamic.warnings).some((warning) => warning.includes("ForInStatement"))).toBe(true);
});


test("for-in object keys reach the loop body", async () => {
  const run = await compileAndRun('for (const key in { first: 1, ...{ first: 2, second: 3 }, last: 4 }) console.log(key);');
  expect(run.exitCode).toBe(0);
  expect(run.stdout).toBe("first\nsecond\nlast\n");
});
