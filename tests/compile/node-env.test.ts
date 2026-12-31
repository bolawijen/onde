
import { readProcessEnvironment } from "../../node_modules/compiler/process-env";
import { UNDEFINED_VALUE } from "../../node_modules/codegen/value-constants";
import { eat } from "../../node_modules/parser/lexer";
import { createParseContext } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { expect, test } from "bun:test";
import { compile } from "../harness";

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
  const empty = compile('if (process.env.NODE_ENV === "") {}');
  const short = compile('if (process.env.NODE_ENV === "test") {}');
  const longer = compile('if (process.env.NODE_ENV === "testing") {}');

  expect(Array.from(empty.warnings)).toEqual([]);
  expect(Array.from(short.warnings)).toEqual([]);
  expect(Array.from(longer.warnings)).toEqual([]);
  expect(short.instructs.buffer.subarray(0, short.instructs.length)).not.toEqual(
    longer.instructs.buffer.subarray(0, longer.instructs.length),
  );
});

test("source NODE_ENV lowers the compiler environment value", () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "onde-lowering";
    const ctx = compile("console.log(process.env.NODE_ENV);");
    expect(readIntern("onde-lowering", ctx)).toBeGreaterThanOrEqual(0);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("source NODE_ENV does not lower a shadowed process parameter", () => {
  expect(() => compile(
    "function read(process: string): string { return process.env.NODE_ENV; }",
  )).toThrow();
});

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

function readNodeEnvironment(): string | typeof UNDEFINED_VALUE | undefined {
  const parseCtx = createParseContext(toBytes("process.env.NODE_ENV"));
  eat(parseCtx);
  return readProcessEnvironment(parseCtx, 0, "process".length);
}

test("missing NODE_ENV lowers to undefined", () => {
  expect(withNodeEnvironment(undefined, readNodeEnvironment)).toBe(UNDEFINED_VALUE);
});

test("non-NODE_ENV process properties restore the lexer cursor", () => {
  const parseCtx = createParseContext(toBytes("process.env.PATH"));
  eat(parseCtx);
  const cursor = [parseCtx.index, parseCtx.tokenStart, parseCtx.tokenIndex];
  expect(readProcessEnvironment(parseCtx, 0, "process".length)).toBeUndefined();
  expect([parseCtx.index, parseCtx.tokenStart, parseCtx.tokenIndex]).toEqual(cursor);
});

test("empty NODE_ENV remains an empty string", () => {
  expect(withNodeEnvironment("", readNodeEnvironment)).toBe("");
});
