import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

async function succeeds(source: string): Promise<void> {
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
}

async function failsPredicate(source: string): Promise<void> {
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
}

test("Number.isSafeInteger accepts 42", async () => {
  await succeeds("if (!Number.isSafeInteger(42)) process.exit(1);");
});

test("Number.isSafeInteger accepts the upper safe boundary", async () => {
  await succeeds("if (!Number.isSafeInteger(9007199254740991)) process.exit(1);");
});

test("Number.isSafeInteger returns false for a missing argument", async () => {
  await failsPredicate("if (Number.isSafeInteger()) process.exit(1);");
});

test("Number.isSafeInteger returns false for a string", async () => {
  await failsPredicate('if (Number.isSafeInteger("42")) process.exit(1);');
});

test("Number.isSafeInteger returns false for a boolean", async () => {
  await failsPredicate("if (Number.isSafeInteger(true)) process.exit(1);");
});

test("Number.isSafeInteger returns false for a fraction", async () => {
  await failsPredicate("if (Number.isSafeInteger(1.5)) process.exit(1);");
});

test("Number.isSafeInteger returns false above the upper safe boundary", async () => {
  await failsPredicate("if (Number.isSafeInteger(9007199254740992)) process.exit(1);");
});

test("Number.isSafeInteger accepts the lower safe boundary", async () => {
  await succeeds("if (!Number.isSafeInteger(-9007199254740991)) process.exit(1);");
});

test("Number.isSafeInteger returns false after arithmetic crosses the safe boundary", async () => {
  await failsPredicate("if (Number.isSafeInteger(9007199254740991 + 1)) process.exit(1);");
});

test("Number.isSafeInteger returns false for Infinity", async () => {
  await failsPredicate("if (Number.isSafeInteger(Infinity)) process.exit(1);");
});
