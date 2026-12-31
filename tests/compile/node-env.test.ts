import { expect, test } from "bun:test";
import { readIntern } from "../../node_modules/codegen/name";
import { env } from "../../node_modules/global/process";
import { createModules } from "../../node_modules/global/index";
import { compile } from "../harness";

function withNodeEnvironment<T>(value: string | undefined, run: () => T): T {
  const previous = process.env.NODE_ENV;
  try {
    if (value === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = value;
    return run();
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

test("process namespace registers env with its public members", () => {
  const modules = createModules();
  const moduleIndex = modules[0].indexOf("process");
  const start = modules[2][moduleIndex];
  const count = modules[3][moduleIndex];
  const members = modules[4].slice(start, start + count);

  expect(members).toContain("env");
  expect(members).toContain("exit");
  expect(members).toContain("cwd");
});

test("process env NODE_ENV is an accessor pair", () => {
  const descriptor = Object.getOwnPropertyDescriptor(env, "NODE_ENV");

  expect(typeof descriptor?.get).toBe("function");
  expect(typeof descriptor?.set).toBe("function");
});

test("process env NODE_ENV setter updates the host environment", () => {
  const previous = process.env.NODE_ENV;
  try {
    env.NODE_ENV = "onde-accessor-test";
    expect(env.NODE_ENV).toBe("onde-accessor-test");
  } finally {
    env.NODE_ENV = previous;
  }
});

test("source NODE_ENV comparisons lower in either operand order", () => {
  for (const source of [
    'if (process.env.NODE_ENV === "test") {}',
    'if ("test" !== process.env.NODE_ENV) {}',
    'if (!(process.env.NODE_ENV !== "test")) {}',
  ]) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("source NODE_ENV comparison rejects nonliteral targets", () => {
  expect(() => compile("if (process.env.NODE_ENV === target) {}")).toThrow();
});

test("source NODE_ENV comparison handles empty and prefix-sharing values", () => {
  const empty = withNodeEnvironment("", () => compile('if (process.env.NODE_ENV === "") {}'));
  const short = withNodeEnvironment("test", () => compile('if (process.env.NODE_ENV === "test") {}'));
  const longer = withNodeEnvironment("testing", () => compile('if (process.env.NODE_ENV === "testing") {}'));

  expect(Array.from(empty.warnings)).toEqual([]);
  expect(Array.from(short.warnings)).toEqual([]);
  expect(Array.from(longer.warnings)).toEqual([]);
  expect(short.instructs.buffer.subarray(0, short.instructs.length)).not.toEqual(
    longer.instructs.buffer.subarray(0, longer.instructs.length),
  );
});

test("source NODE_ENV lowers the compiler environment value", () => {
  const ctx = withNodeEnvironment("onde-lowering", () => compile("console.log(process.env.NODE_ENV);"));
  expect(readIntern("onde-lowering", ctx)).toBeGreaterThanOrEqual(0);
});

test("source NODE_ENV does not lower a shadowed process parameter", () => {
  expect(() => compile(
    "function read(process: string): string { return process.env.NODE_ENV; }",
  )).toThrow();
});

test("missing NODE_ENV lowers to an empty string", () => {
  const ctx = withNodeEnvironment(undefined, () => compile("console.log(process.env.NODE_ENV);"));
  expect(readIntern("", ctx)).toBeGreaterThanOrEqual(0);
});

test("empty NODE_ENV remains an empty string", () => {
  const ctx = withNodeEnvironment("", () => compile("console.log(process.env.NODE_ENV);"));
  expect(readIntern("", ctx)).toBeGreaterThanOrEqual(0);
});
